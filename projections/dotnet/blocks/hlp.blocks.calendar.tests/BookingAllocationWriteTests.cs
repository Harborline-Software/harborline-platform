using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.Calendar.Booking;
using Harborline.Blocks.Calendar.Models;
using Harborline.Blocks.Calendar.Services;
using Harborline.Contracts.Authorization;
using Harborline.Contracts.Fields;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.Scheduling;
using Harborline.Foundation.Scheduling.Models;
using Harborline.Foundation.Scheduling.Services;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Blocks.Calendar.Tests;

/// <summary>
/// T-606 allocation-write: one claim writes one Allocation record and all of its occupancy, and none of it is visible
/// until the one kernel commit. Oracles, all literal here: DES-0025 <c>booking-ck-16</c> (the seven members and their
/// order); ADR-0052 (an Allocation is a catalogue record written through the ordinary Records pipeline); ADR-0195
/// decisions 1–3 (the occupancy joins the record's execution and publishes with it or not at all); ADR-0196 decision 1
/// (the claim pins the Bookable's version); ADR-0095 ruling 8 and <c>booking-eng-24</c> (a moved capacity epoch writes
/// nothing). Every "nothing" is read back through a reopened Records journal, so the assertion survives a reader restart.
/// </summary>
public sealed class BookingAllocationWriteTests
{
    private static readonly TenantId Acme = new("acme");
    private static readonly TenantId Globex = new("globex");
    private static readonly Guid Actor = Guid.Parse("7a6f3c2e-0000-4000-8000-000000000007");
    private const string ActorId = "oidc:claimant";
    private static readonly DateOnly Day = new(2026, 3, 4);

    private static readonly ParticipantRef RoomRef = ParticipantRef.Asset("asset-room");
    private static readonly ParticipantRef SeatsRef = ParticipantRef.Asset("asset-seats");
    private static readonly BookableClaimResource Room = new(RoomRef, new("Room", "type-asset", CapacityKind.Exclusive, null, 0, 30, [], "base-hours"));
    private static readonly BookableClaimResource Seats = new(SeatsRef, new("Seats", "type-asset", CapacityKind.Pool, 2, 0, 0, [], "base-hours"));
    private static readonly BookingBookableDefinition Induction = new("Induction", "type-visit", [60], ["Room", "Seats"], [], null, false);
    private static readonly BookingBookableDefinition SeatOnly = new("Seat", "type-visit", [60], ["Seats"], [], null, false);
    private static readonly BookableClaimResource[] All = [Room, Seats];

    private static DateTimeOffset Utc(int hour) => new(2026, 3, 4, hour, 0, 0, TimeSpan.Zero);

    private static BookingClaimWrite Write(string operationId, TenantId? tenant = null, string bookable = "induction") =>
        new(operationId, new DefinitionBinding(new DefinitionKey((tenant ?? Acme).Value, DefinitionKind.Bookables, bookable), $"{bookable}@1.0.0"),
            "learner.7");

    [Fact]
    public async Task A_plain_records_create_does_not_satisfy_a_booking_replay()
    {
        var (pipeline, events, claims) = await SutAsync();
        var body = new BookingAllocation("induction", "induction@1.0.0", "learner.7", TimeInterval.Of(Utc(10), Utc(11)),
            BookingAllocationRecord.Confirmed, ["asset:asset-room", "asset:asset-seats"], null);
        var direct = await pipeline.Records.CreateAsync(new("acme", ActorId),
            new("platform.allocation", "shared-op", BookingAllocationRecord.ToBody(body)));
        Assert.NotNull(direct.Receipt);
        var first = await claims.Claim(Acme, Write("shared-op"), Induction, All, Utc(10), Utc(11));
        Assert.True(first.Claimed);
        Assert.False(first.Replayed);
        Assert.NotEqual(direct.Receipt!.RecordId, first.Allocation!.RecordId);
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
        var retry = await claims.Claim(Acme, Write("shared-op"), Induction, All, Utc(10), Utc(11));
        Assert.True(retry.Replayed);
        Assert.Equal(first.Allocation.RecordId, retry.Allocation!.RecordId);
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
    }

    [Theory]
    [InlineData("globex", DefinitionKind.Bookables)]
    [InlineData("acme", DefinitionKind.Resources)]
    public async Task A_claim_refuses_a_bookable_binding_from_another_tenant_or_kind(string tenant, DefinitionKind kind)
    {
        var (pipeline, events, claims) = await SutAsync();
        var claim = new BookingClaimWrite("bad-binding", new(new(tenant, kind, "induction"), "induction@1.0.0"), "learner.7");
        var outcome = await claims.Claim(Acme, claim, Induction, All, Utc(10), Utc(11));
        Assert.Equal("booking.claim.requirement_unresolved", outcome.Refusal);
        Assert.Empty(await events.ListAsync(Acme));
        Assert.Empty(await RowsAsync(pipeline.Reopen(), Acme));
    }

