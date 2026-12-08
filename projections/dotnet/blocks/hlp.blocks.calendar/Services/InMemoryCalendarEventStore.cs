using Harborline.Foundation.Scheduling.Models;
using System.Collections.Concurrent;
using System.Text.Json;
using Harborline.Blocks.Calendar.Models;
using Harborline.Foundation.Assets.Common;
using Harborline.Kernel.Core;

namespace Harborline.Blocks.Calendar.Services;

/// <summary>
/// In-memory <see cref="ICalendarEventStore"/> for Slice S0. Persists each event as a serialized
/// <see cref="CalendarEventSnapshot"/> keyed by composite <c>(TenantId, Id)</c> — so the
/// EXDATE set + RECURRENCE-ID overrides genuinely round-trip through (de)serialization, not just
/// a held object reference. A durable EF-backed store reuses the same snapshot shape later.
/// </summary>
/// <remarks>
/// Storing the JSON (rather than the live entity) is deliberate: it exercises the real persistence
/// path in tests — a saved series re-loads with its occurrence-level edits intact — and matches the
/// fleet financial-master in-memory pattern (composite <c>(TenantId, Id)</c> keying).
/// </remarks>
public sealed class InMemoryCalendarEventStore : ICalendarEventStore, ICalendarOccupancyCommit
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.General);

    // Composite key (tenant, id) → serialized snapshot. ConcurrentDictionary for thread-safety
    // parity with the other in-memory fleet stores.
    private readonly ConcurrentDictionary<(string Tenant, Guid Id), string> _store = new();

    // (tenant, resource) → capacity epoch. Every write or removal that occupies a resource moves its
    // epoch; SaveIfCapacityUnchangedAsync compares and writes under _gate, so the compare-and-set is
    // one step. The gate's ceiling is this process, which is also where all of this store's data
    // lives — the durable implementation does the same thing with a conditional UPDATE. It is a
    // semaphore, not a monitor, because an occupancy commit holds it across the joined store's commit.
    private readonly Dictionary<(string Tenant, string Resource), long> _epochs = new();
    private readonly SemaphoreSlim _gate = new(1, 1);

    // Tenant → what each occupancy commit published with its events, in commit order. Written under _gate.
    private readonly Dictionary<string, List<CalendarOccupancyEvidence>> _evidence = new();

    // The gate can be held across an occupancy commit's awaited joined commit, so every waiter awaits it and honours its token.
    private async Task<T> LockedAsync<T>(Func<T> body, CancellationToken ct)
    {
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try { return body(); }
        finally { _gate.Release(); }
    }

    /// <inheritdoc />
    public Task SaveAsync(CalendarEvent calendarEvent, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(calendarEvent);
        var json = Serialize(calendarEvent);
        return LockedAsync(() => { Put(calendarEvent, json); return true; }, ct);
    }

    /// <inheritdoc />
    public Task<long> GetCapacityEpochAsync(TenantId tenantId, ParticipantRef resource, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(resource);
        return LockedAsync(() => _epochs.GetValueOrDefault((tenantId.Value, EpochKey(resource))), ct);
    }

    /// <inheritdoc />
    public Task<bool> SaveIfCapacityUnchangedAsync(
        CalendarEvent calendarEvent, ParticipantRef resource, long expectedEpoch, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(calendarEvent);
        ArgumentNullException.ThrowIfNull(resource);
        var json = Serialize(calendarEvent);
        return LockedAsync(() =>
        {
            var key = (calendarEvent.TenantId.Value, EpochKey(resource));
            if (_epochs.GetValueOrDefault(key) != expectedEpoch)
                return false;
            Put(calendarEvent, json);
            return true;
        }, ct);
    }

    /// <inheritdoc />
    public Task<bool> SaveAllIfCapacityUnchangedAsync(
        TenantId tenantId,
        IReadOnlyList<CalendarEvent> calendarEvents,
        IReadOnlyDictionary<ParticipantRef, long> expectedEpochs,
        CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(calendarEvents);
        ArgumentNullException.ThrowIfNull(expectedEpochs);
        if (calendarEvents.Any(e => e.TenantId != tenantId))
            throw new ArgumentException("Every event must belong to the claiming tenant.", nameof(calendarEvents));
        var rows = Serialized(calendarEvents);
        return LockedAsync(() =>
        {
            // Every epoch is compared before anything is written, under the one gate: the set commits
            // whole or not at all.
            if (EpochMoved(tenantId, expectedEpochs))
                return false;
            foreach (var (calendarEvent, json) in rows) Put(calendarEvent, json);
            return true;
        }, ct);
    }

    /// <inheritdoc />
    public ICalendarOccupancyTransaction Begin(
        TenantId tenantId,
        IReadOnlyList<CalendarEvent> calendarEvents,
        IReadOnlyDictionary<ParticipantRef, long> expectedEpochs)
    {
        if (string.IsNullOrWhiteSpace(tenantId.Value)) throw new ArgumentException("A tenant is required.", nameof(tenantId));
        ArgumentNullException.ThrowIfNull(calendarEvents);
        ArgumentNullException.ThrowIfNull(expectedEpochs);
        if (calendarEvents.Any(e => e.TenantId != tenantId))
            throw new ArgumentException("Every event must belong to the claiming tenant.", nameof(calendarEvents));
        return new OccupancyTransaction(this, tenantId, [.. calendarEvents],
            new Dictionary<ParticipantRef, long>(expectedEpochs));
    }

    /// <summary>What each occupancy commit published for <paramref name="tenantId"/>, in commit order.</summary>
    public Task<IReadOnlyList<CalendarOccupancyEvidence>> OccupancyEvidenceAsync(TenantId tenantId, CancellationToken ct = default)
        => LockedAsync<IReadOnlyList<CalendarOccupancyEvidence>>(() =>
            _evidence.TryGetValue(tenantId.Value, out var list) ? [.. list] : [], ct);

    /// <summary>True when any expected epoch no longer matches. Call under <c>_gate</c>.</summary>
    private bool EpochMoved(TenantId tenantId, IReadOnlyDictionary<ParticipantRef, long> expectedEpochs)
        => expectedEpochs.Any(e => _epochs.GetValueOrDefault((tenantId.Value, EpochKey(e.Key))) != e.Value);

    /// <summary>
    /// One staged claim. Staging only records what the kernel hands it; the gate is taken once, in
    /// <see cref="CommitAsync{TResult}"/>, around the compare, the joined commit and the write.
    /// </summary>
    private sealed class OccupancyTransaction(
        InMemoryCalendarEventStore store,
        TenantId tenantId,
        IReadOnlyList<CalendarEvent> events,
        IReadOnlyDictionary<ParticipantRef, long> expectedEpochs) : ICalendarOccupancyTransaction
    {
        private KernelOperationIdentity? _operation;
        private KernelAuditEvidence? _audit;
        private bool _recordStaged;
        private int _committed;

        public ValueTask StageOperationAsync(KernelOperationIdentity operation, CancellationToken cancellationToken = default)
        {
            ArgumentNullException.ThrowIfNull(operation);
            _operation = operation;
            return ValueTask.CompletedTask;
        }

        public ValueTask StageRecordAsync(IReadOnlyList<CalendarEvent> record, CancellationToken cancellationToken = default)
        {
            // The kernel stages exactly the events this transaction was opened with.
            ArgumentNullException.ThrowIfNull(record);
            if (!record.SequenceEqual(events))
                throw new ArgumentException("The staged events are not the ones this transaction was opened with.", nameof(record));
            _recordStaged = true;
            return ValueTask.CompletedTask;
        }

        public ValueTask StageAuditAsync(KernelAuditEvidence audit, CancellationToken cancellationToken = default)
        {
            ArgumentNullException.ThrowIfNull(audit);
            _audit = audit;
            return ValueTask.CompletedTask;
        }

        public async ValueTask<TResult> CommitAsync<TResult>(
            Func<CancellationToken, ValueTask<OccupancyCommit<TResult>>> commit,
            CancellationToken ct = default)
        {
            ArgumentNullException.ThrowIfNull(commit);
            if (_operation is not { } operation || _audit is not { } audit || !_recordStaged)
                throw new InvalidOperationException("An occupancy transaction commits only after its operation, events and audit are staged.");
            if (Interlocked.Exchange(ref _committed, 1) != 0)
                throw new InvalidOperationException("An occupancy transaction commits once.");

            // Everything that can fail runs before the enclosing commit: once it returns Created, publishing is only
            // dictionary assignments, so the record can never be durable without its occupancy (ADR-0195 decision 3).
            var rows = Serialized(events);
            var evidence = new CalendarOccupancyEvidence(operation, audit, [.. events.Select(e => e.Id.Value)]);
            await store._gate.WaitAsync(ct).ConfigureAwait(false);
            try
            {
                if (store.EpochMoved(tenantId, expectedEpochs))
                    throw new CapacityEpochMovedException();
                var result = await commit(ct).ConfigureAwait(false);
                if (!result.Publish)
                    return result.Result;
                foreach (var (calendarEvent, json) in rows) store.Put(calendarEvent, json);
                if (!store._evidence.TryGetValue(tenantId.Value, out var list))
                    store._evidence[tenantId.Value] = list = [];
                list.Add(evidence);
                return result.Result;
            }
            finally
            {
                store._gate.Release();
            }
        }
    }

    private static string Serialize(CalendarEvent calendarEvent)
        => JsonSerializer.Serialize(CalendarEventSnapshot.FromEntity(calendarEvent), JsonOptions);

    private static (CalendarEvent Event, string Json)[] Serialized(IEnumerable<CalendarEvent> calendarEvents)
        => [.. calendarEvents.Select(e => CalendarEventSnapshot.FromEntity(e)).Select(snapshot => (snapshot.ToEntity(), JsonSerializer.Serialize(snapshot, JsonOptions)))];

    /// <summary>Store an already serialized event and move the epoch of every resource it occupies. Call under <c>_gate</c>.</summary>
    private void Put(CalendarEvent calendarEvent, string json)
    {
        _store[(calendarEvent.TenantId.Value, calendarEvent.Id.Value)] = json;
        BumpEpochs(calendarEvent);
    }

    /// <summary>
    /// Move the epoch of every resource this event occupies — the headline resource and every
    /// participant, which is exactly the set the free/busy occupancy gather treats as "on the event".
    /// Call under <c>_gate</c>.
    /// </summary>
    private void BumpEpochs(CalendarEvent calendarEvent)
    {
        var tenant = calendarEvent.TenantId.Value;
        foreach (var resource in Occupied(calendarEvent))
        {
            var key = (tenant, EpochKey(resource));
            _epochs[key] = _epochs.GetValueOrDefault(key) + 1;
        }
    }

    private static IEnumerable<ParticipantRef> Occupied(CalendarEvent calendarEvent)
    {
        if (calendarEvent.ResourceRef is { } headline) yield return headline;
        foreach (var participation in calendarEvent.Participations)
            if (participation.Participant != calendarEvent.ResourceRef) yield return participation.Participant;
    }

    private static string EpochKey(ParticipantRef resource) => $"{resource.Kind}:{resource.Value}";

    // Reads take the gate too. An occupancy commit holds it from before the joined store's commit until its own events
    // are written, so a read that starts after the joined record published waits for the occupancy: both views share
    // the one publication boundary (ADR-0195), and no reader sees the record without its occupancy.

    /// <inheritdoc />
    public async Task<CalendarEvent?> GetAsync(TenantId tenantId, CalendarEventId id, CancellationToken ct = default)
    {
        string? json;
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try { _store.TryGetValue((tenantId.Value, id.Value), out json); }
        finally { _gate.Release(); }
        if (json is null) return null;
        var snapshot = JsonSerializer.Deserialize<CalendarEventSnapshot>(json, JsonOptions)
            ?? throw new InvalidOperationException($"Corrupt snapshot for calendar event {id}.");
        return snapshot.ToEntity();
    }

    /// <inheritdoc />
    public async Task<IReadOnlyList<CalendarEvent>> ListAsync(TenantId tenantId, CancellationToken ct = default)
    {
        var tenant = tenantId.Value;
        List<string> rows;
        await _gate.WaitAsync(ct).ConfigureAwait(false);
        try { rows = [.. _store.Where(kvp => kvp.Key.Tenant == tenant).Select(kvp => kvp.Value)]; }
        finally { _gate.Release(); }
        return [.. rows
            .Select(json => JsonSerializer.Deserialize<CalendarEventSnapshot>(json, JsonOptions)!.ToEntity())
            .OrderBy(e => e.Start)
            .ThenBy(e => e.Id.Value)];
    }

    /// <inheritdoc />
    public Task<bool> RemoveAsync(TenantId tenantId, CalendarEventId id, CancellationToken ct = default)
    {
        return LockedAsync(() =>
        {
            if (!_store.TryRemove((tenantId.Value, id.Value), out var json))
                return false;
            // A release frees capacity, so it moves the epoch too: a claim that read capacity before
            // the release must re-read rather than commit against the stale count.
            BumpEpochs(JsonSerializer.Deserialize<CalendarEventSnapshot>(json, JsonOptions)!.ToEntity());
            return true;
        }, ct);
    }
}
