using System.Buffers.Binary;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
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
    [InlineData(false, null)]
    [InlineData(true, null)]
    public async Task HostFenceWinnerWithoutDecisionIdIsAFailedLookup(bool journal, string? decisionId)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "blank-decision-op"));
        var lookup = new ScriptedLookup { Winners = [new(FormAcceptedCommandRevocationReason.Compromise, Now.AddMinutes(-1), decisionId!)] };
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
        var row = Assert.Single(await store.LeasePendingAsync(1));
        var command = row.AcceptedCommand!;
        Assert.True((await store.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        state.Pending[command.CommandId] = state.Pending[command.CommandId] with { Attempts = int.MaxValue };

        await Assert.ThrowsAnyAsync<ArithmeticException>(async () => await store.RecordFenceLookupFailureAsync(command.CommandId,
            "form.engine.accepted-command.fence-lookup-failed", FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)));

        Assert.Equal(int.MaxValue, state.Pending[command.CommandId].Attempts);
        Assert.Single(state.Audits);
    }

    // Review answer 1: the store cannot record a failed lookup with its audit (an outage, an unchanged answer or no such
    // command). The consumer executes nothing and never falls back to an unaudited projection retry: it releases the lease,
    // so the row is leasable at once with no attempt counted and no code, the command stays claimed and no audit is written.
    [Theory]
    [InlineData(false, "outage")]
    [InlineData(true, "outage")]
    [InlineData(false, "unchanged")]
    [InlineData(true, "unchanged")]
    [InlineData(false, "missing")]
    [InlineData(true, "missing")]
    public async Task UnrecordedFenceLookupFailureReleasesTheLeaseWithoutAnUnauditedRetry(bool journal, string answer)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "unrecorded-op"));
        var sink = new RecordsSink();
        var unrecorded = new UnrecordedFenceLookupStore(store, new ScriptedLookup { Fail = true }, answer);
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => unrecorded);

        Assert.Equal(new FormProjectionRecoveryResult(1, 0, 1), await worker.Engine.RecoverProjectionsAsync(10));

        Assert.Equal(1, unrecorded.RecordCalls);
        Assert.Empty(sink.Executions);
        Assert.Empty(sink.Records);
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((0, (string?)null), (pending.Attempts, pending.LastErrorCode));
        await store.ReleaseProjectionLeaseAsync(pending.OutboxId);
        stores.Restart();
        store = stores.Open();
        var claimed = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, pending.OutboxId))!;
        Assert.Equal(FormAcceptedCommandState.Claimed, claimed.State);
        Assert.Null(claimed.RefusalCode);
        Assert.Single(await stores.AuditsAsync(store));
        Assert.Equal((0, (string?)null), (Assert.Single(await store.LeasePendingAsync(10)) is var row ? (row.Attempts, row.LastErrorCode) : default));
    }

    // Review answer 1, through the consumer over both built-in stores: an exhausted retry count refuses the failure record,
    // so nothing executes, no attempt or audit is written and the lease is released.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ExhaustedRetryCountLeavesTheFailedLookupUnrecordedAndReleased(bool journal)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "exhausted-consumer-op"));
        var commandId = Assert.Single(await store.LeasePendingAsync(1)).OutboxId;
        await store.ReleaseProjectionLeaseAsync(commandId);
        stores.ExhaustAttempts(store, commandId);
        var sink = new RecordsSink();
        var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
            storeDecorator: _ => new ObservedFenceStore(store, new ScriptedLookup { Fail = true }));

        Assert.Equal(new FormProjectionRecoveryResult(1, 0, 1), await worker.Engine.RecoverProjectionsAsync(10));

        Assert.Empty(sink.Executions);
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((int.MaxValue, (string?)null), (pending.Attempts, pending.LastErrorCode));
        Assert.Equal(FormAcceptedCommandState.Claimed, pending.AcceptedCommand!.State);
        Assert.Single(await stores.AuditsAsync(store));
        await store.ReleaseProjectionLeaseAsync(commandId);
        stores.Restart();
        if (journal) Assert.Equal([(3, 1), (3, 11)], Frames(await File.ReadAllBytesAsync(stores.JournalPath)).Select(f => (f.Version, f.Type)));
    }

    // Review answer 2: the file journal refuses an exhausted retry count before it appends, so no frame is written.
    [Fact]
    public async Task JournalFenceLookupFailureRefusesAnExhaustedRetryCountBeforeWriting()
    {
        using var stores = new Stores(journal: true);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "journal-exhausted-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var command = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        stores.ExhaustAttempts(store, command.CommandId);

        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(async () => await commands.RecordFenceLookupFailureAsync(
            command.CommandId, "form.engine.accepted-command.fence-lookup-failed", FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)));

        Assert.Equal("The Forms projection retry count is exhausted.", refusal.Message);
        Assert.Single(await stores.AuditsAsync(store));
        stores.Restart();
        Assert.Equal([(3, 1), (3, 11)], Frames(await File.ReadAllBytesAsync(stores.JournalPath)).Select(f => (f.Version, f.Type)));
    }

    // Review answer 2, wire format: a fence refusal is a format-3 type-6 frame naming its decision; a worker refusal's frame
    // omits the member, so its bytes are those of revision 23; a failed lookup is a format-3 type-12 frame of three members.
    [Fact]
    public async Task JournalFramesCarryTheDecisionOnlyOnAFenceRefusalAndTheLookupFailureAsTypeTwelve()
    {
        using var stores = new Stores(journal: true);
        var journal = await JournalScenarioAsync(stores);

        var frames = Frames(journal.Bytes);

        Assert.Equal([(3, 1), (3, 1), (3, 1), (3, 1), (3, 6), (3, 11), (3, 6), (3, 11), (3, 12)], frames.Select(f => (f.Version, f.Type)));
        Assert.Equal(journal.DecisionId, frames[4].Payload["RevocationDecisionId"]!.GetValue<string>());
        Assert.Equal(journal.FenceRefused, frames[4].Payload["CommandId"]!.GetValue<string>());
        Assert.Equal(journal.WorkerRefused, frames[6].Payload["CommandId"]!.GetValue<string>());
        Assert.Equal(["CommandId", "ExpectedState", "RefusalCode", "Audit"], frames[6].Payload.Select(p => p.Key));
        Assert.Equal(["CommandId", "Code", "Audit"], frames[8].Payload.Select(p => p.Key));
        Assert.Equal(journal.LookupFailed, frames[8].Payload["CommandId"]!.GetValue<string>());
        Assert.Equal("form.engine.accepted-command.fence-lookup-failed", frames[8].Payload["Code"]!.GetValue<string>());
    }

    // Review answer 2, replay: each guard of the refusal and fence-lookup-failure records refuses a re-sealed frame that
    // breaks it, so only replay's own validation decides. An unedited re-seal reopens, proving the helper itself is sound.
    [Theory]
    [InlineData("none", null)]
    [InlineData("lookup-format-2", "The Forms submission journal record type is unsupported.")]
    [InlineData("fence-decision-blank", "Refusal record carries an invalid revocation decision.")]
    [InlineData("fence-decision-empty", "Refusal record carries an invalid revocation decision.")]
    [InlineData("worker-decision", "Refusal record carries an invalid revocation decision.")]
    [InlineData("lookup-code-blank", "Fence-lookup-failure record names no pending claimed accepted command.")]
    [InlineData("lookup-unknown-command", "Fence-lookup-failure record names no pending claimed accepted command.")]
    [InlineData("lookup-unclaimed-command", "Fence-lookup-failure record names no pending claimed accepted command.")]
    [InlineData("lookup-reused-audit", "Fence-lookup-failure record reuses an audit identity.")]
    public async Task JournalReplayRefusesABrokenRefusalOrFenceLookupFailureRecord(string breakage, string? message)
    {
        using var stores = new Stores(journal: true);
        var journal = await JournalScenarioAsync(stores);
        var resealed = breakage switch
        {
            "none" => Reseal(journal.Bytes, 8),
            "lookup-format-2" => Reseal(journal.Bytes, 8, version: 2),
            "fence-decision-blank" => Reseal(journal.Bytes, 4, edit: p => p["RevocationDecisionId"] = " "),
            "fence-decision-empty" => Reseal(journal.Bytes, 4, edit: p => p["RevocationDecisionId"] = ""),
            "worker-decision" => Reseal(journal.Bytes, 6, edit: p => p["RevocationDecisionId"] = "host-decision-9"),
            "lookup-code-blank" => Reseal(journal.Bytes, 8, edit: p => p["Code"] = " "),
            "lookup-unknown-command" => Reseal(journal.Bytes, 8, edit: p => p["CommandId"] = "no-such-command"),
            "lookup-unclaimed-command" => Reseal(journal.Bytes, 8, edit: p => p["CommandId"] = journal.Unclaimed),
            "lookup-reused-audit" => Reseal(journal.Bytes, 8, edit: p => p["Audit"]!["AuditId"] = journal.LookupAcceptanceAuditId),
            _ => throw new ArgumentOutOfRangeException(nameof(breakage)),
        };
        await File.WriteAllBytesAsync(stores.JournalPath, resealed);

        if (message is null)
        {
            var store = stores.Open();
            var pending = await store.LeasePendingAsync(10);
            Assert.Equal((1, "form.engine.accepted-command.fence-lookup-failed"),
                Assert.Single(pending, p => p.OutboxId == journal.LookupFailed) is var failed ? (failed.Attempts, failed.LastErrorCode) : default);
            return;
        }
        var refusal = Assert.Throws<InvalidDataException>(() => stores.Open());
        Assert.Equal(message, refusal.Message);
    }

    // Review answer 2: a torn fence-lookup-failure frame is truncated on reopen. The command stays claimed with no attempt
    // and no audit, and the next failure appends cleanly after the truncation.
    [Fact]
    public async Task TornFenceLookupFailureFrameIsTruncated()
    {
        using var stores = new Stores(journal: true);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "torn-lookup-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var command = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        Assert.True((await commands.RecordFenceLookupFailureAsync(command.CommandId, "form.engine.accepted-command.fence-lookup-failed",
            FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)))!.Changed);
        stores.Restart();
        var bytes = await File.ReadAllBytesAsync(stores.JournalPath);
        await File.WriteAllBytesAsync(stores.JournalPath, bytes[..^5]);

        store = stores.Open();
        commands = (IFormAcceptedCommandStore)store;
        Assert.Equal(FormAcceptedCommandState.Claimed, (await commands.GetAcceptedCommandAsync(Tenant, command.CommandId))!.State);
        Assert.Single(await stores.AuditsAsync(store));
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((0, (string?)null), (pending.Attempts, pending.LastErrorCode));
        Assert.True((await commands.RecordFenceLookupFailureAsync(command.CommandId, "form.engine.accepted-command.fence-lookup-failed",
            FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now)))!.Changed);
        stores.Restart();
        Assert.Equal([(3, 1), (3, 11), (3, 12)], Frames(await File.ReadAllBytesAsync(stores.JournalPath)).Select(f => (f.Version, f.Type)));
        store = stores.Open();
        Assert.Equal(2, (await stores.AuditsAsync(store)).Count);
    }

    // Stryker at 0498ad399: recording a failed lookup refuses a blank command id or code and a missing audit before it
    // touches the store (the .NET argument-validation convention), so a claimed command keeps its row, attempt count and
    // audits and the command can still record a real failure afterwards.
    [Theory]
    [InlineData(false, "command")]
    [InlineData(true, "command")]
    [InlineData(false, "code")]
    [InlineData(true, "code")]
    [InlineData(false, "audit")]
    [InlineData(true, "audit")]
    public async Task FenceLookupFailureRefusesABlankArgumentBeforeWriting(bool journal, string blank)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "blank-argument-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var command = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        var audit = FormAcceptedCommandAudit.FenceLookupFailed(command, Worker, Now);

        if (blank == "audit")
            await Assert.ThrowsAsync<ArgumentNullException>(async () =>
                await commands.RecordFenceLookupFailureAsync(command.CommandId, "form.engine.accepted-command.fence-lookup-failed", null!));
        else
            await Assert.ThrowsAsync<ArgumentException>(async () => await commands.RecordFenceLookupFailureAsync(
                blank == "command" ? " " : command.CommandId, blank == "code" ? " " : "form.engine.accepted-command.fence-lookup-failed", audit));

        Assert.Single(await stores.AuditsAsync(store));
        await store.ReleaseProjectionLeaseAsync(command.CommandId);
        stores.Restart();
        store = stores.Open();
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((0, (string?)null), (pending.Attempts, pending.LastErrorCode));
        Assert.True((await ((IFormAcceptedCommandStore)store).RecordFenceLookupFailureAsync(command.CommandId,
            "form.engine.accepted-command.fence-lookup-failed", audit))!.Changed);
    }

    // Re-review L1: a missing audit is refused eagerly, whatever the command's state and before the store gate, so an
    // unknown command, an unclaimed pending command and a cancelled call all report the missing argument rather than a
    // null answer, an unchanged transition or a cancellation.
    [Theory]
    [InlineData(false, "unknown")]
    [InlineData(true, "unknown")]
    [InlineData(false, "unclaimed")]
    [InlineData(true, "unclaimed")]
    [InlineData(false, "cancelled")]
    [InlineData(true, "cancelled")]
    public async Task FenceLookupFailureRefusesAMissingAuditWhateverTheCommandState(bool journal, string target)
    {
        using var stores = new Stores(journal);
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "missing-audit-op"));
        var commands = (IFormAcceptedCommandStore)store;
        var command = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
        if (target == "cancelled")
            Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
        using var cancelled = new CancellationTokenSource();
        if (target == "cancelled") await cancelled.CancelAsync();

        var refused = await Assert.ThrowsAsync<ArgumentNullException>(async () => await commands.RecordFenceLookupFailureAsync(
            target == "unknown" ? "no-such-command" : command.CommandId, "form.engine.accepted-command.fence-lookup-failed", null!,
            cancelled.Token));

        Assert.Equal("audit", refused.ParamName);
        Assert.Single(await stores.AuditsAsync(store));
        await store.ReleaseProjectionLeaseAsync(command.CommandId);
        stores.Restart();
        store = stores.Open();
        var pending = Assert.Single(await store.LeasePendingAsync(10));
        Assert.Equal((0, (string?)null), (pending.Attempts, pending.LastErrorCode));
    }

    // Review answer 3: an audit that names a revocation decision names a real one. A blank identifier is refused rather
    // than written as a seventh member that names nothing; an absent one keeps the six-member shape.
    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public void RevocationAuditRefusesABlankDecisionId(string decisionId)
    {
        var command = new FormAcceptedRecordCommand("outbox-blank", "harborline:forms/blank", "notes.entry", "fingerprint-blank", Now, "{}"u8.ToArray());

        Assert.ThrowsAny<ArgumentException>(() => FormAcceptedCommandAudit.Refused(command, FormAcceptedCommandState.Claimed, Worker, Now,
            "records.command.revoked_compromise", decisionId));
        Assert.ThrowsAny<ArgumentException>(() => FormAcceptedCommandAudit.Quarantined(command, Worker, Now,
            "records.command.revoked_compromise", decisionId));
        using var plainDocument = JsonDocument.Parse(FormAcceptedCommandAudit.Refused(command, FormAcceptedCommandState.Claimed, Worker, Now,
            "records.command.binding_mismatch").Payload);
        var plain = plainDocument.RootElement;
        Assert.Equal(6, plain.EnumerateObject().Count());
        Assert.False(plain.TryGetProperty("revocation_decision_id", out _));
    }

    // Commits four commands, then: a fence refusal of the first (frame 4), a claim and worker refusal of the second (frames
    // 5 and 6), and a claim and failed fence lookup of the third (frames 7 and 8). The fourth stays pending and unclaimed.
    private static async Task<JournalScenario> JournalScenarioAsync(Stores stores)
    {
        var store = stores.Open();
        var submitter = await AcceptingAsync(storeDecorator: _ => store);
        foreach (var operation in new[] { "fence-refused-op", "worker-refused-op", "lookup-failed-op", "unclaimed-op" })
        {
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, operation));
        }
        var rows = await store.LeasePendingAsync(4);
        foreach (var row in rows) await store.ReleaseProjectionLeaseAsync(row.OutboxId);
        Assert.Equal(4, rows.Count);
        var commands = (IFormAcceptedCommandStore)store;
        var (fenceRefused, workerRefused, lookupFailed, unclaimed) =
            (rows[0].AcceptedCommand!, rows[1].AcceptedCommand!, rows[2].AcceptedCommand!, rows[3].AcceptedCommand!);

        var decided = (await ((IFormAcceptedCommandFenceStore)store).RevokeAcceptedCommandAsync(Tenant, fenceRefused.CommandId,
            FormAcceptedCommandRevocationReason.Compromise, Worker, Now, "host-fence-refusal"u8.ToArray()))!;
        Assert.True((await commands.ClaimAcceptedCommandAsync(workerRefused.CommandId, Worker, Now))!.Changed);
        Assert.True((await commands.RefuseAcceptedCommandAsync(workerRefused.CommandId, FormAcceptedCommandState.Claimed,
            "records.command.binding_mismatch", FormAcceptedCommandAudit.Refused(workerRefused, FormAcceptedCommandState.Claimed, Worker, Now,
                "records.command.binding_mismatch")))!.Changed);
        Assert.True((await commands.ClaimAcceptedCommandAsync(lookupFailed.CommandId, Worker, Now))!.Changed);
        Assert.True((await commands.RecordFenceLookupFailureAsync(lookupFailed.CommandId, "form.engine.accepted-command.fence-lookup-failed",
            FormAcceptedCommandAudit.FenceLookupFailed(lookupFailed, Worker, Now)))!.Changed);
        stores.Restart();
        return new(await File.ReadAllBytesAsync(stores.JournalPath), decided.Command.RevocationDecisionId!, fenceRefused.CommandId,
            workerRefused.CommandId, lookupFailed.CommandId, lookupFailed.AcceptanceAuditId!, unclaimed.CommandId);
    }

    private sealed record JournalScenario(byte[] Bytes, string DecisionId, string FenceRefused, string WorkerRefused, string LookupFailed,
        string LookupAcceptanceAuditId, string Unclaimed);

    // Each frame's (format version, record type) from its 12-byte header and its JSON payload, walking header, header
    // checksum, payload and frame checksum.
    private static List<(int Version, int Type, JsonObject Payload)> Frames(byte[] journal)
    {
        var frames = new List<(int, int, JsonObject)>();
        for (var at = 0; at < journal.Length;)
        {
            var length = BinaryPrimitives.ReadInt32LittleEndian(journal.AsSpan(at + 8, 4));
            frames.Add((journal[at + 4], journal[at + 5], JsonNode.Parse(journal.AsSpan(at + 44, length))!.AsObject()));
            at += 12 + 32 + length + 32;
        }
        return frames;
    }

    // Rewrites one frame's format version or JSON payload and re-seals its length and both checksums, so only replay's own
    // validation can refuse it.
    private static byte[] Reseal(byte[] journal, int index, byte? version = null, Action<JsonObject>? edit = null)
    {
        var output = new List<byte>();
        var frame = 0;
        for (var at = 0; at < journal.Length; frame++)
        {
            var length = BinaryPrimitives.ReadInt32LittleEndian(journal.AsSpan(at + 8, 4));
            var header = journal[at..(at + 12)];
            var payload = journal[(at + 44)..(at + 44 + length)];
            at += 12 + 32 + length + 32;
            if (frame == index)
            {
                if (version is { } format) header[4] = format;
                if (edit is not null)
                {
                    var node = JsonNode.Parse(payload)!.AsObject();
                    edit(node);
                    payload = JsonSerializer.SerializeToUtf8Bytes(node);
                    BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(8, 4), payload.Length);
                }
            }
            output.AddRange(header);
            output.AddRange(SHA256.HashData(header));
            output.AddRange(payload);
            output.AddRange(SHA256.HashData([.. header, .. payload]));
        }
        return [.. output];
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

    // The built-in store, except that recording a failed fence lookup fails (an outage), changes nothing (an unchanged
    // answer) or finds no command (a missing one). Each call is counted; every other member forwards.
    private sealed class UnrecordedFenceLookupStore(IFormSubmissionTransactionStore inner, IFormAcceptedCommandRevocations lookup, string answer)
        : ObservedStore(inner, []), IFormAcceptedCommandStore, IFormAcceptedCommandFenceStore
    {
        internal int RecordCalls { get; private set; }

        async ValueTask<FormAcceptedCommandTransition?> IFormAcceptedCommandStore.RecordFenceLookupFailureAsync(string commandId, string code,
            KernelAuditEvidence audit, CancellationToken cancellationToken)
        {
            RecordCalls++;
            return answer switch
            {
                "outage" => throw new IOException("store unavailable"),
                "unchanged" => new((await ((IFormAcceptedCommandStore)this).GetAcceptedCommandAsync(Tenant, commandId, cancellationToken))!, false),
                _ => null,
            };
        }

        public ValueTask<IReadOnlyList<FormAcceptedCommandRevocation>> FindAsync(FormAcceptedCommandRevocationQuery query,
            CancellationToken cancellationToken = default) => lookup.FindAsync(query, cancellationToken);

        public ValueTask<FormAcceptedCommandTransition?> RevokeAcceptedCommandAsync(TenantId tenant, string commandId,
            FormAcceptedCommandRevocationReason reason, string actorId, DateTimeOffset recordedAt,
            ReadOnlyMemory<byte> authoritySnapshot, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();
    }

    // One built-in store over durable state: a journal file, or a shared in-memory state. A restart reopens it.
    private sealed class Stores(bool journal) : IDisposable
    {
        private readonly string _directory = Directory.CreateTempSubdirectory("forms-provenance-").FullName;
        private readonly InMemoryFormSubmissionState _state = new();
        private IFormSubmissionTransactionStore? _open;

        internal string JournalPath => Path.Combine(_directory, "submission.hlfj");

        internal IFormSubmissionTransactionStore Open() => _open ??= journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = JournalPath })
            : new InMemoryFormSubmissionStore(_state);

        // An exhausted retry count cannot be reached through the store's members (2^31 failures), and a commit must begin at
        // zero attempts, so the open store's own pending row is set directly. The journal's count is in memory only.
        internal void ExhaustAttempts(IFormSubmissionTransactionStore store, string outboxId)
        {
            if (store is FileJournalFormSubmissionStore)
            {
                var pending = (Dictionary<string, FormProjectionEnvelope>)typeof(FileJournalFormSubmissionStore)
                    .GetField("_pending", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(store)!;
                pending[outboxId] = pending[outboxId] with { Attempts = int.MaxValue };
            }
            else _state.Pending[outboxId] = _state.Pending[outboxId] with { Attempts = int.MaxValue };
        }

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
