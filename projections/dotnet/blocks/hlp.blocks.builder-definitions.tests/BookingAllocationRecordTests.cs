using System.Text.Json.Nodes;
using Harborline.Foundation.Authorization;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-606 allocation-write: the sealed Allocation Record Type and the joined-participant seam on the ordinary Records write.
/// Oracles, all literal here: DES-0025 <c>booking-ck-16</c> (the seven members, in order: bookable_id,
/// bookable_version_id, subject_id, window, state, held_resources[], swapped_from_id); ADR-0196 decision 1 (the required
/// seventh member); ADR-0195 decisions 1–3 (a joined participant commits with the record or nothing does); ADR-0052 and
/// DES-0015 records-eng-28 (the ordinary create and replay are unchanged).
/// </summary>
public sealed class BookingAllocationRecordTests : IDisposable
{
    private static readonly DateTimeOffset At = new(2026, 3, 4, 9, 0, 0, TimeSpan.Zero);
    private readonly string _journal = Path.Combine(Path.GetTempPath(), $"allocation-record-{Guid.NewGuid():N}.journal");

    public void Dispose()
    {
        foreach (var file in Directory.EnumerateFiles(Path.GetDirectoryName(_journal)!, Path.GetFileName(_journal) + "*"))
            File.Delete(file);
    }

    [Fact]
    [Trait("Holds", "booking-ck-16")]
    public void The_sealed_allocation_type_declares_the_seven_DES_members_in_order()
    {
        var type = PlatformPackageSeed.AllocationRecordType(Tenant, "1.0.0", "eam.equipment", "asset-author");

        Assert.Equal("platform.allocation", PlatformPackageSeed.AllocationRecordTypeId);
        Assert.Equal(["bookable_id", "bookable_version_id", "subject_id", "window", "state", "held_resources", "swapped_from_id"],
            type.Fields.Select(field => field.FieldKey));
        Assert.Equal(["bookable_id", "bookable_version_id", "subject_id", "window", "state", "held_resources", "swapped_from_id"],
            PlatformPackageSeed.AllocationFieldKeys);
        // Six required members; swapped_from_id is the only optional one, and held_resources the only list.
        Assert.Equal([true, true, true, true, true, true, false], type.Fields.Select(field => field.Binding!.Constraints.Required));
        Assert.Equal([1, 1, 1, 1, 1, null, 1], type.Fields.Select(field => field.Binding!.Constraints.MaximumCount));
        Assert.Equal(("platform", "Allocation", RecordClass.Transactional, RecordCreationGate.Role, "asset-author"),
            (type.Section, type.Name, type.RecordClass, type.CreationGate, type.CreationRoleId));
    }

    [Fact]
    [Trait("Holds", "records-eng-28")]
    public async Task An_allocation_creates_and_replays_through_the_ordinary_pipeline()
    {
        var (operation, store) = await PipelineAsync();

        var first = await operation.CreateAsync(new(Tenant, "learner-7"), Request("claim-1"));
        var replay = await operation.CreateAsync(new(Tenant, "learner-7"), Request("claim-1"));

        Assert.True(first.Committed);
        Assert.Equal(("platform.allocation", "1.0.0"), (first.Receipt!.RecordTypeId, first.Receipt.Version));
        Assert.True(replay.Replayed);
        Assert.Equal(first.Receipt.RecordId, replay.Receipt!.RecordId);
        var reopened = new FileJournalRecordWriteStore(_journal);
        Assert.Single(await reopened.ReadCommittedAsync(Tenant, 0));
        var row = await reopened.FindAsync(Tenant, first.Receipt.RecordId);
        var body = JsonNode.Parse(row!.Body.Span)!.AsObject();
        Assert.Equal("bookable.induction@1", body["bookable_version_id"]!.GetValue<string>());
        Assert.Equal(["asset:room-1", "asset:seat-1"], body["held_resources"]!.AsArray().Select(item => item!.GetValue<string>()));
    }

    [Fact]
    [Trait("Holds", "ADR-0195")]
    public async Task A_joined_participant_stages_inside_the_execution_and_wraps_the_one_commit()
    {
        var (operation, store) = await PipelineAsync();
        var participant = new Participant();

        var outcome = await operation.CreateJoinedAsync(new(Tenant, "learner-7"), Request("claim-joined"), participant, "booking-allocation");

        Assert.True(outcome.Committed);
        Assert.Equal(["stage:platform.allocation", "commit:Created"], participant.Calls);
        Assert.Equal(outcome.Receipt!.RecordId, participant.StagedRecordId);
        Assert.Single(await new FileJournalRecordWriteStore(_journal).ReadCommittedAsync(Tenant, 0));

        // A replay settles from the stored operation: the participant is never staged or asked to commit again.
        var replay = await operation.CreateJoinedAsync(new(Tenant, "learner-7"), Request("claim-joined"), participant, "booking-allocation");
        Assert.True(replay.Replayed);
        Assert.Equal(2, participant.Calls.Count);
    }

