using Harborline.Foundation.Scheduling.Models;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.Calendar.Models;
using Harborline.Foundation.Assets.Common;

namespace Harborline.Blocks.Calendar.Booking;

/// <summary>Entry seam for a Booking claim, before definition or supply resolution.</summary>
public interface IBookingInterpreter
{
    /// <summary>
    /// Claims the named Bookable at its published head for <paramref name="subjectId"/>, using caller-supplied Resource
    /// suppliers. The claim's Allocation pins the head revision it read. A retry with the same <paramref name="operationId"/>
    /// replays the first Allocation only when its Allocation body is the same, pin included: after a new Bookable
    /// publication the retry pins the new head. Eligibility may refuse it first; if it reaches Records, Records refuses
    /// it <c>records.write.replay_conflict</c> and the claim is refused <c>booking.claim.allocation_refused</c>.
    /// </summary>
    Task<BookableClaimOutcome> Claim(TenantId tenant, string operationId, string bookableId, string subjectId,
        IReadOnlyDictionary<string, ParticipantRef> suppliers, DateTimeOffset startUtc, DateTimeOffset endUtc,
        CancellationToken ct = default);

    /// <summary>
    /// The exact published Bookable revision <paramref name="allocation"/> pins (ADR-0196 decisions 2–4), or null when the
    /// pin is missing or names no published revision in <paramref name="tenant"/>. It never falls back to the head.
    /// </summary>
    Task<DefinitionRevision?> ResolveAllocationAsync(TenantId tenant, BookingAllocation allocation, CancellationToken ct = default);
}

/// <summary>
/// Resolves Booking definitions at their published heads before claiming capacity, and pins the Bookable head it read on
/// the claim's Allocation (ADR-0196 decision 1). An existing Allocation resolves its pin, never the head.
/// </summary>
public sealed class BookingInterpreter(IVersionedDefinitionStore definitions, BookableClaimService claims) : IBookingInterpreter
{
    /// <inheritdoc />
    public async Task<BookableClaimOutcome> Claim(TenantId tenant, string operationId, string bookableId, string subjectId,
        IReadOnlyDictionary<string, ParticipantRef> suppliers, DateTimeOffset startUtc, DateTimeOffset endUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(suppliers);
        var refusal = claims.ValidateTenant(tenant, out _, out _);
        if (refusal is not null)
            return BookableClaimOutcome.Refused(refusal);
        var head = await definitions.GetPublishedHeadAsync(new(tenant.Value, DefinitionKind.Bookables, bookableId), ct).ConfigureAwait(false);
        if (head is null)
            return BookableClaimOutcome.Refused(BookableClaimCodes.RequirementUnresolved) with { UnresolvedName = bookableId };
        var bookable = BookingBookableDefinition.Parse(head.Document.BodyJson);
        var resources = new List<BookableClaimResource>();
        foreach (var id in bookable.Requires)
        {
            var resource = await definitions.GetPublishedHeadAsync(new(tenant.Value, DefinitionKind.Resources, id), ct).ConfigureAwait(false);
            if (resource is null || !suppliers.TryGetValue(id, out var supplier))
                return BookableClaimOutcome.Refused(BookableClaimCodes.RequirementUnresolved) with { UnresolvedName = id };
            resources.Add(new(supplier, BookingResourceDefinition.Parse(resource.Document.BodyJson), id));
        }
        var claim = new BookingClaimWrite(operationId, new DefinitionBinding(head.Document.Key, head.Document.VersionId), subjectId);
        return await claims.Claim(tenant, claim, bookable, resources, startUtc, endUtc, ct).ConfigureAwait(false);
    }

    /// <inheritdoc />
    public async Task<DefinitionRevision?> ResolveAllocationAsync(TenantId tenant, BookingAllocation allocation, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(allocation);
        if (string.IsNullOrWhiteSpace(allocation.BookableId) || string.IsNullOrWhiteSpace(allocation.BookableVersionId))
            return null;
        var pin = new DefinitionBinding(new(tenant.Value, DefinitionKind.Bookables, allocation.BookableId), allocation.BookableVersionId);
        return await definitions.ResolvePublishedAsync(pin, ct).ConfigureAwait(false);
    }
}
