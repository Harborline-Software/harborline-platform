using System.Text.Json;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms.Engine.Persistence;
using Harborline.Kernel.Core;
using Xunit;
using static Harborline.Foundation.Forms.Engine.Tests.AcceptedCommandFixtures;

namespace Harborline.Foundation.Forms.Engine.Tests;

/// <summary>
/// T-1307: a revocation refusal names the fence decision that caused it, and a failed fence lookup is audited in its own
/// retry. Proved through the public consumer over both built-in stores, before and after a restart.
/// Oracles: ADR-0068 decision 1 (record the decision, do not reconstruct it), ADR-0110 decision 5 (a lookup outage stays
/// pending and retryable) and the open item 2 ruling (commit order decides; timestamps are audit only), CWE-778, and the
/// revision 24 interface text. Payload spellings, codes, counts and states are literals from that text.
/// </summary>
public sealed class FormAcceptedCommandDecisionProvenanceTests
{
    private static readonly TenantId Tenant = new("tenant-engine");

    // Acceptance 1, built-in fence: the decision id the fence issued is returned to the host, retained on the command and
    // named by the refusal audit, so the two join on the id alone. The audit time is skewed so a timestamp join would fail.
    [Theory]
    [InlineData(false, FormAcceptedCommandRevocationReason.Compromise, "records.command.revoked_compromise")]
    [InlineData(true, FormAcceptedCommandRevocationReason.Compromise, "records.command.revoked_compromise")]
    [InlineData(false, FormAcceptedCommandRevocationReason.TenantSuspension, "records.command.revoked_tenant_suspension")]
    [InlineData(true, FormAcceptedCommandRevocationReason.TenantSuspension, "records.command.revoked_tenant_suspension")]
    public async Task BuiltInFenceRefusalNamesTheDecisionItIssued(bool journal, FormAcceptedCommandRevocationReason reason, string code)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        var receipt = await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "decision-op"));
        using var other = JsonDocument.Parse("""{"name":"Grace"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, other, "other-decision-op"));
        var rows = await store.LeasePendingAsync(10);
        Assert.Equal(2, rows.Count);
        foreach (var leased in rows) await store.ReleaseProjectionLeaseAsync(leased.OutboxId);
        var row = Assert.Single(rows, r => r.InstanceId == receipt.InstanceId);
        var otherRow = Assert.Single(rows, r => r.InstanceId != receipt.InstanceId);

        var fence = (IFormAcceptedCommandFenceStore)store;
        var decided = (await fence.RevokeAcceptedCommandAsync(Tenant, row.OutboxId, reason, Worker, Now.AddMinutes(-90),
            "host-fence-refusal"u8.ToArray()))!;
        var otherDecided = (await fence.RevokeAcceptedCommandAsync(Tenant, otherRow.OutboxId, reason, Worker, Now.AddMinutes(-90),
            "host-fence-refusal"u8.ToArray()))!;
        Assert.True(decided.Changed);
        var decisionId = decided.Command.RevocationDecisionId;
        Assert.False(string.IsNullOrWhiteSpace(decisionId));
        // An identifier, not a constant: two decisions at the same audit instant are told apart.
        Assert.NotEqual(decisionId, otherDecided.Command.RevocationDecisionId);
        // A repeated decision is idempotent and names the one retained decision.
        var repeated = (await fence.RevokeAcceptedCommandAsync(Tenant, row.OutboxId, reason, Worker, Now.AddMinutes(30),
            "later-refusal"u8.ToArray()))!;
        Assert.False(repeated.Changed);
        Assert.Equal(decisionId, repeated.Command.RevocationDecisionId);

        var sink = new RecordsSink();
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => store);
        await worker.Engine.RecoverProjectionsAsync(10);
        Assert.Empty(sink.Executions);
        await AssertJoinedAsync(store, stores, row, receipt.InstanceId, decisionId!, code, afterClaim: false);

        stores.Restart();
        store = stores.Open();
        await AssertJoinedAsync(store, stores, row, receipt.InstanceId, decisionId!, code, afterClaim: false);
    }

    // Acceptance 1, host fence lookup: the retained winner's decision id is named by the refusal of a fresh claim and by
    // the quarantine of a resumed one, and survives a restart in the audit.
    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public async Task ConsumerRefusalNamesTheHostFenceDecision(bool journal, bool resumed)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        var receipt = await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "host-decision-op"));
        var commandId = Assert.Single(await store.LeasePendingAsync(1)).OutboxId;
        await store.ReleaseProjectionLeaseAsync(commandId);
        var lookup = new ScriptedLookup();
        var sink = new RecordsSink { FailuresBeforeEffect = resumed ? 1 : 0 };
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
            storeDecorator: _ => new ObservedFenceStore(store, lookup));
        if (resumed)
        {
            // The first run claims, finds no winner, and its delivery fails before any effect.
            await worker.Engine.RecoverProjectionsAsync(10);
            Assert.Empty(sink.Records);
        }
        lookup.Winners = [new(FormAcceptedCommandRevocationReason.Compromise, Now.AddMinutes(-1), "host-decision-7")];

        await worker.Engine.RecoverProjectionsAsync(10);

        Assert.Empty(sink.Records);
        for (var pass = 0; pass < 2; pass++)
        {
            var retained = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, commandId))!;
            Assert.Equal(resumed ? FormAcceptedCommandState.Quarantined : FormAcceptedCommandState.Refused, retained.State);
            var audits = await stores.AuditsAsync(store);
            var decision = Assert.Single(audits, a => Payload(a).GetProperty("op").GetString()
                == (resumed ? "accepted-command-quarantined" : "accepted-command-refused"));
            var payload = Payload(decision);
            Assert.Equal(7, payload.EnumerateObject().Count());
            Assert.Equal("host-decision-7", payload.GetProperty("revocation_decision_id").GetString());
            Assert.Equal("records.command.revoked_compromise", payload.GetProperty("code").GetString());
            Assert.Equal(receipt.InstanceId.ToString(), payload.GetProperty("operation_id").GetString());
            Assert.True(payload.GetProperty("after_claim").GetBoolean());
            Assert.Equal("sys.forms-worker", decision.ActorId);
            stores.Restart();
            store = stores.Open();
        }
    }

    // Acceptance 1: a host fence answer without a decision id is no usable retained decision. It is a failed lookup.
    [Theory]
    [InlineData(false, "")]
    [InlineData(true, " ")]
    public async Task HostFenceWinnerWithoutDecisionIdIsAFailedLookup(bool journal, string decisionId)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "blank-decision-op"));
        var lookup = new ScriptedLookup { Winners = [new(FormAcceptedCommandRevocationReason.Compromise, Now.AddMinutes(-1), decisionId)] };
        var sink = new RecordsSink();
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
            storeDecorator: _ => new ObservedFenceStore(store, lookup));

        Assert.Equal(new FormProjectionRecoveryResult(1, 0, 1), await worker.Engine.RecoverProjectionsAsync(10));

        Assert.Empty(sink.Executions);
        var audits = await stores.AuditsAsync(store);
        Assert.DoesNotContain(audits, a => Payload(a).GetProperty("op").GetString() is "accepted-command-refused" or "accepted-command-quarantined");
        Assert.Single(audits, a => Payload(a).GetProperty("op").GetString() == "accepted-command-fence-lookup-failed");
    }

    // Acceptance 2: a failed lookup stays claimed and pending, writes one fence-lookup audit in the same transition as its
    // retry, survives a restart, and the row is delivered once the lookup succeeds.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedFenceLookupIsAuditedWithItsRetryAndDeliveredAfterRecovery(bool journal)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        var receipt = await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "outage-op"));
        var lookup = new ScriptedLookup { Fail = true };
        var sink = new RecordsSink();
        async Task<FormProjectionRecoveryResult> Recover() =>
            await (await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
                storeDecorator: _ => new ObservedFenceStore(store, lookup))).Engine.RecoverProjectionsAsync(10);

        Assert.Equal(new FormProjectionRecoveryResult(1, 0, 1), await Recover());

        Assert.Empty(sink.Executions);
        Assert.Empty(sink.Records);
        string commandId;
        {
            var pending = Assert.Single(await store.LeasePendingAsync(10));
            commandId = pending.OutboxId;
            Assert.Equal((1, "form.engine.accepted-command.fence-lookup-failed"), (pending.Attempts, pending.LastErrorCode));
            await store.ReleaseProjectionLeaseAsync(pending.OutboxId);
        }
        stores.Restart();
        store = stores.Open();

        var claimed = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, commandId))!;
        Assert.Equal(FormAcceptedCommandState.Claimed, claimed.State);
        Assert.Null(claimed.RefusalCode);
        Assert.Null(claimed.RevocationDecisionId);
        var audits = await stores.AuditsAsync(store);
        Assert.Equal(2, audits.Count);
        var failure = Assert.Single(audits, a => a.AuditId != claimed.AcceptanceAuditId);
        Assert.Equal("sys.forms-worker", failure.ActorId);
        Assert.Equal(Now, failure.RecordedAt);
        Assert.True(failure.AuthoritySnapshot.IsEmpty);
        var payload = Payload(failure);
        Assert.Equal(6, payload.EnumerateObject().Count());
        Assert.Equal("accepted-command-fence-lookup-failed", payload.GetProperty("op").GetString());
        Assert.Equal(commandId, payload.GetProperty("command_id").GetString());
        Assert.Equal(receipt.InstanceId.ToString(), payload.GetProperty("operation_id").GetString());
        Assert.Equal("notes.entry", payload.GetProperty("record_type_id").GetString());
        Assert.Equal("form.engine.accepted-command.fence-lookup-failed", payload.GetProperty("code").GetString());
        Assert.True(payload.GetProperty("after_claim").GetBoolean());
        Assert.NotEqual("form.engine.projection-pending", payload.GetProperty("code").GetString());

        // The lookup recovers: the built-in fence answers for its own retained claim.
        lookup.Fail = false;
        lookup.Fence = (IFormAcceptedCommandFenceStore)store;
        Assert.Equal(new FormProjectionRecoveryResult(1, 1, 0), await Recover());

        Assert.Single(sink.Records);
        Assert.Single(sink.Executions);
        stores.Restart();
        store = stores.Open();
        Assert.Equal(FormAcceptedCommandState.Completed, (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, commandId))!.State);
        Assert.Equal(2, (await stores.AuditsAsync(store)).Count);
        Assert.Empty(await store.LeasePendingAsync(10));
    }

    // Acceptance 2: an ordinary projection retry (the delivery fails before any effect) writes no fence-lookup entry.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OrdinaryProjectionRetryWritesNoFenceLookupAudit(bool journal)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "ordinary-retry-op"));
        var sink = new RecordsSink { FailuresBeforeEffect = 1 };
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => store);

        Assert.Equal(new FormProjectionRecoveryResult(1, 0, 1), await worker.Engine.RecoverProjectionsAsync(10));

        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((1, "form.engine.projection-pending"), (pending.Attempts, pending.LastErrorCode));
        await store.ReleaseProjectionLeaseAsync(pending.OutboxId);
        stores.Restart();
        store = stores.Open();
        var audits = await stores.AuditsAsync(store);
        Assert.Single(audits);
        Assert.DoesNotContain(audits, a => Payload(a).GetProperty("op").GetString() == "accepted-command-fence-lookup-failed");
    }

    // Acceptance 2: the store member records only a claimed command with a pending row, once per call, with its audit.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FenceLookupFailureAppliesOnlyToAClaimedPendingCommand(bool journal)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "store-member-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var row = Assert.Single(await store.LeasePendingAsync(1));
        var command = row.AcceptedCommand!;
        const string Code = "form.engine.accepted-command.fence-lookup-failed";

        Assert.Null(await commands.RecordFenceLookupFailureAsync("no-such-command", Code,
            FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)));
        var unclaimed = (await commands.RecordFenceLookupFailureAsync(command.CommandId, Code,
            FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)))!;
        Assert.False(unclaimed.Changed);
        Assert.Equal(FormAcceptedCommandState.Pending, unclaimed.Command.State);
        Assert.Single(await stores.AuditsAsync(store));

        Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        var audit = FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now.AddMinutes(5));
        var recorded = (await commands.RecordFenceLookupFailureAsync(command.CommandId, Code, audit))!;
        Assert.True(recorded.Changed);
        Assert.Equal(FormAcceptedCommandState.Claimed, recorded.Command.State);
        Assert.Equal(0, recorded.Command.BindingFailures);
        // The same audit identity is refused: one audit per recorded failure.
        await Assert.ThrowsAsync<ArgumentException>(async () => await commands.RecordFenceLookupFailureAsync(command.CommandId, Code, audit));
        stores.Restart();
        store = stores.Open();
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((1, Code), (pending.Attempts, pending.LastErrorCode));
        Assert.Equal(2, (await stores.AuditsAsync(store)).Count);
    }

    // Acceptance 2 with R2-L4 and M2: a failed attempt goes to the back of the lease queue, so a command whose fence lookup
    // keeps failing never starves a later row. The order survives a restart.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FailedFenceLookupSendsTheRowToTheBackOfTheQueue(bool journal)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "queue-first-op"));
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "queue-second-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var first = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(first.CommandId, Worker, Now))!.Changed);

        Assert.True((await commands.RecordFenceLookupFailureAsync(first.CommandId,
            "form.engine.accepted-command.fence-lookup-failed", FormAcceptedCommandAudit.FenceLookupFailed(first, Worker, Now)))!.Changed);

        stores.Restart();
        store = stores.Open();
        var leased = await store.LeasePendingAsync(10);
        Assert.Equal(2, leased.Count);
        Assert.NotEqual(first.CommandId, leased[0].OutboxId);
        Assert.Equal(first.CommandId, leased[1].OutboxId);
    }

    // Acceptance 2: the retry count never wraps. An exhausted count refuses the failure and writes nothing.
    [Fact]
    public async Task FenceLookupFailureRefusesAnExhaustedRetryCount()
    {
        var state = new InMemoryFormSubmissionState();
        var store = new InMemoryFormSubmissionStore(state);
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "exhausted-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var row = Assert.Single(await store.LeasePendingAsync(1));
        var command = row.AcceptedCommand!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        state.Pending[command.CommandId] = state.Pending[command.CommandId] with { Attempts = int.MaxValue };

        await Assert.ThrowsAnyAsync<ArithmeticException>(async () => await commands.RecordFenceLookupFailureAsync(command.CommandId,
            "form.engine.accepted-command.fence-lookup-failed", FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)));

        Assert.Equal(int.MaxValue, state.Pending[command.CommandId].Attempts);
        Assert.Single(state.Audits);
    }

    private static async Task AssertJoinedAsync(IFormSubmissionTransactionStore store, Stores stores, FormProjectionEnvelope row,
        EntityId instanceId, string decisionId, string code, bool afterClaim)
    {
        var retained = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, row.OutboxId))!;
        Assert.Equal(FormAcceptedCommandState.Refused, retained.State);
        Assert.Equal(decisionId, retained.RevocationDecisionId);
        var refusals = (await stores.AuditsAsync(store))
            .Where(a => Payload(a).GetProperty("op").GetString() == "accepted-command-refused").ToArray();
        Assert.Equal(2, refusals.Length);
        var refusal = Assert.Single(refusals, a => Payload(a).GetProperty("revocation_decision_id").GetString() == decisionId);
        var payload = Payload(refusal);
        Assert.Equal(7, payload.EnumerateObject().Count());
        Assert.Equal(row.OutboxId, payload.GetProperty("command_id").GetString());
        Assert.Equal(instanceId.ToString(), payload.GetProperty("operation_id").GetString());
        Assert.Equal("notes.entry", payload.GetProperty("record_type_id").GetString());
        Assert.Equal(code, payload.GetProperty("code").GetString());
        Assert.Equal(afterClaim, payload.GetProperty("after_claim").GetBoolean());
        Assert.Equal("host-fence-refusal"u8.ToArray(), refusal.AuthoritySnapshot.ToArray());
    }

    private static JsonElement Payload(FormMutationAuditEnvelope audit)
    {
        using var document = JsonDocument.Parse(audit.Payload);
        return document.RootElement.Clone();
    }

    // The host's fence lookup, scripted: failing, answering literal winners, or forwarding to a built-in fence.
    private sealed class ScriptedLookup : IFormAcceptedCommandRevocations
    {
        internal bool Fail { get; set; }
        internal IReadOnlyList<FormAcceptedCommandRevocation> Winners { get; set; } = [];
        internal IFormAcceptedCommandFenceStore? Fence { get; set; }

        public ValueTask<IReadOnlyList<FormAcceptedCommandRevocation>> FindAsync(FormAcceptedCommandRevocationQuery query,
            CancellationToken cancellationToken = default) =>
            Fail ? ValueTask.FromException<IReadOnlyList<FormAcceptedCommandRevocation>>(new IOException("fence unavailable"))
            : Fence is { } fence ? fence.FindAsync(query, cancellationToken)
            : ValueTask.FromResult(Winners);
    }

    // One built-in store over durable state: a journal file, or a shared in-memory state. A restart reopens it.
    private sealed class Stores(bool journal) : IDisposable
    {
        private readonly string _directory = Directory.CreateTempSubdirectory("forms-provenance-").FullName;
        private readonly InMemoryFormSubmissionState _state = new();
        private IFormSubmissionTransactionStore? _open;

        internal IFormSubmissionTransactionStore Open() => _open ??= journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(_directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore(_state);

        internal void Restart()
        {
            (_open as IDisposable)?.Dispose();
            _open = null;
        }

        internal async Task<IReadOnlyList<FormMutationAuditEnvelope>> AuditsAsync(IFormSubmissionTransactionStore store) =>
            store is FileJournalFormSubmissionStore durable ? await durable.AuditsAsync() : _state.Audits.Values.ToArray();

        public void Dispose()
        {
            Restart();
            Directory.Delete(_directory, recursive: true);
        }
    }
}