    [Fact]
    [Trait("Holds", "booking-ck-16")]
    [Trait("Holds", "ADR-0196")]
    public async Task One_claim_commits_one_attributed_allocation_with_the_pinned_version_and_all_occupancy()
    {
        var (pipeline, events, claims) = await SutAsync();

        var outcome = await claims.Claim(Acme, Write("claim:1"), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        Assert.False(outcome.Replayed);
        Assert.Equal(2, outcome.Events.Count);
        Assert.Equal(("platform.allocation", "1.0.0"), (outcome.Allocation!.RecordTypeId, outcome.Allocation.Version));
        var reopened = pipeline.Reopen();
        var row = Assert.Single(await RowsAsync(reopened, Acme));
        Assert.Equal((ActorId, "claim:1", outcome.Allocation.RecordId), (row.ActorId, row.OperationId, row.RecordId));
        // The stored body is the Records row contract's: members in ordinal key order (RecordWriteRow.Body). The DES member
        // order is the type's field order, asserted where the type is declared.
        Assert.Equal(JsonNode.Parse("""
            {"bookable_id":"induction","bookable_version_id":"induction@1.0.0",
             "held_resources":["asset:asset-room","asset:asset-seats"],"state":"confirmed","subject_id":"learner.7",
             "swapped_from_id":null,"window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:00:00.0000000+00:00"}
            """)!.ToJsonString(), JsonNode.Parse(row.Body.Span)!.ToJsonString());
        Assert.Equal(outcome.Events.Select(e => e.Id.Value).Order(), (await events.ListAsync(Acme)).Select(e => e.Id.Value).Order());
        Assert.All(await events.ListAsync(Acme), e => Assert.Equal(Actor, e.CreatedBy));

        // The occupancy joined the record's execution: its evidence names the record and the record's operation.
        var evidence = Assert.Single(await events.OccupancyEvidenceAsync(Acme));
        Assert.Equal($"booking-occupancy:{outcome.Allocation.RecordId}", evidence.Operation.CommandId);
        Assert.Equal("booking-occupancy:4:acme13:oidc:claimant7:claim:1", evidence.Operation.IdempotencyKey);
        Assert.Equal(ActorId, evidence.Audit.ActorId);
        Assert.Equal(outcome.Events.Select(e => e.Id.Value).Order(), evidence.EventIds.Order());
        var payload = JsonNode.Parse(evidence.Audit.Payload.Span)!.AsObject();
        Assert.Equal(["allocation_record_id", "event_ids"], payload.Select(member => member.Key));
        Assert.Equal(outcome.Allocation.RecordId, payload["allocation_record_id"]!.GetValue<string>());
        Assert.Equal(outcome.Events.Select(e => e.Id.Value.ToString("D")), payload["event_ids"]!.AsArray().Select(id => id!.GetValue<string>()));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task Neither_the_allocation_nor_its_occupancy_is_visible_before_the_one_commit()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var seen = new List<string>();
        var observed = new ObservedOccupancy(events)
        {
            BeforeCommit = async _ =>
            {
                var reopened = pipeline.Reopen();
                seen.Add($"records:{(await reopened.ReadCommittedAsync("acme", 0)).Count}");
                seen.Add($"operation:{(await reopened.FindAsync(new RecordWriteOperationKey("acme", ActorId, "claim-visible") { Origin = BookingAllocationWrite.OperationOrigin }) is null ? "absent" : "present")}");
                seen.Add($"events:{(await events.ListAsync(Acme)).Count}");
                seen.Add($"epoch:{await events.GetCapacityEpochAsync(Acme, RoomRef)}");
            },
        };
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor), observed);