    [Theory]
    [Trait("Holds", "ADR-0195")]
    [InlineData("stage")]
    [InlineData("before-commit")]
    public async Task A_participant_failure_publishes_no_record_operation_or_audit(string failAt)
    {
        var (operation, _) = await PipelineAsync();
        var participant = new Participant { FailAt = failAt };

        await Assert.ThrowsAsync<ParticipantFault>(() =>
            operation.CreateJoinedAsync(new(Tenant, "learner-7"), Request("claim-fails"), participant, "booking-allocation").AsTask());

        var reopened = new FileJournalRecordWriteStore(_journal);
        Assert.Empty(await reopened.ReadCommittedAsync(Tenant, 0));
        Assert.Null(await reopened.FindAsync(new RecordWriteOperationKey(Tenant, "learner-7", "claim-fails") { Origin = "booking-allocation" }));
        // Nothing was accepted, so the same operation id is still a first-seen write.
        var retry = await operation.CreateAsync(new(Tenant, "learner-7"), Request("claim-fails"));
        Assert.True(retry.Committed);
        Assert.False(retry.Replayed);
    }

    [Fact]
    public async Task A_joined_create_refuses_a_null_participant()
    {
        var (operation, _) = await PipelineAsync();
        await Assert.ThrowsAsync<ArgumentNullException>(() =>
            operation.CreateJoinedAsync(new(Tenant, "learner-7"), Request("claim-null"), null!, "booking-allocation").AsTask());
    }

    [Theory]
    [InlineData("")]
    [InlineData("accepted-command")]
    [InlineData("reaction:workflow")]
    public async Task A_joined_create_rejects_blank_and_reserved_origins(string origin)
    {
        var (operation, _) = await PipelineAsync();
        var error = Assert.Throws<ArgumentException>(() =>
            operation.CreateJoinedAsync(new(Tenant, "learner-7"), Request("claim-origin"), new Participant(), origin));
        Assert.Equal("operationOrigin", error.ParamName);
    }

    private static RecordCreateRequest Request(string operationId) => new("platform.allocation", operationId, JsonNode.Parse("""
        {"bookable_id":"bookable.induction","bookable_version_id":"bookable.induction@1","subject_id":"learner.7",
         "window":"2026-03-04T10:00:00.0000000+00:00/2026-03-04T11:30:00.0000000+00:00","state":"confirmed",
         "held_resources":["asset:room-1","asset:seat-1"],"swapped_from_id":null}
        """)!.AsObject());

    private async Task<(RecordWriteOperation Operation, FileJournalRecordWriteStore Store)> PipelineAsync()
    {
        var host = Host();
        await host.Records.CreateDraftAsync(PlatformPackageSeed.AllocationRecordType(Tenant, "1.0.0", "eam.equipment", "asset-author"), "create");
        await host.Records.PublishAsync(Tenant, "platform.allocation", "1.0.0", 1, "publish");
        var store = new FileJournalRecordWriteStore(_journal);
        var clock = new FixedClock(At);
        var operation = new RecordWriteOperation(new AccessProvider(new AllowGate()), host.Records, host.Registry, store, store, clock,
            RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(clock));
        return (operation, store);
    }

    private sealed class ParticipantFault : Exception { }

    private sealed class Participant : IRecordWriteParticipant
    {
        public string? FailAt { get; init; }
        public List<string> Calls { get; } = [];
        public string? StagedRecordId { get; private set; }

        public ValueTask StageAsync(RecordWriteRow row, CancellationToken cancellationToken)
        {
            Calls.Add($"stage:{row.RecordTypeId}");
            StagedRecordId = row.RecordId;
            if (FailAt == "stage") throw new ParticipantFault();
            return ValueTask.CompletedTask;
        }

        public async ValueTask<RecordWriteCommit> CommitAsync(Func<CancellationToken, ValueTask<RecordWriteCommit>> commit,
            CancellationToken cancellationToken)
        {
            if (FailAt == "before-commit") throw new ParticipantFault();
            var committed = await commit(cancellationToken);
            Calls.Add($"commit:{committed.Disposition}");
            return committed;
        }
    }

    private sealed class FixedClock(DateTimeOffset at) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => at;
    }

    private sealed class AllowGate : IAuthorizationDecider
    {
        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
            => ValueTask.FromResult(new AuthorizationDecisionEvidence(request, true, "None", "grant:allocation-writer", [], []));
    }
}
