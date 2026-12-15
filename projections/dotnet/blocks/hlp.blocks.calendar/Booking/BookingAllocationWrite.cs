using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Scheduling.Models;
using Harborline.Kernel.Core;

namespace Harborline.Blocks.Calendar.Booking;

/// <summary>
/// What a claim writes besides its occupancy: the caller's operation id (the Records idempotency key), the Bookable revision
/// the claim read (ADR-0196 decision 1) and the subject the Allocation is for.
/// </summary>
/// <param name="OperationId">The caller's operation id. A repeat with the same id and the same Allocation body, pin included,
/// replays the first claim's Allocation; a repeat whose body differs (for example a pin to a newer Bookable publication) is
/// refused <c>booking.claim.allocation_refused</c> with Records' <c>records.write.replay_conflict</c> if it reaches Records.
/// A request invalid under the current Bookable can be refused earlier, and nothing new is written.</param>
/// <param name="Bookable">The exact published Bookable revision the claim read; never resolved again to the head.</param>
/// <param name="SubjectId">Who or what the Allocation is for.</param>
public sealed record BookingClaimWrite(string OperationId, DefinitionBinding Bookable, string SubjectId);

/// <summary>
/// The Allocation as a Records body (DES-0025 <c>booking-ck-16</c>; ADR-0052). The body carries the seven members in order;
/// <c>window</c> is an ISO 8601 interval of two UTC round-trip instants, and each held resource is <c>kind:value</c>.
/// </summary>
public static class BookingAllocationRecord
{
    /// <summary>The sealed Allocation Record Type the claim writes.</summary>
    public const string RecordTypeId = PlatformPackageSeed.AllocationRecordTypeId;

    /// <summary>The state a committed claim's Allocation starts in. Later transitions are workflow-governed.</summary>
    public const string Confirmed = "confirmed";

    /// <summary>The Records body for <paramref name="allocation"/>, its members in the <c>booking-ck-16</c> order.</summary>
    public static JsonObject ToBody(BookingAllocation allocation)
    {
        ArgumentNullException.ThrowIfNull(allocation);
        return new JsonObject
        {
            ["bookable_id"] = allocation.BookableId,
            ["bookable_version_id"] = allocation.BookableVersionId,
            ["subject_id"] = allocation.SubjectId,
            ["window"] = $"{Instant(allocation.Window.StartUtc)}/{Instant(allocation.Window.EndUtc)}",
            ["state"] = allocation.State,
            ["held_resources"] = new JsonArray([.. allocation.HeldResources.Select(held => JsonValue.Create(held))]),
            ["swapped_from_id"] = allocation.SwappedFromId,
        };
    }

    /// <summary>Reads an Allocation back from its Records body. A missing or malformed member throws <see cref="FormatException"/>.</summary>
    public static BookingAllocation FromBody(JsonObject body)
    {
        ArgumentNullException.ThrowIfNull(body);
        var window = Required(body, "window").Split('/');
        if (window.Length != 2)
            throw new FormatException("An Allocation window is two instants separated by '/'.");
        var held = body["held_resources"] as JsonArray
            ?? throw new FormatException("An Allocation names the resources it holds.");
        var start = ParseInstant(window[0]);
        var end = ParseInstant(window[1]);
        if (end <= start) throw new FormatException("An Allocation window must end after it starts.");
        return new BookingAllocation(
            Required(body, "bookable_id"),
            Required(body, "bookable_version_id"),
            Required(body, "subject_id"),
            TimeInterval.Of(start, end),
            Required(body, "state"),
            [.. held.Select(item => StringValue(item, "held resource"))],
            body["swapped_from_id"] is { } swapped ? StringValue(swapped, "swapped_from_id") : null);
    }

    /// <summary>A held resource's stored form: its kind, lower case, and its value, as <c>asset:room-1</c>.</summary>
    public static string HeldResource(ParticipantRef resource)
    {
        ArgumentNullException.ThrowIfNull(resource);
        return $"{resource.Kind.ToString().ToLowerInvariant()}:{resource.Value}";
    }

    private static string Instant(DateTimeOffset instant) => instant.ToUniversalTime().ToString("O", CultureInfo.InvariantCulture);

    private static DateTimeOffset ParseInstant(string instant)
        => DateTimeOffset.ParseExact(instant, "O", CultureInfo.InvariantCulture, DateTimeStyles.None);

    private static string Required(JsonObject body, string member) => StringValue(body[member], member);

    private static string StringValue(JsonNode? node, string member)
        => node is JsonValue value && value.TryGetValue<string>(out var result) && result is not null
            ? result : throw new FormatException($"An Allocation has a string '{member}'.");
}

/// <summary>The occupancy one claim attempt would write, and the capacity epochs it read before the capacity read.</summary>
internal sealed record BookingOccupancyPlan(IReadOnlyList<CalendarEvent> Events, IReadOnlyDictionary<ParticipantRef, long> ExpectedEpochs);

