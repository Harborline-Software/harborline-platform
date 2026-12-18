using Harborline.Foundation.Scheduling.Services;
using Harborline.Foundation.Scheduling.Models;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.MultiTenancy;
using Harborline.Blocks.BuilderDefinitions;

namespace Harborline.Blocks.Calendar.Booking;

/// <summary>One required Resource of a Bookable, resolved to the Party or Asset that supplies it.</summary>
public sealed record BookableClaimResource(ParticipantRef Resource, BookingResourceDefinition Definition, string? DefinitionId = null);

/// <summary>The supplier and its buffered candidate footprint.</summary>
public sealed record BookableClaimCandidate(ParticipantRef Resource, TimeInterval Interval);

/// <summary>Stable refusal codes of a Bookable claim (T-606).</summary>
public static class BookableClaimCodes
{
    /// <summary>The window is not a positive exact whole-minute duration declared by the Bookable, or the availability runtime refuses the window.</summary>
    public const string WindowInvalid = "booking.claim.window_invalid";
    /// <summary>The Bookable binding has a different tenant or kind, a required Resource has no resolved supplier, or the Bookable requires none.</summary>
    public const string RequirementUnresolved = "booking.claim.requirement_unresolved";
    /// <summary>No authenticated requester could be resolved.</summary>
    public const string NoRequester = "booking.claim.no_requester";
    /// <summary>The requested tenant differs from the authenticated tenant.</summary>
    public const string TenantMismatch = "booking.claim.tenant_mismatch";
    /// <summary>The window is not inside a required Resource's supply.</summary>
    public const string OutsideSupply = "booking.claim.outside_supply";
    /// <summary>A required Resource has no place left over its buffered footprint.</summary>
    public const string CapacityExhausted = "booking.claim.capacity_exhausted";
    /// <summary>Every attempt lost a capacity epoch to a concurrent write; nothing was written.</summary>
    public const string Contended = "booking.claim.contended";
    /// <summary>The Records write refused the claim's Allocation. An unreadable receipt may follow a committed write; retry the same operation id. The refusal is on the outcome.</summary>
    public const string AllocationRefused = "booking.claim.allocation_refused";
}

/// <summary>
/// The events a claim committed, one per required Resource, and the Allocation that committed with them; or the refusal
/// and, except for an unreadable receipt after commit, nothing written. A replayed claim carries the first claim's Allocation and no events.
/// </summary>
public sealed record BookableClaimOutcome(IReadOnlyList<CalendarEvent> Events, string? Refusal)
{
    /// <summary>The Allocation record the claim committed or replayed (DES-0025 <c>booking-ck-16</c>), when it was claimed.</summary>
    public RecordWriteReceipt? Allocation { get; init; }
    /// <summary>True when the operation id was already accepted and the first claim's Allocation was returned.</summary>
    public bool Replayed { get; init; }
    /// <summary>The Records refusal, when the refusal is <see cref="BookableClaimCodes.AllocationRefused"/>.</summary>
    public RecordWriteRefusal? AllocationRefusal { get; init; }
    /// <summary>Candidate footprints for a valid window with resolved resources.</summary>
    public IReadOnlyList<BookableClaimCandidate> Candidates { get; init; } = [];
    /// <summary>The unresolved definition or supplier identity, if any.</summary>
    public string? UnresolvedName { get; init; }
    /// <summary>True when every required Resource was claimed.</summary>
    public bool Claimed => Refusal is null;

    internal static BookableClaimOutcome Refused(string code) => new([], code);
}

/// <summary>
/// Claims a Bookable across its required Resources (T-606; DES-0025 <c>booking-eng-1</c>, <c>-5</c>,
/// <c>-6</c>, <c>-8</c>, <c>-21</c>, <c>booking-ck-16</c>). Capacity is read through the one composition,
/// <see cref="IAvailabilityRuntime"/>: exclusive refuses any overlap, a pool refuses where the overlap
/// depth reaches its size, and the required set is a conjunction.
/// </summary>
/// <remarks>
/// <para>
/// <b>Buffers are the Resource's.</b> Each required Resource's footprint is the window widened by its
/// own <see cref="BookingResourceDefinition.SetupMinutes"/> before and
/// <see cref="BookingResourceDefinition.CleanupMinutes"/> after. The claim writes one
/// <see cref="Occupancy.Bookable"/> event per Resource carrying that Resource's buffers as its padding,
/// so a later read sees each Resource's full buffered footprint. This is the owner's ruling of 2026-09-29
/// (DES-0025 open ruling 5, <c>booking-ck-5</c>): the buffer lives on the Resource and is part of the hold,
/// and <see cref="EventPadding"/> survives only on the legacy single-resource <c>Book</c> path until T-541.
/// </para>
/// <para>
/// <b>Atomic across the conjunction and with its Allocation.</b> Each attempt is one Records create of the
/// Allocation through <see cref="BookingAllocationWrite"/>, with the occupancy joined to its execution
/// (ADR-0195). Inside it, every Resource's capacity epoch is read before the capacity read, and the events
/// commit with the record only if no epoch moved: otherwise nothing is written and the claim re-reads
/// (<c>booking-eng-24</c>, ADR 0095 ruling 8). Authorization and initial receipt replay precede capacity reads;
/// an overlapping replay may reach capacity planning before settling.
/// </para>
/// <para>
/// <b>The revision is pinned.</b> The Allocation records the Bookable revision the caller read
/// (<see cref="BookingClaimWrite.Bookable"/>; ADR-0196 decision 1); nothing here resolves the latest one.
/// </para>
/// </remarks>
public sealed class BookableClaimService
{
    /// <summary>
    /// How many times a claim re-reads capacity after losing an epoch before it refuses. Each pass is a
    /// full recheck, so refusing at the cap never claims an occupied place.
    /// </summary>
    private const int MaxCapacityAttempts = 3;