        var outcome = await claims.Claim(Acme, Write("claim-visible"), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        Assert.Equal(["records:0", "operation:absent", "events:0", "epoch:0"], seen);
        Assert.Equal("oidc:claimant", Assert.Single(pipeline.Asked).Principal);
        Assert.Single(await RowsAsync(pipeline.Reopen(), Acme));
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
        Assert.Equal(1, await events.GetCapacityEpochAsync(Acme, RoomRef));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task A_calendar_read_between_the_records_commit_and_the_occupancy_publish_waits_for_the_occupancy()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var recordsBetween = -1;
        Task<IReadOnlyList<CalendarEvent>>? calendarBetween = null;
        var observed = new ObservedOccupancy(events)
        {
            AfterRecordsCommit = async () =>
            {
                // The record has published to the journal; the occupancy has not yet. A calendar read started here must not
                // answer from the gap: it is held until the occupancy publishes, so it can never miss what the row claims.
                recordsBetween = (await pipeline.Reopen().ReadCommittedAsync("acme", 0)).Count;
                calendarBetween = events.ListAsync(Acme);
                Assert.False(calendarBetween.IsCompleted, "A calendar read answered between the record and its occupancy.");
            },
        };
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor), observed);

        var outcome = await claims.Claim(Acme, Write("claim-between"), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        Assert.Equal(1, recordsBetween);
        Assert.Equal(2, (await calendarBetween!).Count);
        Assert.Equal(outcome.Events.Select(e => e.Id.Value).Order(), (await calendarBetween!).Select(e => e.Id.Value).Order());
    }

    [Fact]
    [Trait("Holds", "booking-eng-24")]
    [Trait("Holds", "ADR-0195")]
    public async Task A_capacity_epoch_moved_at_commit_publishes_nothing_and_the_recheck_refuses_the_taken_room()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var competitor = Occupying(RoomRef, Utc(10), Utc(11));
        var observed = new ObservedOccupancy(events)
        {
            BeforeCommit = attempt => attempt == 1 ? events.SaveAsync(competitor) : Task.CompletedTask,
        };
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor), observed);

        var outcome = await claims.Claim(Acme, Write("claim-raced"), Induction, All, Utc(10), Utc(11));

        Assert.Equal(BookableClaimCodes.CapacityExhausted, outcome.Refusal);
        Assert.Null(outcome.Allocation);
        Assert.Equal(1, observed.Begins);
        await AssertNothingPublishedAsync(pipeline, events, "claim-raced", expectedEvents: [competitor.Id.Value]);
        Assert.Equal(1, await events.GetCapacityEpochAsync(Acme, RoomRef));
        Assert.Equal(0, await events.GetCapacityEpochAsync(Acme, SeatsRef));
    }

    [Fact]
    [Trait("Holds", "booking-eng-24")]
    public async Task Losing_every_epoch_refuses_contended_and_publishes_nothing()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        // Each attempt loses the epoch to an occupy-and-release, so capacity stays free but never stays still.
        var observed = new ObservedOccupancy(events)
        {
            BeforeCommit = async _ =>
            {
                var churn = Occupying(SeatsRef, Utc(14), Utc(15));
                await events.SaveAsync(churn);
                await events.RemoveAsync(Acme, churn.Id);
            },
        };
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor), observed);

        var outcome = await claims.Claim(Acme, Write("claim-contended"), Induction, All, Utc(10), Utc(11));

        Assert.Equal(BookableClaimCodes.Contended, outcome.Refusal);
        Assert.Equal(3, observed.Begins);
        await AssertNothingPublishedAsync(pipeline, events, "claim-contended", expectedEvents: []);
        Assert.Equal(0, await events.GetCapacityEpochAsync(Acme, RoomRef));
    }

    [Theory]
    [Trait("Holds", "ADR-0195")]
    [InlineData("stage", typeof(OccupancyFault))]
    [InlineData("records-commit", typeof(UnauthorizedAccessException))]
    public async Task A_joined_participant_or_commit_failure_publishes_nothing(string failAt, Type failure)
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var observed = new ObservedOccupancy(events) { FailAt = failAt, Journal = pipeline.Journal };
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor), observed);

        var error = await Assert.ThrowsAnyAsync<Exception>(() => claims.Claim(Acme, Write("claim-fails"), Induction, All, Utc(10), Utc(11)));
        Assert.IsType(failure, error);

        await AssertNothingPublishedAsync(pipeline, events, "claim-fails", expectedEvents: []);
        Assert.Equal(0, await events.GetCapacityEpochAsync(Acme, RoomRef));

        // Nothing was accepted, so the same operation id is still a first-seen claim.
        var retry = await pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor))
            .Claim(Acme, Write("claim-fails"), Induction, All, Utc(10), Utc(11));
        Assert.True(retry.Claimed);
        Assert.False(retry.Replayed);
    }

    [Fact]
    public async Task T1334_Records_gate_and_audit_use_authenticated_principal_not_party()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var context = new AuthenticatedRequester();
        var claims = pipeline.Claims(await RuntimeAsync(events), events, context);

        var outcome = await claims.Claim(Acme, Write("authenticated-actor"), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        Assert.Equal("oidc:alice", Assert.Single(pipeline.Asked).Principal);
        Assert.Equal("oidc:alice", Assert.Single(await events.OccupancyEvidenceAsync(Acme)).Audit.ActorId);
    }

    [Fact]
    public async Task T1334_Cross_tenant_claim_refuses_before_reading_or_writing()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = System.Reflection.DispatchProxy.Create<IAvailabilityRuntime, ReadCounter>();
        var requester = new AuthenticatedRequester();
        var claims = pipeline.Claims(runtime, events, requester);

        var outcome = await claims.Claim(Globex, Write("cross-tenant", Globex), Induction, All, Utc(10), Utc(11));
        Assert.Equal(0, ((ReadCounter)runtime).Reads);
        Assert.Equal(0, requester.PartyReads);

        Assert.Equal("booking.claim.tenant_mismatch", outcome.Refusal);
        Assert.Empty(pipeline.Asked);
        Assert.Empty(await events.ListAsync(Globex));
        Assert.Empty(await RowsAsync(pipeline.Reopen(), Globex));
    }

    [Fact]
    public async Task T1334_Absent_tenant_uses_authenticated_tenant()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new AuthenticatedRequester());
        var outcome = await claims.Claim(null, Write("no-tenant"), Induction, All, Utc(10), Utc(11));
        Assert.True(outcome.Claimed);
        Assert.Equal("acme", Assert.Single(pipeline.Asked).Tenant);
        Assert.Single(await RowsAsync(pipeline.Reopen(), Acme));
    }

    [Fact]
    public async Task T1334_Two_principals_for_one_party_are_distinct_actors()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = await RuntimeAsync(events);
        var first = pipeline.Claims(runtime, events, new AuthenticatedRequester("oidc:alice"));
        var second = pipeline.Claims(runtime, events, new AuthenticatedRequester("oidc:bob"));
        Assert.True((await first.Claim(Acme, Write("alice"), Induction, All, Utc(10), Utc(11))).Claimed);
        Assert.True((await second.Claim(Acme, Write("bob"), Induction, All, Utc(13), Utc(14))).Claimed);
        Assert.Equal(new[] { "oidc:alice", "oidc:bob" }, pipeline.Asked.Select(x => x.Principal));
        Assert.All(await events.ListAsync(Acme), e => Assert.Equal(Actor, e.CreatedBy));
        Assert.Equal(new[] { "oidc:alice", "oidc:bob" }, (await events.OccupancyEvidenceAsync(Acme)).Select(e => e.Audit.ActorId));
    }

    [Fact]
    public async Task T1334_Party_alone_does_not_grant_records_write()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create(principalAllowed: principal => principal == "7a6f3c2e-0000-4000-8000-000000000007");
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new AuthenticatedRequester());
        var result = await claims.Claim(Acme, Write("denied-party"), Induction, All, Utc(10), Utc(11));
        Assert.Equal("booking.claim.allocation_refused", result.Refusal);
        Assert.Equal("oidc:alice", Assert.Single(pipeline.Asked).Principal);
        Assert.Empty(await events.ListAsync(Acme));
        Assert.Empty(await RowsAsync(pipeline.Reopen(), Acme));
    }

    public class ReadCounter : System.Reflection.DispatchProxy
    {
        public int Reads { get; private set; }
        protected override object? Invoke(System.Reflection.MethodInfo? method, object?[]? args) { Reads++; throw new InvalidOperationException("Unexpected availability read"); }
    }

    private sealed class AuthenticatedRequester(string principal = "oidc:alice") : IPartyContext, IAuthenticatedActorContext
    {
        public int PartyReads { get; private set; }
        public string UserId => principal;
        public IReadOnlyList<string> Roles => [];
        public Harborline.Foundation.MultiTenancy.TenantMetadata Tenant => new() { Id = Acme, Name = "acme" };
        public ValueTask<Guid> GetCurrentPartyIdAsync(CancellationToken cancellationToken = default) { PartyReads++; return ValueTask.FromResult(Actor); }
    }

    // The question Records puts to the host gate (RecordCreationAuthorization): the create act on the sealed Allocation type,
    // in the claim's tenant, for the authenticated principal, distinct from the requester Party id.
    [Fact]
    [Trait("Holds", "ADR-0052")]
    [Trait("Holds", "records-eng-28")]
    public async Task The_records_gate_is_asked_about_the_claimant_in_the_claim_tenant_for_the_allocation_type()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var claims = pipeline.Claims(await RuntimeAsync(events, Globex), events, new FixedRequester(Actor), tenant: Globex);

        var outcome = await claims.Claim(Globex, Write("claim-asked", Globex), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        var asked = Assert.Single(pipeline.Asked);
        Assert.Equal(("records:write", ActorId, "globex"), (asked.Operation, asked.Principal, asked.Tenant));
        Assert.Equal(("globex", "record", "platform.allocation"), (asked.Record.Tenant, asked.Record.Kind, asked.Record.RecordTypeId));
        Assert.Equal(outcome.Allocation!.RecordId, asked.Record.Id);
    }

    // Lock order (BookingAllocationWrite remarks): the occupancy commit takes the event store's gate, then the Records commit
    // takes the journal's lock. A reference field would make Records read references through the journal, holding its lock,
    // before the participant stages and waits on the gate: the inverse order. The bound Allocation type must carry none.
    [Fact]
    public async Task The_bound_allocation_type_has_no_reference_fields_so_the_gate_is_always_taken_before_the_journal_lock()
    {
        var pipeline = AllocationPipeline.Create();

        var bound = await pipeline.Types.GetPublishedHeadAsync("acme", BookingAllocationRecord.RecordTypeId);

        Assert.NotNull(bound);
        Assert.Equal(7, bound.Fields.Count);
        Assert.All(bound.Fields, field =>
        {
            Assert.Null(field.Reference);
            Assert.All(field.StructuredList?.Parts ?? [], part => Assert.Null(part.Reference));
        });
    }

    [Fact]
    [Trait("Holds", "ADR-0052")]
    public async Task An_access_refusal_publishes_nothing()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create(allow: false);
        var claims = pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor));

        var outcome = await claims.Claim(Acme, Write("claim-denied"), Induction, All, Utc(10), Utc(11));

        Assert.Equal(BookableClaimCodes.AllocationRefused, outcome.Refusal);
        Assert.Equal("authorize", outcome.AllocationRefusal!.Stage);
        await AssertNothingPublishedAsync(pipeline, events, "claim-denied", expectedEvents: []);
    }

    [Fact]
    public async Task A_denied_claim_does_not_read_a_full_window()
    {
        var events = new InMemoryCalendarEventStore();
        await events.SaveAsync(Occupying(RoomRef, Utc(10), Utc(11)));
        var runtime = new CountingAvailability(await RuntimeAsync(events));
        var pipeline = AllocationPipeline.Create(allow: false);
        var outcome = await pipeline.Claims(runtime, events, new FixedRequester(Actor))
            .Claim(Acme, Write("denied-full"), Induction, All, Utc(10), Utc(11));
        Assert.Equal(BookableClaimCodes.AllocationRefused, outcome.Refusal);
        Assert.Equal("authorize", outcome.AllocationRefusal!.Stage);
        Assert.Equal(0, runtime.Reads);
    }

    [Theory]
    [Trait("Holds", "records-eng-28")]
    [InlineData("", "acme", "records.write.operation_id_invalid")]
    [InlineData("claim-unknown-type", "initech", "entity.validation.schema_unknown")]
    public async Task A_records_validation_refusal_publishes_no_occupancy(string operationId, string tenant, string code)
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var tenantId = new TenantId(tenant);
        var claims = pipeline.Claims(await RuntimeAsync(events, tenantId), events, new FixedRequester(Actor), tenant: tenantId);

        var outcome = await claims.Claim(tenantId, Write(operationId, tenantId), Induction, All, Utc(10), Utc(11));

        Assert.Equal(BookableClaimCodes.AllocationRefused, outcome.Refusal);
        Assert.Equal(code, outcome.AllocationRefusal!.Code);
        Assert.Empty(await pipeline.Reopen().ReadCommittedAsync(tenant, 0));
        Assert.Empty(await events.ListAsync(tenantId));
        Assert.Empty(await events.OccupancyEvidenceAsync(tenantId));
    }

    [Fact]
    [Trait("Holds", "booking-eng-24")]
    public async Task Concurrent_claims_for_the_last_seat_commit_exactly_one_allocation()
    {
        var events = new InMemoryCalendarEventStore();
        await events.SaveAsync(Occupying(SeatsRef, Utc(10), Utc(11)));
        var pipeline = AllocationPipeline.Create();
        // Both claims read the one free seat before either commits: the rendezvous opens once both have staged.
        var observed = new ObservedOccupancy(events) { Rendezvous = 2 };
        var runtime = await RuntimeAsync(events);

        var outcomes = await Task.WhenAll(
            Task.Run(() => pipeline.Claims(runtime, events, new FixedRequester(Actor), observed)
                .Claim(Acme, Write("claim-seat-a", bookable: "seat"), SeatOnly, All, Utc(10), Utc(11))),
            Task.Run(() => pipeline.Claims(runtime, events, new FixedRequester(Actor), observed)
                .Claim(Acme, Write("claim-seat-b", bookable: "seat"), SeatOnly, All, Utc(10), Utc(11))));

        Assert.Single(outcomes, o => o.Claimed);
        Assert.Equal(BookableClaimCodes.CapacityExhausted, Assert.Single(outcomes, o => !o.Claimed).Refusal);
        Assert.Single(await RowsAsync(pipeline.Reopen(), Acme));
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
        Assert.Single(await events.OccupancyEvidenceAsync(Acme));
    }

    [Fact]
    [Trait("Holds", "records-run-3")]
    public async Task Overlapping_duplicate_replays_after_the_original_fills_capacity()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = await RuntimeAsync(events);
        var delayed = new DelayedAvailability(runtime);
        var duplicate = pipeline.Claims(delayed, events, new FixedRequester(Actor))
            .Claim(Acme, Write("overlap"), Induction, All, Utc(10), Utc(11));
        await delayed.Arrived.Task.WaitAsync(TimeSpan.FromSeconds(30));
        var first = await pipeline.Claims(runtime, events, new FixedRequester(Actor))
            .Claim(Acme, Write("overlap"), Induction, All, Utc(10), Utc(11));
        Assert.True(first.Claimed);
        delayed.Release.TrySetResult();
        var replay = await duplicate.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.True(replay.Claimed, $"Expected replay, got {replay.Refusal}");
        Assert.True(replay.Replayed);
        Assert.Equal(first.Allocation!.RecordId, replay.Allocation!.RecordId);
        Assert.Empty(replay.Events);
        Assert.Single(await RowsAsync(pipeline.Reopen(), Acme));
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
        Assert.Single(await events.OccupancyEvidenceAsync(Acme));
    }

    [Fact]
    public async Task A_duplicate_that_reaches_commit_does_not_publish_a_second_occupancy()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = await RuntimeAsync(events);
        var delayed = new DelayedEpochStore(events);
        var duplicate = pipeline.Claims(runtime, delayed, new FixedRequester(Actor), events)
            .Claim(Acme, Write("pool-replay", bookable: "seat"), SeatOnly, All, Utc(10), Utc(11));
        await delayed.Arrived.Task.WaitAsync(TimeSpan.FromSeconds(30));
        var first = await pipeline.Claims(runtime, events, new FixedRequester(Actor))
            .Claim(Acme, Write("pool-replay", bookable: "seat"), SeatOnly, All, Utc(10), Utc(11));
        Assert.True(first.Claimed);
        delayed.Release.TrySetResult();
        var replay = await duplicate.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.True(replay.Claimed);
        Assert.True(replay.Replayed);
        Assert.Equal(first.Allocation!.RecordId, replay.Allocation!.RecordId);
        Assert.Single(await events.ListAsync(Acme));
        Assert.Single(await events.OccupancyEvidenceAsync(Acme));
    }

    [Fact]
    public async Task A_different_intent_cannot_replay_after_capacity_is_filled()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = await RuntimeAsync(events);
        var delayed = new DelayedAvailability(runtime);
        var losing = pipeline.Claims(delayed, events, new FixedRequester(Actor))
            .Claim(Acme, Write("intent-scope") with { SubjectId = "different-subject" }, Induction, All, Utc(10), Utc(11));
        await delayed.Arrived.Task.WaitAsync(TimeSpan.FromSeconds(30));
        var winner = await pipeline.Claims(runtime, events, new FixedRequester(Actor))
            .Claim(Acme, Write("intent-scope"), Induction, All, Utc(10), Utc(11));
        Assert.True(winner.Claimed);
        delayed.Release.TrySetResult();
        var refusal = await losing.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.False(refusal.Claimed);
        Assert.Null(refusal.Allocation);
        Assert.Equal("records.write.replay_conflict", refusal.AllocationRefusal!.Code);
    }

    [Fact]
    public async Task A_different_actor_cannot_replay_a_committed_operation_after_capacity_is_filled()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var runtime = await RuntimeAsync(events);
        var delayed = new DelayedAvailability(runtime);
        var losing = pipeline.Claims(delayed, events, new FixedRequester(Actor))
            .Claim(Acme, Write("actor-scope"), Induction, All, Utc(10), Utc(11));
        await delayed.Arrived.Task.WaitAsync(TimeSpan.FromSeconds(30));
        var winner = await pipeline.Claims(runtime, events, new FixedRequester(Guid.NewGuid()), principal: "oidc:other")
            .Claim(Acme, Write("actor-scope"), Induction, All, Utc(10), Utc(11));
        Assert.True(winner.Claimed);
        delayed.Release.TrySetResult();
        var refusal = await losing.WaitAsync(TimeSpan.FromSeconds(30));
        Assert.False(refusal.Claimed);
        Assert.Null(refusal.Allocation);
        Assert.Equal("booking.claim.capacity_exhausted", refusal.Refusal);
    }

    [Fact]
    [Trait("Holds", "records-eng-28")]
    public async Task A_replayed_claim_adds_no_allocation_and_no_occupancy()
    {
        var (pipeline, events, claims) = await SutAsync();

        var first = await claims.Claim(Acme, Write("claim-replay"), Induction, All, Utc(10), Utc(11));
        var replay = await claims.Claim(Acme, Write("claim-replay"), Induction, All, Utc(10), Utc(11));

        Assert.True(first.Claimed);
        Assert.True(replay.Claimed);
        Assert.True(replay.Replayed);
        Assert.Empty(replay.Events);
        Assert.Equal(first.Allocation!.RecordId, replay.Allocation!.RecordId);
        Assert.Single(await RowsAsync(pipeline.Reopen(), Acme));
        Assert.Equal(2, (await events.ListAsync(Acme)).Count);
        Assert.Single(await events.OccupancyEvidenceAsync(Acme));
        Assert.Equal(1, await events.GetCapacityEpochAsync(Acme, RoomRef));
    }

    [Fact]
    [Trait("Holds", "ADR-0052")]
    public async Task A_claim_in_one_tenant_is_invisible_to_another()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        var claims = pipeline.Claims(await RuntimeAsync(events, Globex), events, new FixedRequester(Actor), tenant: Globex);

        var outcome = await claims.Claim(Globex, Write("claim-globex", Globex), Induction, All, Utc(10), Utc(11));

        Assert.True(outcome.Claimed);
        var reopened = pipeline.Reopen();
        Assert.Single(await RowsAsync(reopened, Globex));
        Assert.Empty(await reopened.ReadCommittedAsync("acme", 0));
        Assert.Null(await reopened.FindAsync("acme", outcome.Allocation!.RecordId));
        Assert.Empty(await events.ListAsync(Acme));
        Assert.Empty(await events.OccupancyEvidenceAsync(Acme));
    }

    [Theory]
    [Trait("Holds", "booking-ck-16")]
    [InlineData("""{"bookable_id":"b","bookable_version_id":"b@1","subject_id":"s","window":"2026-03-04T10:00:00.0000000+00:00","state":"confirmed","held_resources":[]}""")]
    [InlineData("""{"bookable_id":"b","bookable_version_id":"b@1","subject_id":"s","window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:00:00.0000000+00:00","state":"confirmed"}""")]
    [InlineData("""{"bookable_id":"b","bookable_version_id":"b@1","subject_id":"s","window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:00:00.0000000+00:00","state":"confirmed","held_resources":[null]}""")]
    [InlineData("""{"bookable_version_id":"b@1","subject_id":"s","window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:00:00.0000000+00:00","state":"confirmed","held_resources":[]}""")]
    [InlineData("""{"bookable_id":"b","bookable_version_id":{},"subject_id":"s","window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:00:00.0000000+00:00","state":"confirmed","held_resources":[]}""")]
    [InlineData("""{"bookable_id":"b","bookable_version_id":"b@1","subject_id":"s","window":"2026-03-04T11:00:00.0000000+00:00/2026-03-04T10:00:00.0000000+00:00","state":"confirmed","held_resources":[]}""")]
    public void A_malformed_allocation_body_is_refused_as_a_format_error(string body)
        => Assert.Throws<FormatException>(() => BookingAllocationRecord.FromBody(JsonNode.Parse(body)!.AsObject()));

    [Fact]
    [Trait("Holds", "booking-ck-16")]
    public void An_allocation_body_reads_back_its_swap_source_and_refuses_a_null_allocation_body_or_resource()
    {
        var swapped = new BookingAllocation("induction", "induction@1.0.0", "learner.7", TimeInterval.Of(Utc(10), Utc(11)),
            BookingAllocationRecord.Confirmed, ["asset:asset-room"], "allocation-0");
        Assert.Equal("allocation-0", BookingAllocationRecord.FromBody(BookingAllocationRecord.ToBody(swapped)).SwappedFromId);
        Assert.Equal("allocation", Assert.Throws<ArgumentNullException>(() => BookingAllocationRecord.ToBody(null!)).ParamName);
        Assert.Equal("body", Assert.Throws<ArgumentNullException>(() => BookingAllocationRecord.FromBody(null!)).ParamName);
        Assert.Equal("resource", Assert.Throws<ArgumentNullException>(() => BookingAllocationRecord.HeldResource(null!)).ParamName);
    }

    [Fact]
    public void The_service_and_the_write_refuse_missing_collaborators()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        Assert.Equal("records", Assert.Throws<ArgumentNullException>(() => new BookingAllocationWrite(null!, events)).ParamName);
        Assert.Equal("occupancy", Assert.Throws<ArgumentNullException>(() => new BookingAllocationWrite(pipeline.Records, null!)).ParamName);
    }

    private static async Task<(AllocationPipeline Pipeline, InMemoryCalendarEventStore Events, BookableClaimService Claims)> SutAsync()
    {
        var events = new InMemoryCalendarEventStore();
        var pipeline = AllocationPipeline.Create();
        return (pipeline, events, pipeline.Claims(await RuntimeAsync(events), events, new FixedRequester(Actor)));
    }

    private static async Task<IReadOnlyList<RecordWriteRow>> RowsAsync(FileJournalRecordWriteStore reopened, TenantId tenant)
    {
        var rows = new List<RecordWriteRow>();
        foreach (var committed in await reopened.ReadCommittedAsync(tenant.Value, 0))
            rows.Add((await reopened.FindAsync(tenant.Value, committed.RecordId))!);
        return rows;
    }

    private static async Task AssertNothingPublishedAsync(
        AllocationPipeline pipeline, InMemoryCalendarEventStore events, string operationId, Guid[] expectedEvents)
    {
        var reopened = pipeline.Reopen();
        Assert.NotEmpty(pipeline.Asked);
        Assert.All(pipeline.Asked, request => Assert.Equal("oidc:claimant", request.Principal));
        Assert.Empty(await reopened.ReadCommittedAsync("acme", 0));
        Assert.Null(await reopened.FindAsync(new RecordWriteOperationKey("acme", ActorId, operationId) { Origin = BookingAllocationWrite.OperationOrigin }));
        Assert.Equal(expectedEvents.Order(), (await events.ListAsync(Acme)).Select(e => e.Id.Value).Order());
        Assert.Empty(await events.OccupancyEvidenceAsync(Acme));
    }

    private static async Task<IAvailabilityRuntime> RuntimeAsync(ICalendarEventStore events, TenantId? tenant = null)
    {
        var rrule = new InMemoryRruleExpansionService();
        var availability = new InMemoryResourceAvailabilityStore();
        foreach (var resource in All)
            await availability.SaveAsync(ResourceAvailability.Create(tenant ?? Acme, resource.Resource, "UTC")
                .AddWindow(AvailabilityWindow.Create(Day, new TimeOnly(8, 0), new TimeOnly(18, 0))));
        return new FreeBusyService(
            availability, new AvailabilityExpansionService(rrule), events, new CalendarEventExpansionService(rrule));
    }

    private static CalendarEvent Occupying(ParticipantRef resource, DateTimeOffset startUtc, DateTimeOffset endUtc)
    {
        var ev = CalendarEvent.Create(
            tenantId: Acme, title: "competitor", start: Day, end: Day, createdBy: Guid.Parse("00000000-0000-4000-8000-0000000000c0"),
            timezone: "UTC", startTime: TimeOnly.FromDateTime(startUtc.UtcDateTime), endTime: TimeOnly.FromDateTime(endUtc.UtcDateTime),
            occupancy: Occupancy.Bookable, padding: EventPadding.None);
        ev.SetResource(resource, Guid.Parse("00000000-0000-4000-8000-0000000000c0"), ParticipationStatus.Confirmed);
        return ev;
    }
}

