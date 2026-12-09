using Harborline.Foundation.Scheduling.Models;
using Harborline.Blocks.Calendar.Models;
using Harborline.Foundation.Assets.Common;
using Harborline.Kernel.Core;

namespace Harborline.Blocks.Calendar.Services;

/// <summary>
/// The series/occurrence store for <see cref="CalendarEvent"/> — persists the series master plus
/// its EXDATE set and RECURRENCE-ID overrides, tenant-scoped.
/// </summary>
/// <remarks>
/// <para>
/// This is the durable home of the temporal core (Slice S0). It round-trips the full entity —
/// including the EXDATE list and the override store — so a saved series re-loads with its
/// occurrence-level edits intact.
/// </para>
/// <para>
/// All reads are tenant-scoped: a <see cref="TenantId"/> is required and the store never returns
/// another tenant's events (composite <c>(TenantId, Id)</c> keying — the fleet financial-master
/// pattern). S0 ships an in-memory implementation; a durable EF-backed implementation is wired in
/// the local-node-host in a later step.
/// </para>
/// </remarks>
public interface ICalendarEventStore
{
    /// <summary>Insert or replace a calendar event (the series master + its EXDATE/overrides).</summary>
    Task SaveAsync(CalendarEvent calendarEvent, CancellationToken ct = default);

    /// <summary>Load a single event by id within a tenant; <see langword="null"/> if absent or owned by another tenant.</summary>
    Task<CalendarEvent?> GetAsync(TenantId tenantId, CalendarEventId id, CancellationToken ct = default);

    /// <summary>List all (non-deleted) events for a tenant.</summary>
    Task<IReadOnlyList<CalendarEvent>> ListAsync(TenantId tenantId, CancellationToken ct = default);

    /// <summary>Remove an event by id within a tenant. Idempotent; returns true when an event was removed.</summary>
    Task<bool> RemoveAsync(TenantId tenantId, CalendarEventId id, CancellationToken ct = default);

    /// <summary>
    /// The resource's <b>capacity epoch</b>: an opaque counter that moves whenever this store writes
    /// or removes an event that occupies <paramref name="resource"/>. It carries no meaning beyond
    /// "the occupancy a capacity read was derived from is still the current one".
    /// </summary>
    /// <remarks>
    /// Read it BEFORE the capacity check and pass it to <see cref="SaveIfCapacityUnchangedAsync"/>:
    /// that is the epoch-conditional write DES-0025 <c>booking-eng-24</c> and ADR 0095 ruling 8
    /// require. A prior read is advisory and cannot authorize an unconditional save.
    /// </remarks>
    Task<long> GetCapacityEpochAsync(TenantId tenantId, ParticipantRef resource, CancellationToken ct = default);

    /// <summary>
    /// Save <paramref name="calendarEvent"/> only while <paramref name="resource"/>'s capacity epoch is
    /// still <paramref name="expectedEpoch"/>. Returns <see langword="false"/> and writes NOTHING when
    /// the epoch moved — the capacity read behind the claim is stale.
    /// </summary>
    /// <remarks>
    /// The comparison and the write are one atomic step <i>in the store</i>. That is the whole point of
    /// this member: an implementation that compares and then writes in two steps, or that leans on a
    /// lock held by one host process, does not satisfy the contract. A durable implementation issues a
    /// conditional update (<c>… WHERE epoch = @expected</c>) inside its own transaction.
    /// </remarks>
    Task<bool> SaveIfCapacityUnchangedAsync(
        CalendarEvent calendarEvent, ParticipantRef resource, long expectedEpoch, CancellationToken ct = default);

    /// <summary>
    /// Save every one of <paramref name="calendarEvents"/> only while EVERY resource in
    /// <paramref name="expectedEpochs"/> still has the epoch read for it. Returns <see langword="false"/>
    /// and writes NOTHING when any epoch moved: a multi-resource claim commits whole or not at all
    /// (T-606; DES-0025 <c>booking-eng-24</c> across a conjunction).
    /// </summary>
    /// <remarks>
    /// Same contract as <see cref="SaveIfCapacityUnchangedAsync"/>, widened to a set: every comparison
    /// and every write are one atomic step in the store. Every event must belong to
    /// <paramref name="tenantId"/>.
    /// </remarks>
    /// <exception cref="ArgumentException">An event belongs to another tenant.</exception>
    Task<bool> SaveAllIfCapacityUnchangedAsync(
        TenantId tenantId,
        IReadOnlyList<CalendarEvent> calendarEvents,
        IReadOnlyDictionary<ParticipantRef, long> expectedEpochs,
        CancellationToken ct = default);
}