/// <summary>A claim attempt refused while it planned its occupancy; nothing was staged or written.</summary>
internal sealed class BookingClaimRefusedException(string code) : RecordWriteParticipantRefusalException(code)
{
    public string Code { get; } = code;
}

/// <summary>How one claim attempt ended.</summary>
internal enum BookingAllocationAttemptKind
{
    /// <summary>The Allocation and every occupancy event committed together.</summary>
    Committed,
    /// <summary>The operation id was already accepted; its Allocation is returned and nothing new is written.</summary>
    Replayed,
    /// <summary>A capacity epoch moved before the commit; nothing was written and the claim re-reads.</summary>
    EpochMoved,
    /// <summary>The occupancy plan refused the claim; nothing was written.</summary>
    Refused,
    /// <summary>The Records write refused the Allocation; nothing was written.</summary>
    RecordsRefused,
}

internal sealed record BookingAllocationAttempt(
    BookingAllocationAttemptKind Kind,
    RecordWriteReceipt? Receipt = null,
    IReadOnlyList<CalendarEvent>? Events = null,
    string? Code = null,
    RecordWriteRefusal? RecordsRefusal = null);

/// <summary>
/// Writes one claim's Allocation through the ordinary Records create, with its occupancy joined to the same kernel
/// execution (T-606; ADR-0052, ADR-0195 decisions 1–3). The record, its operation and audit, the occupancy events, their
/// epochs and the occupancy's own operation and audit publish in the one commit or not at all.
/// </summary>
/// <remarks>
/// <para>
/// <b>The capacity read is inside the execution.</b> The occupancy is planned in the participant's stage, after Records has
/// authorized, validated and bound the Allocation. A receipt found at the first lookup avoids capacity reads; a concurrent
/// winner can commit after that lookup, in which case the loser settles its replay after planning refusal or at commit.
/// </para>
/// <para>
/// <b>Lock order.</b> The occupancy commit takes the event store's gate, then runs the Records commit inside it. An
/// Allocation has no reference fields, so the Records write takes no lock before its commit, and the order is the same
/// for every claim. A durable host commits both stores in one physical transaction; the in-memory pair cannot lose an
/// acknowledgement between them, so that case is the durable host's to prove.
/// </para>
/// </remarks>
public sealed partial class BookingAllocationWrite
{
    internal const string OperationOrigin = "booking-allocation";
    private readonly RecordWriteOperation _records;
    private readonly ICalendarOccupancyCommit _occupancy;

    /// <summary>Creates the write over the host's Records create and the event store's occupancy commit.</summary>
    public BookingAllocationWrite(RecordWriteOperation records, ICalendarOccupancyCommit occupancy)
    {
        ArgumentNullException.ThrowIfNull(records);
        ArgumentNullException.ThrowIfNull(occupancy);
        _records = records;
        _occupancy = occupancy;
    }

    /// <summary>
    /// One claim attempt. <paramref name="plan"/> runs inside the Records execution and either returns the occupancy or
    /// throws <see cref="BookingClaimRefusedException"/>. Any other exception propagates after everything rolled back.
    /// </summary>
    internal async Task<BookingAllocationAttempt> AttemptAsync(
        TenantId tenantId,
        Guid claimedBy,
        string operationId,
        BookingAllocation allocation,
        Func<CancellationToken, Task<BookingOccupancyPlan>> plan,
        CancellationToken ct)
    {
        var participant = new Participant(tenantId, _occupancy, plan);
        RecordWriteOutcome outcome;
        try
        {
            outcome = await _records.CreateJoinedAsync(
                new RecordWriteScope(tenantId.Value, claimedBy.ToString("D")),
                new RecordCreateRequest(BookingAllocationRecord.RecordTypeId, operationId, BookingAllocationRecord.ToBody(allocation)),
                participant,
                OperationOrigin,
                ct).ConfigureAwait(false);
        }
        catch (CapacityEpochMovedException)
        {
            return new(BookingAllocationAttemptKind.EpochMoved);
        }
        catch (BookingClaimRefusedException refused)
        {
            return new(BookingAllocationAttemptKind.Refused, Code: refused.Code);
        }

        if (outcome.Refusal is { } refusal)
            return new(BookingAllocationAttemptKind.RecordsRefused, RecordsRefusal: refusal);
        if (outcome.Replayed)
            return new(BookingAllocationAttemptKind.Replayed, outcome.Receipt, []);
        if (outcome.Receipt is not { } receipt || participant.Events is not { } events)
            throw new InvalidOperationException("The Records write neither committed, replayed nor refused the Allocation.");
        return new(BookingAllocationAttemptKind.Committed, receipt, events);
    }

}