internal sealed class CountingAvailability(IAvailabilityRuntime inner) : IAvailabilityRuntime
{
    public int Reads { get; private set; }
    public Task<AvailabilityAnswer> Read(TenantId tenantId, AvailabilityRequest request, CancellationToken ct = default)
    {
        Reads++;
        return inner.Read(tenantId, request, ct);
    }
}

internal sealed class DelayedEpochStore(ICalendarEventStore inner) : ICalendarEventStore
{
    public TaskCompletionSource Arrived { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public async Task<long> GetCapacityEpochAsync(TenantId tenant, ParticipantRef resource, CancellationToken ct = default)
    {
        Arrived.TrySetResult();
        await Release.Task.WaitAsync(TimeSpan.FromSeconds(30), ct);
        return await inner.GetCapacityEpochAsync(tenant, resource, ct);
    }
    public Task SaveAsync(CalendarEvent e, CancellationToken ct = default) => inner.SaveAsync(e, ct);
    public Task<CalendarEvent?> GetAsync(TenantId tenant, CalendarEventId id, CancellationToken ct = default) => inner.GetAsync(tenant, id, ct);
    public Task<IReadOnlyList<CalendarEvent>> ListAsync(TenantId tenant, CancellationToken ct = default) => inner.ListAsync(tenant, ct);
    public Task<bool> RemoveAsync(TenantId tenant, CalendarEventId id, CancellationToken ct = default) => inner.RemoveAsync(tenant, id, ct);
    public Task<bool> SaveIfCapacityUnchangedAsync(CalendarEvent e, ParticipantRef resource, long epoch, CancellationToken ct = default)
        => inner.SaveIfCapacityUnchangedAsync(e, resource, epoch, ct);
    public Task<bool> SaveAllIfCapacityUnchangedAsync(TenantId tenant, IReadOnlyList<CalendarEvent> events, IReadOnlyDictionary<ParticipantRef, long> epochs, CancellationToken ct = default)
        => inner.SaveAllIfCapacityUnchangedAsync(tenant, events, epochs, ct);
}

internal sealed class DelayedAvailability(IAvailabilityRuntime inner) : IAvailabilityRuntime
{
    public TaskCompletionSource Arrived { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public async Task<AvailabilityAnswer> Read(TenantId tenantId, AvailabilityRequest request, CancellationToken ct = default)
    {
        Arrived.TrySetResult();
        await Release.Task.WaitAsync(TimeSpan.FromSeconds(30), ct);
        return await inner.Read(tenantId, request, ct);
    }
}

/// <summary>A fault a test occupancy throws, so a test can tell its own failure from any other.</summary>
internal sealed class OccupancyFault : Exception;

/// <summary>
/// Wraps the real occupancy commit and lets a test look or interfere at the one moment that matters: after both the
/// record and the occupancy have staged, and before the single commit.
/// </summary>
internal sealed class ObservedOccupancy(ICalendarOccupancyCommit inner) : ICalendarOccupancyCommit
{
    private int _begins;
    private int _arrived;
    private readonly TaskCompletionSource _open = new(TaskCreationOptions.RunContinuationsAsynchronously);

