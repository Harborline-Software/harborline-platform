using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Scheduling.Models;
using Harborline.Kernel.Core;
using Xunit;

namespace Harborline.Blocks.Calendar.Tests;

/// <summary>
/// Coverage for <see cref="InMemoryCalendarEventStore"/> — the date-granular series/occurrence
/// store. Round-trips go through real (de)serialization, so EXDATE + RECURRENCE-ID overrides must
/// survive persistence intact.
/// </summary>
public sealed class InMemoryCalendarEventStoreTests
{
    private static readonly TenantId Tenant = new("acme");
    private static readonly TenantId OtherTenant = new("globex");
    private static readonly Guid Actor = Guid.NewGuid();

    [Fact]
    public async Task SaveThenGet_RoundTripsTemporalCore()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(
            Tenant, "Quarterly review", new DateOnly(2026, 1, 5), new DateOnly(2026, 1, 6), Actor,
            rrule: "FREQ=MONTHLY;INTERVAL=3", timezone: "America/Los_Angeles");

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.NotNull(loaded);
        Assert.Equal(ev.Id, loaded!.Id);
        Assert.Equal(ev.Title, loaded.Title);
        Assert.Equal(ev.Start, loaded.Start);
        Assert.Equal(ev.End, loaded.End);
        Assert.Equal(ev.Rrule, loaded.Rrule);
        Assert.Equal("America/Los_Angeles", loaded.Timezone);
        Assert.Equal(ev.Status, loaded.Status);
        Assert.Equal(ev.CreatedBy, loaded.CreatedBy);
        Assert.Equal(ev.Version, loaded.Version);
    }

    [Fact]
    public async Task Create_PreservesExplicitCreatedAt_BeforeAndAfterStoreRoundTrip()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(
            Tenant, "Caller-timestamped event", new DateOnly(2026, 3, 5), new DateOnly(2026, 3, 5), Actor,
            createdAt: new DateTimeOffset(2026, 3, 4, 12, 34, 56, TimeSpan.Zero));

        Assert.Equal(new DateTimeOffset(2026, 3, 4, 12, 34, 56, TimeSpan.Zero), ev.CreatedAt);

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.NotNull(loaded);
        Assert.Equal(new DateTimeOffset(2026, 3, 4, 12, 34, 56, TimeSpan.Zero), loaded!.CreatedAt);
    }

    [Fact]
    public async Task SaveThenGet_RoundTripsExdatesAndOverrides()
    {
        var store = new InMemoryCalendarEventStore();
        var anchor = new DateOnly(2026, 1, 5);
        var ev = CalendarEvent.Create(Tenant, "Standup", anchor, anchor, Actor, rrule: "FREQ=WEEKLY;BYDAY=MO");

        ev.CancelOccurrence(new DateOnly(2026, 1, 12), Actor);
        ev.OverrideOccurrence(
            new OccurrenceOverride
            {
                RecurrenceId = new DateOnly(2026, 1, 19),
                NewStart     = new DateOnly(2026, 1, 20),
                NewEnd       = new DateOnly(2026, 1, 20),
                NewTitle     = "Standup (moved)",
            },
            Actor);

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.NotNull(loaded);

        // EXDATE survived.
        Assert.Contains(new DateOnly(2026, 1, 12), loaded!.ExceptionDates);
        Assert.Single(loaded.ExceptionDates);

        // RECURRENCE-ID override survived with all its fields.
        Assert.True(loaded.Overrides.TryGetValue(new DateOnly(2026, 1, 19), out var ov));
        Assert.Equal(new DateOnly(2026, 1, 20), ov!.NewStart);
        Assert.Equal(new DateOnly(2026, 1, 20), ov.NewEnd);
        Assert.Equal("Standup (moved)", ov.NewTitle);
        Assert.False(ov.IsCancelled);

        // And the loaded entity expands identically to the in-memory one.
        var sut = new CalendarEventExpansionService(new Foundation.Scheduling.InMemoryRruleExpansionService());
        var before = sut.Expand(ev, new DateOnly(2026, 1, 1), new DateOnly(2026, 1, 31));
        var after = sut.Expand(loaded, new DateOnly(2026, 1, 1), new DateOnly(2026, 1, 31));
        Assert.Equal(before.Select(o => (o.Start, o.Title, o.IsOverride)),
                     after.Select(o => (o.Start, o.Title, o.IsOverride)));
    }

    [Fact]
    public async Task SaveThenGet_RoundTripsTimeOfDay()
    {
        // S1: the wall-clock StartTime/EndTime must survive serialization round-trip.
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(
            Tenant, "Timed standup", new DateOnly(2026, 1, 5), new DateOnly(2026, 1, 5), Actor,
            rrule: "FREQ=WEEKLY;BYDAY=MO", timezone: "America/Los_Angeles",
            startTime: new TimeOnly(9, 0), endTime: new TimeOnly(9, 30));

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.NotNull(loaded);
        Assert.Equal(new TimeOnly(9, 0), loaded!.StartTime);
        Assert.Equal(new TimeOnly(9, 30), loaded.EndTime);

        // And the loaded entity expands to identical UTC instants.
        var sut = new CalendarEventExpansionService(new Foundation.Scheduling.InMemoryRruleExpansionService());
        var winStart = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
        var winEnd = new DateTimeOffset(2026, 1, 31, 23, 59, 0, TimeSpan.Zero);
        var before = sut.ExpandInstants(ev, winStart, winEnd);
        var after = sut.ExpandInstants(loaded, winStart, winEnd);
        Assert.Equal(before.Select(o => (o.StartUtc, o.EndUtc, o.Title)),
                     after.Select(o => (o.StartUtc, o.EndUtc, o.Title)));
    }

    [Fact]
    public async Task SaveThenGet_RoundTripsExplicitAllDayCivilDates()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(
            Tenant, "DST fallback weekend", new DateOnly(2026, 11, 1), new DateOnly(2026, 11, 2), Actor,
            timezone: "America/New_York", allDay: true);

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.NotNull(loaded);
        Assert.True(loaded!.AllDay);
        // Midnight UTC for these dates is still the prior civil day in New York. Persisting instants
        // rather than DateOnly values would roll the all-day event backwards across the DST boundary.
        Assert.Equal(new DateOnly(2026, 11, 1), loaded.Start);
        Assert.Equal(new DateOnly(2026, 11, 2), loaded.End);
        Assert.Equal(TimeOnly.MinValue, loaded.StartTime);
        Assert.Equal(TimeOnly.MinValue, loaded.EndTime);
    }

    [Fact]
    public void AllDayCreation_RejectsWallClockFields()
    {
        Assert.Throws<ArgumentException>(() => CalendarEvent.Create(
            Tenant, "Invalid all-day event", new DateOnly(2026, 3, 8), new DateOnly(2026, 3, 8), Actor,
            startTime: new TimeOnly(9, 0), endTime: new TimeOnly(10, 0), allDay: true));
    }

    [Fact]
    public async Task SaveThenGet_RoundTripsOverrideTimeOfDay()
    {
        // S1: an override's NewStartTime/NewEndTime must survive too.
        var store = new InMemoryCalendarEventStore();
        var anchor = new DateOnly(2026, 1, 5);
        var ev = CalendarEvent.Create(
            Tenant, "Standup", anchor, anchor, Actor,
            rrule: "FREQ=WEEKLY;BYDAY=MO", timezone: "America/Los_Angeles",
            startTime: new TimeOnly(9, 0), endTime: new TimeOnly(9, 30));
        ev.OverrideOccurrence(
            new OccurrenceOverride
            {
                RecurrenceId = new DateOnly(2026, 1, 19),
                NewStart     = new DateOnly(2026, 1, 19),
                NewStartTime = new TimeOnly(8, 0),
                NewEndTime   = new TimeOnly(8, 30),
            },
            Actor);

        await store.SaveAsync(ev);
        var loaded = await store.GetAsync(Tenant, ev.Id);

        Assert.True(loaded!.Overrides.TryGetValue(new DateOnly(2026, 1, 19), out var ov));
        Assert.Equal(new TimeOnly(8, 0), ov!.NewStartTime);
        Assert.Equal(new TimeOnly(8, 30), ov.NewEndTime);
    }

    [Fact]
    public async Task Get_IsTenantScoped()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(Tenant, "Private", new DateOnly(2026, 1, 5), new DateOnly(2026, 1, 5), Actor);
        await store.SaveAsync(ev);

        // Same id, different tenant → not found (composite (TenantId, Id) keying).
        Assert.Null(await store.GetAsync(OtherTenant, ev.Id));
        Assert.NotNull(await store.GetAsync(Tenant, ev.Id));
    }

    [Fact]
    public async Task List_ReturnsOnlyTenantEvents_OrderedByStart()
    {
        var store = new InMemoryCalendarEventStore();
        var a = CalendarEvent.Create(Tenant, "March", new DateOnly(2026, 3, 1), new DateOnly(2026, 3, 1), Actor);
        var b = CalendarEvent.Create(Tenant, "January", new DateOnly(2026, 1, 1), new DateOnly(2026, 1, 1), Actor);
        var c = CalendarEvent.Create(OtherTenant, "Other", new DateOnly(2026, 2, 1), new DateOnly(2026, 2, 1), Actor);
        await store.SaveAsync(a);
        await store.SaveAsync(b);
        await store.SaveAsync(c);

        var list = await store.ListAsync(Tenant);

        Assert.Equal(2, list.Count);
        Assert.Equal(new[] { "January", "March" }, list.Select(e => e.Title)); // ordered by Start
        Assert.DoesNotContain(list, e => e.Title == "Other");
    }

    [Fact]
    public async Task Save_IsUpsert_AndPreservesLatestState()
    {
        var store = new InMemoryCalendarEventStore();
        var anchor = new DateOnly(2026, 1, 5);
        var ev = CalendarEvent.Create(Tenant, "Standup", anchor, anchor, Actor, rrule: "FREQ=WEEKLY;BYDAY=MO");
        await store.SaveAsync(ev);

        // Mutate + re-save: the upsert replaces, the EXDATE is now present.
        ev.CancelOccurrence(new DateOnly(2026, 1, 12), Actor);
        await store.SaveAsync(ev);

        var loaded = await store.GetAsync(Tenant, ev.Id);
        Assert.Contains(new DateOnly(2026, 1, 12), loaded!.ExceptionDates);
        Assert.Single(await store.ListAsync(Tenant)); // still one event, not duplicated
    }

    [Fact]
    public async Task Remove_IsIdempotent()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = CalendarEvent.Create(Tenant, "Temp", new DateOnly(2026, 1, 5), new DateOnly(2026, 1, 5), Actor);
        await store.SaveAsync(ev);

        Assert.True(await store.RemoveAsync(Tenant, ev.Id));
        Assert.False(await store.RemoveAsync(Tenant, ev.Id)); // second remove is a no-op
        Assert.Null(await store.GetAsync(Tenant, ev.Id));
    }

    // T-606 allocation-write: the occupancy half of the one joined commit. Oracles: ADR-0195 decisions 1–3 (the participant
    // publishes with the enclosing commit or not at all) and ADR-0095 ruling 8 / booking-eng-24 (every capacity epoch is
    // compared before anything is written). Literal expectations only: event ids, epochs and the staged evidence.
    private static readonly ParticipantRef Room = ParticipantRef.Asset("room-1");
    private static readonly KernelOperationIdentity Operation = new("booking-occupancy:rec-1", "booking-occupancy:acme:actor:op-1", "sha256:digest");
    private static readonly KernelAuditEvidence Audit = new("audit-1", "actor", new DateTimeOffset(2026, 3, 4, 9, 0, 0, TimeSpan.Zero), "{}"u8.ToArray());

    private static CalendarEvent Occupying(TenantId tenant, ParticipantRef resource)
    {
        var ev = CalendarEvent.Create(tenant, "Induction", new DateOnly(2026, 3, 4), new DateOnly(2026, 3, 5), Actor);
        ev.SetResource(resource, Actor, ParticipationStatus.Confirmed);
        return ev;
    }

    private static async Task<ICalendarOccupancyTransaction> StagedAsync(
        InMemoryCalendarEventStore store, IReadOnlyList<CalendarEvent> events, long expectedEpoch)
    {
        var tx = store.Begin(Tenant, events, new Dictionary<ParticipantRef, long> { [Room] = expectedEpoch });
        await tx.StageOperationAsync(Operation);
        await tx.StageRecordAsync(events);
        await tx.StageAuditAsync(Audit);
        return tx;
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task An_occupancy_commit_publishes_events_epochs_and_evidence_only_with_the_joined_commit()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);
        var tx = await StagedAsync(store, [ev], 0);

        var result = await tx.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(7, true)));

        Assert.Equal(7, result);
        Assert.NotNull(await store.GetAsync(Tenant, ev.Id));
        Assert.Equal(1, await store.GetCapacityEpochAsync(Tenant, Room));
        var evidence = Assert.Single(await store.OccupancyEvidenceAsync(Tenant));
        Assert.Equal(("booking-occupancy:rec-1", "audit-1"), (evidence.Operation.CommandId, evidence.Audit.AuditId));
        Assert.Equal([ev.Id.Value], evidence.EventIds);
        Assert.Empty(await store.OccupancyEvidenceAsync(OtherTenant));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task An_occupancy_commit_whose_joined_commit_does_not_publish_writes_nothing()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);
        var tx = await StagedAsync(store, [ev], 0);

        var result = await tx.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(0, false)));

        Assert.Equal(0, result);
        Assert.Null(await store.GetAsync(Tenant, ev.Id));
        Assert.Equal(0, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Empty(await store.OccupancyEvidenceAsync(Tenant));
    }

    [Fact]
    public async Task Occupancy_uses_one_snapshot_when_the_caller_mutates_an_event_during_commit()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);
        var other = ParticipantRef.Asset("room-2");
        var tx = await StagedAsync(store, [ev], 0);
        var calls = 0;
        var result = await tx.CommitAsync(_ =>
        {
            calls++;
            ev.SetResource(other, Actor, ParticipationStatus.Confirmed);
            return ValueTask.FromResult(new OccupancyCommit<int>(7, true));
        });
        Assert.Equal(7, result);
        Assert.Equal(1, calls);
        Assert.Equal(Room, (await store.GetAsync(Tenant, ev.Id))!.ResourceRef);
        Assert.Equal(1, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Equal(0, await store.GetCapacityEpochAsync(Tenant, other));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Single_event_save_uses_one_snapshot_when_the_caller_mutates_while_waiting(bool conditional)
    {
        var store = new InMemoryCalendarEventStore();
        var tx = await StagedAsync(store, [], 0);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var holding = tx.CommitAsync(async _ =>
        {
            entered.SetResult();
            await release.Task;
            return new OccupancyCommit<int>(0, false);
        }).AsTask();
        await entered.Task;
        var ev = Occupying(Tenant, Room);
        var other = ParticipantRef.Asset("room-2");
        var save = conditional ? store.SaveIfCapacityUnchangedAsync(ev, Room, 0) : store.SaveAsync(ev);
        try
        {
            Assert.False(save.IsCompleted);
            ev.SetResource(other, Actor, ParticipationStatus.Confirmed);
        }
        finally { release.SetResult(); }
        await holding;
        await save;
        Assert.Equal(Room, (await store.GetAsync(Tenant, ev.Id))!.ResourceRef);
        Assert.Equal(1, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Equal(0, await store.GetCapacityEpochAsync(Tenant, other));
    }

    [Fact]
    public void Begin_refuses_an_unset_tenant_before_a_commit_can_run()
    {
        var store = new InMemoryCalendarEventStore();
        Assert.Throws<ArgumentException>(() => store.Begin(default, [], new Dictionary<ParticipantRef, long>()));
    }

    [Fact]
    [Trait("Holds", "booking-eng-24")]
    public async Task A_moved_epoch_refuses_before_the_joined_commit_runs_and_writes_nothing()
    {
        var store = new InMemoryCalendarEventStore();
        await store.SaveAsync(Occupying(Tenant, Room));
        var ev = Occupying(Tenant, Room);
        var tx = await StagedAsync(store, [ev], 0);
        var ran = false;

        await Assert.ThrowsAsync<CapacityEpochMovedException>(() =>
            tx.CommitAsync(_ => { ran = true; return ValueTask.FromResult(new OccupancyCommit<int>(7, true)); }).AsTask());

        Assert.False(ran);
        Assert.Null(await store.GetAsync(Tenant, ev.Id));
        Assert.Equal(1, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Empty(await store.OccupancyEvidenceAsync(Tenant));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task A_failing_joined_commit_writes_nothing_and_propagates()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);
        var tx = await StagedAsync(store, [ev], 0);

        await Assert.ThrowsAsync<TimeoutException>(() =>
            tx.CommitAsync<int>(_ => throw new TimeoutException()).AsTask());

        Assert.Null(await store.GetAsync(Tenant, ev.Id));
        Assert.Equal(0, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Empty(await store.OccupancyEvidenceAsync(Tenant));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task Writes_and_epoch_reads_behind_an_open_occupancy_commit_await_the_gate_and_honour_their_token()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);
        var tx = await StagedAsync(store, [ev], 0);
        var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var commit = tx.CommitAsync(async _ => { entered.SetResult(); await release.Task; return new OccupancyCommit<int>(7, true); }).AsTask();
        await entered.Task;

        // The occupancy commit holds the gate across its awaited joined commit. A caller waiting behind it must get a pending
        // task it can cancel, not a blocked thread.
        using var cancel = new CancellationTokenSource();
        var other = Occupying(Tenant, ParticipantRef.Asset("room-2"));
        var epochs = new Dictionary<ParticipantRef, long> { [Room] = 0 };
        var arrived = Enumerable.Range(0, 5).Select(_ => new TaskCompletionSource<Task>(TaskCreationOptions.RunContinuationsAsynchronously)).ToArray();
        Task[] starters =
        [
            Task.Run(() => arrived[0].SetResult(store.SaveAsync(other, cancel.Token))),
            Task.Run(() => arrived[1].SetResult(store.GetCapacityEpochAsync(Tenant, Room, cancel.Token))),
            Task.Run(() => arrived[2].SetResult(store.SaveIfCapacityUnchangedAsync(other, Room, 0, cancel.Token))),
            Task.Run(() => arrived[3].SetResult(store.SaveAllIfCapacityUnchangedAsync(Tenant, [other], epochs, cancel.Token))),
            Task.Run(() => arrived[4].SetResult(store.RemoveAsync(Tenant, ev.Id, cancel.Token))),
        ];
        try
        {
            var waiting = await Task.WhenAll(arrived.Select(signal => signal.Task)).WaitAsync(TimeSpan.FromSeconds(10));
            await Task.WhenAll(starters);
            Assert.All(waiting, call => Assert.False(call.IsCompleted));
            await cancel.CancelAsync();
            foreach (var call in waiting)
                await Assert.ThrowsAnyAsync<OperationCanceledException>(() => call.WaitAsync(TimeSpan.FromSeconds(10)));
        }
        finally { release.TrySetResult(); }
        Assert.Equal(7, await commit);
        Assert.Null(await store.GetAsync(Tenant, other.Id));
        Assert.NotNull(await store.GetAsync(Tenant, ev.Id));
        Assert.Equal(1, await store.GetCapacityEpochAsync(Tenant, Room));
    }

    [Fact]
    public async Task An_occupancy_transaction_is_staged_once_and_committed_once()
    {
        var store = new InMemoryCalendarEventStore();
        var ev = Occupying(Tenant, Room);

        var unstaged = store.Begin(Tenant, [ev], new Dictionary<ParticipantRef, long> { [Room] = 0 });
        await unstaged.StageOperationAsync(Operation);
        await Assert.ThrowsAsync<InvalidOperationException>(() => unstaged.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(7, true))).AsTask());
        Assert.Null(await store.GetAsync(Tenant, ev.Id));

        var tx = await StagedAsync(store, [ev], 0);
        await tx.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(7, true)));
        await Assert.ThrowsAsync<InvalidOperationException>(() => tx.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(7, true))).AsTask());
        Assert.Single(await store.OccupancyEvidenceAsync(Tenant));
    }

    [Fact]
    public async Task An_occupancy_transaction_refuses_a_null_operation_event_list_or_audit()
    {
        var tx = new InMemoryCalendarEventStore().Begin(Tenant, [], new Dictionary<ParticipantRef, long>());
        Assert.Equal("operation", (await Assert.ThrowsAsync<ArgumentNullException>(() => tx.StageOperationAsync(null!).AsTask())).ParamName);
        Assert.Equal("record", (await Assert.ThrowsAsync<ArgumentNullException>(() => tx.StageRecordAsync(null!).AsTask())).ParamName);
        Assert.Equal("audit", (await Assert.ThrowsAsync<ArgumentNullException>(() => tx.StageAuditAsync(null!).AsTask())).ParamName);
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task Staging_events_other_than_the_ones_the_transaction_opened_with_is_refused_and_publishes_nothing()
    {
        var store = new InMemoryCalendarEventStore();
        var tx = store.Begin(Tenant, [Occupying(Tenant, Room)], new Dictionary<ParticipantRef, long> { [Room] = 0 });
        await tx.StageOperationAsync(Operation);

        var refused = await Assert.ThrowsAsync<ArgumentException>(() => tx.StageRecordAsync([Occupying(Tenant, Room)]).AsTask());
        Assert.Equal("record", refused.ParamName);
        await tx.StageAuditAsync(Audit);
        await Assert.ThrowsAsync<InvalidOperationException>(() => tx.CommitAsync(_ => ValueTask.FromResult(new OccupancyCommit<int>(7, true))).AsTask());

        Assert.Empty(await store.ListAsync(Tenant));
        Assert.Equal(0, await store.GetCapacityEpochAsync(Tenant, Room));
        Assert.Empty(await store.OccupancyEvidenceAsync(Tenant));
    }

    [Fact]
    public async Task List_orders_events_that_start_together_by_id()
    {
        var store = new InMemoryCalendarEventStore();
        var day = new DateOnly(2026, 3, 4);
        var events = Enumerable.Range(0, 4).Select(i => CalendarEvent.Create(Tenant, $"Event {i}", day, day, Actor)).ToArray();
        foreach (var ev in events)
            await store.SaveAsync(ev);

        Assert.Equal(events.Select(e => e.Id.Value).Order(), (await store.ListAsync(Tenant)).Select(e => e.Id.Value));
    }

    [Fact]
    public void Begin_refuses_another_tenants_events_and_null_arguments()
    {
        var store = new InMemoryCalendarEventStore();
        var epochs = new Dictionary<ParticipantRef, long> { [Room] = 0 };

        var foreign = Assert.Throws<ArgumentException>(() => store.Begin(Tenant, [Occupying(OtherTenant, Room)], epochs));
        Assert.Equal("calendarEvents", foreign.ParamName);
        Assert.Throws<ArgumentException>(() => store.Begin(Tenant, [Occupying(Tenant, Room), Occupying(OtherTenant, Room)], epochs));
        Assert.Equal("calendarEvents", Assert.Throws<ArgumentNullException>(() => store.Begin(Tenant, null!, epochs)).ParamName);
        Assert.Equal("expectedEpochs", Assert.Throws<ArgumentNullException>(() => store.Begin(Tenant, [], null!)).ParamName);
    }
}