/// <summary>
/// The occupancy half of a joined Booking claim (T-606; ADR-0195 decisions 1–3, DES-0025 <c>booking-eng-24</c>). A store
/// that implements it lets a claim stage its events inside another store's kernel execution and publish them only with
/// that store's one commit. Every implementation keeps the three obligations stated on
/// <see cref="ICalendarOccupancyTransaction.CommitAsync{TResult}"/>.
/// </summary>
public interface ICalendarOccupancyCommit
{
    /// <summary>
    /// Opens one occupancy transaction for <paramref name="calendarEvents"/>, all of the claiming tenant, conditional on
    /// every resource in <paramref name="expectedEpochs"/> still being at that epoch when it commits. Nothing is read or
    /// written until <see cref="ICalendarOccupancyTransaction.CommitAsync{TResult}"/>.
    /// </summary>
    ICalendarOccupancyTransaction Begin(
        TenantId tenantId,
        IReadOnlyList<CalendarEvent> calendarEvents,
        IReadOnlyDictionary<ParticipantRef, long> expectedEpochs);
}

/// <summary>
/// One occupancy transaction: a kernel participant that stages the claim's events, operation and audit, then publishes
/// them inside the enclosing store's commit.
/// </summary>
public interface ICalendarOccupancyTransaction : IKernelTransactionParticipant<IReadOnlyList<CalendarEvent>>
{
    /// <summary>
    /// Compares every expected epoch, runs <paramref name="commit"/> (the enclosing store's one commit) exactly once, and
    /// writes the staged events, moves their epochs and records the staged evidence only when
    /// the commit result says to publish. The compare, the enclosing commit and the write hold the store's one
    /// gate, so no other occupancy write interleaves. A moved epoch throws <see cref="CapacityEpochMovedException"/>
    /// before <paramref name="commit"/> runs; an exception from <paramref name="commit"/> propagates and writes nothing.
    /// </summary>
    /// <remarks>
    /// Three obligations hold the record and its occupancy to one publication boundary (ADR-0195 decisions 1–3):
    /// <list type="number">
    /// <item><description><b>Reads see the occupancy.</b> A read of this event store begun after <paramref name="commit"/>
    /// published must observe the occupancy; no reader may see the record without it.</description></item>
    /// <item><description><b><paramref name="commit"/> does not read the event store.</b> It runs while this transaction
    /// holds the store's gate, which is not reentrant, so a read or write of the same store from inside it
    /// deadlocks.</description></item>
    /// <item><description><b>Nothing fails after <paramref name="commit"/> returns.</b> Everything that can throw runs
    /// before it; once its result says to publish, publishing cannot fail, so the record is
    /// never durable without its occupancy.</description></item>
    /// </list>
    /// </remarks>
    ValueTask<TResult> CommitAsync<TResult>(
        Func<CancellationToken, ValueTask<OccupancyCommit<TResult>>> commit,
        CancellationToken ct = default);
}

/// <summary>The enclosing commit's result and whether its occupancy must publish.</summary>
public readonly record struct OccupancyCommit<TResult>(TResult Result, bool Publish);

/// <summary>A resource's capacity epoch moved after the claim read it; nothing was written and the claim re-reads.</summary>
public sealed class CapacityEpochMovedException : Exception
{
    /// <summary>Creates the refusal.</summary>
    public CapacityEpochMovedException()
        : base("A resource's capacity epoch moved after the claim read it; nothing was written.") { }
}

/// <summary>What an occupancy commit published with its events: the staged kernel operation and audit.</summary>
/// <param name="Operation">The operation identity the claim staged.</param>
/// <param name="Audit">The audit evidence the claim staged.</param>
/// <param name="EventIds">The events it wrote, in claim order.</param>
public sealed record CalendarOccupancyEvidence(KernelOperationIdentity Operation, KernelAuditEvidence Audit, IReadOnlyList<Guid> EventIds);