    /// <summary>Runs before each attempt's commit; the argument is the 1-based attempt number.</summary>
    public Func<int, Task>? BeforeCommit { get; init; }
    /// <summary>Runs after the record's commit returned and before the occupancy publishes: between the two publication points.</summary>
    public Func<Task>? AfterRecordsCommit { get; init; }
    /// <summary>
    /// "stage" fails the occupancy's staging; "records-commit" makes the real journal commit inside the occupancy's fail, by
    /// standing a directory where <see cref="Journal"/>'s file would be for the length of that commit.
    /// </summary>
    public string? FailAt { get; init; }
    /// <summary>The Records journal path, for <see cref="FailAt"/> "records-commit". It must not exist yet.</summary>
    public string? Journal { get; init; }
    /// <summary>When positive, the first stagings wait until this many have arrived.</summary>
    public int Rendezvous { get; init; }
    public int Begins => Volatile.Read(ref _begins);
    /// <summary>Commits the inner occupancy refused because a capacity epoch moved.</summary>
    public int EpochMoves => Volatile.Read(ref _epochMoves);
    private int _epochMoves;

    public ICalendarOccupancyTransaction Begin(
        TenantId tenantId, IReadOnlyList<CalendarEvent> events, IReadOnlyDictionary<ParticipantRef, long> expectedEpochs)
        => new Transaction(this, inner.Begin(tenantId, events, expectedEpochs), Interlocked.Increment(ref _begins));