    private readonly IAvailabilityRuntime _runtime;
    private readonly ICalendarEventStore _events;
    private readonly IPartyContext _requester;
    private readonly IAuthenticatedActorContext _actor;
    private readonly BookingAllocationWrite _allocations;

    /// <summary>Creates the claim service from availability, event-store, requester and Allocation-write collaborators.</summary>
    public BookableClaimService(
        IAvailabilityRuntime runtime, ICalendarEventStore events, IPartyContext requester, BookingAllocationWrite allocations, IAuthenticatedActorContext actor)
    {
        ArgumentNullException.ThrowIfNull(runtime);
        ArgumentNullException.ThrowIfNull(events);
        ArgumentNullException.ThrowIfNull(requester);
        ArgumentNullException.ThrowIfNull(allocations);
        ArgumentNullException.ThrowIfNull(actor);
        _runtime = runtime;
        _events = events;
        _requester = requester;
        _allocations = allocations;
        _actor = actor;
    }

    internal string? ValidateTenant(TenantId? requestedTenant)
    {
        var actorId = _actor.UserId;
        var currentTenant = _actor.Tenant;
        if (currentTenant is null)
            return BookableClaimCodes.NoRequester;
        if (string.IsNullOrWhiteSpace(actorId) || currentTenant.Id.IsSystemSentinel || currentTenant.Status != TenantStatus.Active)
            return BookableClaimCodes.NoRequester;
        if (requestedTenant.HasValue && requestedTenant.Value != currentTenant.Id)
            return BookableClaimCodes.TenantMismatch;
        return null;
    }

    /// <summary>
    /// Claim <paramref name="bookable"/> over [<paramref name="startUtc"/>, <paramref name="endUtc"/>),
    /// resolving each Resource it requires by name from <paramref name="resources"/>. On success one
    /// event per required Resource and the claim's Allocation commit together; on refusal nothing is written.
    /// </summary>
    public async Task<BookableClaimOutcome> Claim(
        TenantId? tenant,
        BookingClaimWrite claim,
        BookingBookableDefinition bookable,
        IReadOnlyList<BookableClaimResource> resources,
        DateTimeOffset startUtc,
        DateTimeOffset endUtc,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(claim);
        ArgumentNullException.ThrowIfNull(bookable);
        ArgumentNullException.ThrowIfNull(resources);

        var refusal = ValidateTenant(tenant);
        if (refusal is not null)
            return BookableClaimOutcome.Refused(refusal);
        var authenticatedTenant = _actor.Tenant;
        if (authenticatedTenant is null)
            return BookableClaimOutcome.Refused(BookableClaimCodes.NoRequester);
        var actorId = _actor.UserId;
        var tenantId = authenticatedTenant.Id;

        if (claim.Bookable.Key.Tenant != tenantId.Value || claim.Bookable.Key.Kind != DefinitionKind.Bookables)
            return BookableClaimOutcome.Refused(BookableClaimCodes.RequirementUnresolved);

        var required = new List<BookableClaimResource>(bookable.Requires.Count);
        foreach (var name in bookable.Requires)
        {
            if (resources.FirstOrDefault(r => (r.DefinitionId ?? r.Definition.Name) == name) is not { } resolved)
                return BookableClaimOutcome.Refused(BookableClaimCodes.RequirementUnresolved) with { UnresolvedName = name };
            required.Add(resolved);
        }
        if (required.Count == 0)
            return BookableClaimOutcome.Refused(BookableClaimCodes.RequirementUnresolved);

        var durationTicks = (endUtc - startUtc).Ticks;
        var validWindow = durationTicks > 0 && bookable.DurationIntervalsMinutes.Any(minutes =>
            durationTicks == minutes * TimeSpan.TicksPerMinute);
        var capacities = validWindow ? required.Select(Capacity).ToArray() : [];
        var candidates = capacities.Select(c => new BookableClaimCandidate(c.Resource,
            TimeInterval.Of(startUtc - c.Buffer.Pre, endUtc + c.Buffer.Post))).ToArray();

        // The requester is the authenticated Party, resolved before any read (T-568, L535).
        Guid claimedBy;
        try
        {
            claimedBy = await _requester.GetCurrentPartyIdAsync(ct).ConfigureAwait(false);
        }
        catch (PrincipalPartyResolutionException)
        {
            return BookableClaimOutcome.Refused(BookableClaimCodes.NoRequester) with { Candidates = candidates };
        }
        if (claimedBy == Guid.Empty)
            return BookableClaimOutcome.Refused(BookableClaimCodes.NoRequester) with { Candidates = candidates };

        if (!validWindow)
            return BookableClaimOutcome.Refused(BookableClaimCodes.WindowInvalid);

        var allocation = new BookingAllocation(
            claim.Bookable.Key.DefinitionId,
            claim.Bookable.VersionId,
            claim.SubjectId,
            TimeInterval.Of(startUtc, endUtc),
            BookingAllocationRecord.Confirmed,
            [.. required.Select(resource => BookingAllocationRecord.HeldResource(resource.Resource))],
            null);

        for (var attempt = 1; attempt <= MaxCapacityAttempts; attempt++)
        {
            var result = await _allocations.AttemptAsync(tenantId, actorId, claim.OperationId, allocation, async token =>
            {
                // Epochs first: the capacity read below is advisory until the joined commit accepts it.
                var epochs = new Dictionary<ParticipantRef, long>(required.Count);
                foreach (var resource in required)
                    epochs[resource.Resource] = await _events.GetCapacityEpochAsync(tenantId, resource.Resource, token).ConfigureAwait(false);

                var read = await _runtime.Read(tenantId, new AvailabilityRequest(startUtc, endUtc, capacities), token).ConfigureAwait(false);
                if (read.Refusal is not null)
                    throw new BookingClaimRefusedException(BookableClaimCodes.WindowInvalid);
                if (read.Resources.Any(r => r.Unavailability == Unavailability.OutsideSupply))
                    throw new BookingClaimRefusedException(BookableClaimCodes.OutsideSupply);
                if (!read.Available)
                    throw new BookingClaimRefusedException(BookableClaimCodes.CapacityExhausted);

                var claimed = required
                    .Select((resource, i) => Occupying(tenantId, bookable.Name, resource.Resource, capacities[i].Buffer, startUtc, endUtc, claimedBy))
                    .ToArray();
                return new BookingOccupancyPlan(claimed, epochs);
            }, ct).ConfigureAwait(false);

            switch (result.Kind)
            {
                case BookingAllocationAttemptKind.Committed:
                    return new BookableClaimOutcome(result.Events!, null) { Candidates = candidates, Allocation = result.Receipt };
                case BookingAllocationAttemptKind.Replayed:
                    return new BookableClaimOutcome([], null) { Candidates = candidates, Allocation = result.Receipt, Replayed = true };
                case BookingAllocationAttemptKind.Refused:
                    return BookableClaimOutcome.Refused(result.Code!) with { Candidates = candidates };
                case BookingAllocationAttemptKind.RecordsRefused:
                    return BookableClaimOutcome.Refused(BookableClaimCodes.AllocationRefused) with
                    {
                        Candidates = candidates,
                        AllocationRefusal = result.RecordsRefusal,
                    };
            }
            // An epoch moved: nothing was written. Re-read; a claim that lost the last place is refused
            // CapacityExhausted on the next pass.
        }
        // A concurrent duplicate may have committed after our last lookup; retrying the same operation id can replay it.
        return BookableClaimOutcome.Refused(BookableClaimCodes.Contended) with { Candidates = candidates };
    }

    /// <summary>The runtime input for one required Resource: its capacity kind and its own buffers.</summary>
    private static ResourceCapacity Capacity(BookableClaimResource resource)
    {
        var definition = resource.Definition;
        var buffer = EventPadding.Of(TimeSpan.FromMinutes(definition.SetupMinutes), TimeSpan.FromMinutes(definition.CleanupMinutes));
        return definition.CapacityKind == CapacityKind.Pool
            ? ResourceCapacity.Pool(resource.Resource, definition.PoolSize!.Value, buffer)
            : ResourceCapacity.Exclusive(resource.Resource, buffer);
    }

    /// <summary>A single-occurrence Bookable event on one Resource, in UTC, occupying its buffered footprint.</summary>
    private static CalendarEvent Occupying(
        TenantId tenantId, string title, ParticipantRef resource, EventPadding buffer,
        DateTimeOffset startUtc, DateTimeOffset endUtc, Guid claimedBy)
    {
        var ev = CalendarEvent.Create(
            tenantId:  tenantId,
            title:     title,
            start:     DateOnly.FromDateTime(startUtc.UtcDateTime),
            end:       DateOnly.FromDateTime(endUtc.UtcDateTime),
            createdBy: claimedBy,
            timezone:  "UTC",
            startTime: TimeOnly.FromDateTime(startUtc.UtcDateTime),
            endTime:   TimeOnly.FromDateTime(endUtc.UtcDateTime),
            occupancy: Occupancy.Bookable,
            padding:   buffer);
        ev.SetResource(resource, claimedBy, ParticipationStatus.Confirmed);
        return ev;
    }
}