    private sealed class Transaction(ObservedOccupancy owner, ICalendarOccupancyTransaction inner, int attempt) : ICalendarOccupancyTransaction
    {
        public async ValueTask StageOperationAsync(Harborline.Kernel.Core.KernelOperationIdentity operation, CancellationToken cancellationToken = default)
        {
            if (owner.Rendezvous > 0)
            {
                if (Interlocked.Increment(ref owner._arrived) >= owner.Rendezvous) owner._open.TrySetResult();
                await owner._open.Task.WaitAsync(TimeSpan.FromSeconds(30), cancellationToken);
            }
            await inner.StageOperationAsync(operation, cancellationToken);
        }

        public ValueTask StageRecordAsync(IReadOnlyList<CalendarEvent> record, CancellationToken cancellationToken = default)
            => owner.FailAt == "stage" ? throw new OccupancyFault() : inner.StageRecordAsync(record, cancellationToken);

        public ValueTask StageAuditAsync(Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default)
            => inner.StageAuditAsync(audit, cancellationToken);

        public async ValueTask<TResult> CommitAsync<TResult>(
            Func<CancellationToken, ValueTask<OccupancyCommit<TResult>>> commit, CancellationToken cancellationToken = default)
        {
            if (owner.BeforeCommit is { } before) await before(attempt);
            try
            {
                return await inner.CommitAsync<TResult>(owner.FailAt == "records-commit" ? Unwritable : Observed, cancellationToken);
            }
            catch (CapacityEpochMovedException)
            {
                Interlocked.Increment(ref owner._epochMoves);
                throw;
            }

            async ValueTask<OccupancyCommit<TResult>> Observed(CancellationToken ct)
            {
                var result = await commit(ct);
                if (owner.AfterRecordsCommit is { } after) await after();
                return result;
            }

            async ValueTask<OccupancyCommit<TResult>> Unwritable(CancellationToken ct)
            {
                var journal = owner.Journal ?? throw new InvalidOperationException("A records-commit failure needs the journal path.");
                if (File.Exists(journal)) throw new InvalidOperationException("The journal already exists; this fault would destroy it.");
                Directory.CreateDirectory(journal);
                try { return await commit(ct); }
                finally { Directory.Delete(journal); }
            }
        }
    }
}

/// <summary>
/// The ordinary Records pipeline a host composes, built over real parts: the definition catalogue, the schema compiler
/// and registry, the published sealed Allocation type, enforcing access and a file journal a test can reopen. Only the
/// access decision and the (empty) value-domain answers are fixtures.
/// </summary>
internal sealed class FixtureActor(TenantId tenant, string principal = "oidc:claimant") : IAuthenticatedActorContext
{
    public string UserId => principal;
    public IReadOnlyList<string> Roles => [];
    public Harborline.Foundation.MultiTenancy.TenantMetadata Tenant => new() { Id = tenant, Name = tenant.Value };
}

internal sealed class AllocationPipeline
{
    /// <summary>The role the sealed Allocation type's creation gate names in these tests.</summary>
    public const string ClaimantRole = "booking-claimant";
    private static readonly string[] Tenants = ["acme", "globex", "tenant.a"];
    private static readonly DefinitionContractWindow Window = new(1, 0, 1);
    private static readonly DefinitionContractVersion Contract = new(1, 0);
    private static readonly string Directory = CreateDirectory();

    private AllocationPipeline(string journal, RecordWriteOperation records, RecordTypeDefinitionStore types,
        System.Collections.Concurrent.ConcurrentQueue<AccessRequest> asked)
    {
        Journal = journal;
        Records = records;
        Types = types;
        Asked = asked;
    }

    public string Journal { get; }
    public RecordWriteOperation Records { get; }
    /// <summary>The Record Type catalogue the pipeline binds through.</summary>
    public RecordTypeDefinitionStore Types { get; }
    /// <summary>Every request the access gate was asked to decide, in order.</summary>
    public System.Collections.Concurrent.ConcurrentQueue<AccessRequest> Asked { get; }

    /// <summary>A fresh reader over the same journal: what a restarted host would read.</summary>
    public FileJournalRecordWriteStore Reopen() => new(Journal);

    /// <summary>A claim service over a fresh pipeline, for tests about the claim itself rather than its record.</summary>
    public static BookableClaimService Service(IAvailabilityRuntime runtime, ICalendarEventStore events, IPartyContext requester)
        => Create().Claims(runtime, events, requester);

    public BookableClaimService Claims(
        IAvailabilityRuntime runtime, ICalendarEventStore events, IPartyContext requester, ICalendarOccupancyCommit? occupancy = null, TenantId? tenant = null, string? principal = null)
        => new(runtime, events, requester,
            new BookingAllocationWrite(Records, occupancy ?? events as ICalendarOccupancyCommit ?? NoOccupancy.Instance),
            requester as IAuthenticatedActorContext ?? new FixtureActor(tenant ?? new TenantId("acme"), principal ?? "oidc:claimant"));

    public static AllocationPipeline Create(bool allow = true, Func<string, bool>? principalAllowed = null)
    {
        var kinds = new FieldKindRuntime(new FieldKindRegistry([
            new("text", "1.0.0", new FieldGovernanceDefinition(true, false, true, "internal"), FieldScalarValueShape.Text),
        ]));
        var validator = new RecordsIntentValidator(new NoTraits());
        var compiler = new RecordTypeSchemaCompiler(validator, kinds, new SharedValueDomainAdmission());
        var registry = new InMemorySchemaRegistry(null, fieldKindRuntime: kinds);
        var catalogue = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>
        {
            [DefinitionKind.Records] = RecordTypeDefinitionStore.Admission(Window, validator),
            [DefinitionKind.Classes] = ClassDefinitionStore.Admission(Window),
        });
        var classes = new ClassDefinitionStore(catalogue);
        var roles = RoleVocabulary.FromApi([
            new(Guid.Parse("6b1d0a7e-1c2f-4e3a-9b5c-000000000606"), RoleReference.Domain(ClaimantRole), "Booking claimant",
                new(RoleOwnerKind.Package, "harborline.platform"), false),
        ]);
        var types = new RecordTypeDefinitionStore(catalogue, compiler, new RecordFieldDefaults(kinds), registry, Window, roles: roles);
        foreach (var tenant in Tenants)
        {
            classes.CreateDraftAsync(new(tenant, "eam", "Equipment", "1.0.0", Contract, "eam-core"), $"class-{tenant}").AsTask().GetAwaiter().GetResult();
            classes.PublishAsync(tenant, "eam.equipment", "1.0.0", 1, $"class-publish-{tenant}").AsTask().GetAwaiter().GetResult();
            types.CreateDraftAsync(PlatformPackageSeed.AllocationRecordType(tenant, "1.0.0", "eam.equipment", ClaimantRole), $"type-{tenant}")
                .AsTask().GetAwaiter().GetResult();
            types.PublishAsync(tenant, PlatformPackageSeed.AllocationRecordTypeId, "1.0.0", 1, $"type-publish-{tenant}").AsTask().GetAwaiter().GetResult();
        }
        var journal = Path.Combine(Directory, $"allocation-{Guid.NewGuid():N}.journal");
        var store = new FileJournalRecordWriteStore(journal);
        var clock = new FixedClock(new(2026, 3, 4, 9, 0, 0, TimeSpan.Zero));
        var asked = new System.Collections.Concurrent.ConcurrentQueue<AccessRequest>();
        var records = new RecordWriteOperation(new AccessProvider(new Gate(allow, asked, principalAllowed)), types, registry, store, store, clock, kinds,
            new ValueDomainRuntime(new NoDomains(), new NoDomainReads(), clock));
        return new(journal, records, types, asked);
    }

    private static string CreateDirectory()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"calendar-allocation-{Environment.ProcessId}");
        System.IO.Directory.CreateDirectory(directory);
        AppDomain.CurrentDomain.ProcessExit += (_, _) =>
        {
            try { System.IO.Directory.Delete(directory, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        };
        return directory;
    }

    /// <summary>An occupancy for event stores that cannot commit one; a claim that reaches it is a test bug.</summary>
    private sealed class NoOccupancy : ICalendarOccupancyCommit
    {
        public static readonly NoOccupancy Instance = new();
        public ICalendarOccupancyTransaction Begin(
            TenantId tenantId, IReadOnlyList<CalendarEvent> events, IReadOnlyDictionary<ParticipantRef, long> expectedEpochs)
            => throw new InvalidOperationException("This test's event store has no occupancy commit; the claim was not expected to reach one.");
    }

    private sealed class NoTraits : IRecordTraitSource
    {
        public TraitDefinition? Resolve(string traitId, string version) => null;
    }

    private sealed class NoDomains : IFieldDomainSource
    {
        public ValueTask<IFieldDomainSnapshot> OpenSnapshotAsync(TenantId tenant, CancellationToken cancellationToken = default)
            => ValueTask.FromResult<IFieldDomainSnapshot>(new Empty(tenant));

        private sealed class Empty(TenantId tenant) : IFieldDomainSnapshot
        {
            public TenantId Tenant => tenant;
            public bool IsComplete => true;
            public string Revision => "domains@0";
            public IReadOnlyList<FieldDomainMember>? GetTaxonomyScheme(TaxonomySchemeReference scheme) => null;
            public IReadOnlyList<FieldDomainMember>? GetRecords(string recordTypeId) => null;
        }
    }

    private sealed class NoDomainReads : IFieldDomainReadAuthority
    {
        public ValueTask<bool> CanReadAsync(FieldDomainScope scope, ValueDomainDefinition domain, FieldDomainMember member,
            CancellationToken cancellationToken = default) => ValueTask.FromResult(false);
    }

    private sealed class Gate(bool allow, System.Collections.Concurrent.ConcurrentQueue<AccessRequest> asked, Func<string, bool>? principalAllowed) : IAuthorizationDecider
    {
        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
        {
            asked.Enqueue(request);
            var permitted = allow && (principalAllowed?.Invoke(request.Principal) ?? true);
            return ValueTask.FromResult(new AuthorizationDecisionEvidence(request, permitted, "None",
                permitted ? "grant:booking-claimant" : "deny:booking-claimant", [], []));
        }
    }

    private sealed class FixedClock(DateTimeOffset at) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => at;
    }
}

/// <summary>
/// The claim tests that are about capacity, not the record, keep their five-argument call: each claim gets a fresh
/// operation id and a fixture pin, so no two claims replay one another.
/// </summary>
internal static class BookableClaimServiceTestExtensions
{
    public static Task<BookableClaimOutcome> Claim(this BookableClaimService claims, TenantId tenantId,
        BookingBookableDefinition bookable, IReadOnlyList<BookableClaimResource> resources, DateTimeOffset startUtc, DateTimeOffset endUtc,
        CancellationToken ct = default)
        => claims.Claim(tenantId,
            new BookingClaimWrite($"claim-{Guid.NewGuid():N}",
                new DefinitionBinding(new DefinitionKey(tenantId.Value, DefinitionKind.Bookables, "fixture"), "fixture@1.0.0"), "subject.1"),
            bookable, resources, startUtc, endUtc, ct);
}
