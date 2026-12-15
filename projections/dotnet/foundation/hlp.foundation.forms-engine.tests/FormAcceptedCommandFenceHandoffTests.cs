using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Harborline.Foundation.Assets.Common;
using Harborline.Foundation.Forms.Engine.Persistence;
using Harborline.Foundation.Forms.Engine.Projection;
using Harborline.Kernel.Core;
using Xunit;
using static Harborline.Foundation.Forms.Engine.Tests.AcceptedCommandFixtures;
using Harness = Harborline.Foundation.Forms.Engine.Tests.FormEngineOrchestrationTests.Harness;

namespace Harborline.Foundation.Forms.Engine.Tests;

/// <summary>
/// Bounded built-in-store fence proofs through the public consumer. The API's shared SQLite transaction proofs remain
/// on T-619. Oracle: ADR-0110 open item 2 (commit order and audit-only times), revision 16 (six audit members),
/// and ADR-0068's snapshot grammar. Expected identities bind to submission inputs/receipts; counts and states are literals.
/// </summary>
public sealed class FormAcceptedCommandFenceHandoffTests
{
    private static readonly TenantId Tenant = new("tenant-engine");

    // Revision 25 requires the exact submitter and retained claim, including both evidence snapshots.
    [Theory]
    [InlineData(false, "tenant")]
    [InlineData(true, "tenant")]
    [InlineData(false, "submitter")]
    [InlineData(true, "submitter")]
    [InlineData(false, "claim")]
    [InlineData(true, "claim")]
    [InlineData(false, "claim snapshot")]
    [InlineData(true, "claim snapshot")]
    [InlineData(false, "acceptance snapshot")]
    [InlineData(true, "acceptance snapshot")]
    public async Task BuiltInFenceLookupRejectsMismatchedQuery(bool journal, string mismatch)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        var journalPath = Path.Combine(directory, "submission.hlfj");
        IFormSubmissionTransactionStore store = journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = journalPath })
            : new InMemoryFormSubmissionStore();
        using var lookupTimeout = new CancellationTokenSource();
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "exact-claim"));
            var row = Assert.Single(await store.LeasePendingAsync(10));
            var claim = await ((IFormAcceptedCommandStore)store).ClaimAcceptedCommandAsync(row.OutboxId, Worker, Now);
            var claimed = Assert.IsType<FormAcceptedCommandTransition>(claim).Command;
            if (store is FileJournalFormSubmissionStore durable)
            {
                durable.Dispose();
                store = new FileJournalFormSubmissionStore(new() { JournalPath = journalPath });
            }

            var fence = (IFormAcceptedCommandFenceStore)store;
            var query = new FormAcceptedCommandRevocationQuery(Tenant, "alice", claimed);
            lookupTimeout.CancelAfter(TimeSpan.FromSeconds(5));
            Assert.Empty(await fence.FindAsync(query, lookupTimeout.Token));

            var invalid = mismatch switch
            {
                "tenant" => query with { Tenant = new TenantId("other-tenant") },
                "submitter" => query with { SubmitterId = "Alice" },
                "claim" => query with { Command = claimed with { StateChangedAt = Now.AddMinutes(1) } },
                "claim snapshot" => query with { Command = claimed with { StateSnapshot = "other claim"u8.ToArray() } },
                "acceptance snapshot" => query with { Command = claimed with { AcceptanceSnapshot = "other acceptance"u8.ToArray() } },
                _ => throw new ArgumentOutOfRangeException(nameof(mismatch)),
            };
            await Assert.ThrowsAsync<InvalidOperationException>(async () => await fence.FindAsync(invalid, lookupTimeout.Token));
            Assert.Empty(await fence.FindAsync(query, lookupTimeout.Token));
        }
        finally
        {
            // The journal's Dispose takes the same gate. A timed-out lookup may have stranded it.
            if (!lookupTimeout.IsCancellationRequested)
            {
                (store as IDisposable)?.Dispose();
                Directory.Delete(directory, recursive: true);
            }
        }
    }

    [Theory]
    [InlineData(false, true)]
    [InlineData(true, true)]
    [InlineData(false, false)]
    [InlineData(true, false)]
    public async Task ContendedFenceRereadsWinnerUnderGateAndRetainsIt(bool journal, bool revocationFirst)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        var state = new InMemoryFormSubmissionState();
        IFormSubmissionTransactionStore Open() => journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore(state);
        IFormSubmissionTransactionStore store = Open();
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "contended-fence"));
            var row = Assert.Single(await store.LeasePendingAsync(1));
            await store.ReleaseProjectionLeaseAsync(row.OutboxId);
            var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            async ValueTask PauseWinner()
            {
                entered.SetResult();
                await release.Task;
            }
            void SetHook(Func<ValueTask>? hook)
            {
                if (store is FileJournalFormSubmissionStore durable) durable.AcceptedCommandFenceEntered = hook;
                else ((InMemoryFormSubmissionStore)store).AcceptedCommandFenceEntered = hook;
            }
            SetHook(PauseWinner);
            Task<FormAcceptedCommandTransition?> Claim() => ((IFormAcceptedCommandStore)store)
                .ClaimAcceptedCommandAsync(row.OutboxId, Worker, Now).AsTask();
            Task<FormAcceptedCommandTransition?> Revoke() => ((IFormAcceptedCommandFenceStore)store)
                .RevokeAcceptedCommandAsync(Tenant, row.OutboxId, FormAcceptedCommandRevocationReason.Compromise,
                    Worker, Now.AddMinutes(60), "host-fence-refusal"u8.ToArray()).AsTask();
            var winner = revocationFirst ? Revoke() : Claim();
            await entered.Task;
            SetHook(null);
            // Async methods run synchronously to their first incomplete await. The winner holds the gate;
            // this call queues the loser at EnterAsync, after any mutant's outside-gate Pending read.
            var loser = revocationFirst ? Claim() : Revoke();
            try { Assert.False(loser.IsCompleted); }
            finally { release.TrySetResult(); }
            var winning = (await winner)!;
            var losing = (await loser)!;
            // Oracle: ADR-0110 open item 2: earlier committed revocation fences claim; earlier claim stands.
            Assert.True(winning.Changed);
            Assert.False(losing.Changed);
            Assert.Equal(revocationFirst ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Claimed, losing.Command.State);
            (store as IDisposable)?.Dispose();
            store = Open();
            var retained = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, row.OutboxId))!;
            Assert.Equal(revocationFirst ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Claimed, retained.State);
            Assert.Equal(revocationFirst ? "host-fence-refusal"u8.ToArray() : ExpectedAcceptanceSnapshot(), retained.StateSnapshot.ToArray());
            var sink = new RecordsSink();
            var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => store);
            await worker.Engine.RecoverProjectionsAsync(10);
            Assert.Equal(revocationFirst ? 0 : 1, sink.Records.Count);
        }
        finally
        {
            release.TrySetResult();
            (store as IDisposable)?.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    [Theory]
    [InlineData(false, true, -60)]
    [InlineData(false, true, 60)]
    [InlineData(false, false, -60)]
    [InlineData(false, false, 60)]
    [InlineData(true, true, -60)]
    [InlineData(true, true, 60)]
    [InlineData(true, false, -60)]
    [InlineData(true, false, 60)]
    public async Task BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(bool journal, bool revocationFirst, int auditSkewMinutes)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        var state = new InMemoryFormSubmissionState();
        IFormSubmissionTransactionStore Open() => journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore(state);
        IFormSubmissionTransactionStore store = Open();
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            var receipt = await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "fence-op"));
            var leased = Assert.Single(await store.LeasePendingAsync(1));
            var commandId = leased.AcceptedCommand!.CommandId;
            await store.ReleaseProjectionLeaseAsync(leased.OutboxId);
            var sink = new RecordsSink { FailuresBeforeEffect = revocationFirst ? 0 : 1 };
            async Task Recover() => await (await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
                storeDecorator: _ => store)).Engine.RecoverProjectionsAsync(10);
            if (!revocationFirst)
            {
                // The public consumer commits a real claim, then the sink fails before any effect.
                await Recover();
                AssertClaimEvidence((await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, commandId))!);
                Assert.Empty(sink.Records);
            }
            var result = await ((IFormAcceptedCommandFenceStore)store).RevokeAcceptedCommandAsync(Tenant, commandId,
                FormAcceptedCommandRevocationReason.Compromise, "sys.forms-worker", Now.AddMinutes(auditSkewMinutes),
                "host-fence-refusal"u8.ToArray());
            Assert.Equal(revocationFirst, result!.Changed);
            Assert.Equal(revocationFirst ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Claimed, result.Command.State);
            // Restart after the decision, before the consumer's next attempt; journal replay supplies all retained evidence.
            (store as IDisposable)?.Dispose();
            store = Open();
            var commands = (IFormAcceptedCommandStore)store;
            var retained = (await commands.GetAcceptedCommandAsync(Tenant, commandId))!;
            Assert.Equal(revocationFirst ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Claimed, retained.State);
            Assert.Equal(ExpectedAcceptanceSnapshot(), retained.AcceptanceSnapshot.ToArray());
            var repeatedClaim = (await commands.ClaimAcceptedCommandAsync(commandId, Worker, Now.AddDays(1)))!;
            Assert.False(repeatedClaim.Changed);
            Assert.Equal(retained.State, repeatedClaim.Command.State);
            await Recover();
            await Recover();
            (store as IDisposable)?.Dispose();
            store = Open();
            var settled = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, commandId))!;
            var audits = store is FileJournalFormSubmissionStore durable ? await durable.AuditsAsync() : state.Audits.Values.ToArray();
            Assert.Equal(revocationFirst ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Completed, settled.State);
            Assert.Equal(revocationFirst ? 0 : 1, sink.Records.Count);
            Assert.Equal(ExpectedAcceptanceSnapshot(), settled.AcceptanceSnapshot.ToArray());
            if (revocationFirst)
            {
                Assert.Empty(sink.Executions);
                Assert.Equal(2, audits.Count);
                var refusalAudit = Assert.Single(audits, entry => entry.AuditId != settled.AcceptanceAuditId);
                Assert.False(string.IsNullOrWhiteSpace(refusalAudit.AuditId));
                Assert.Equal("sys.forms-worker", refusalAudit.ActorId);
                Assert.Equal(Now.AddMinutes(auditSkewMinutes), refusalAudit.RecordedAt);
                using var refusalPayload = JsonDocument.Parse(refusalAudit.Payload);
                var payload = refusalPayload.RootElement;
                // T-1307: the built-in fence's refusal names the decision it issued and retained.
                Assert.Equal(7, payload.EnumerateObject().Count());
                Assert.False(string.IsNullOrWhiteSpace(settled.RevocationDecisionId));
                Assert.Equal(settled.RevocationDecisionId, payload.GetProperty("revocation_decision_id").GetString());
                Assert.Equal("accepted-command-refused", payload.GetProperty("op").GetString());
                Assert.Equal(leased.OutboxId, payload.GetProperty("command_id").GetString());
                Assert.Equal(receipt.InstanceId.ToString(), payload.GetProperty("operation_id").GetString());
                Assert.Equal("notes.entry", payload.GetProperty("record_type_id").GetString());
                Assert.Equal("records.command.revoked_compromise", payload.GetProperty("code").GetString());
                Assert.False(payload.GetProperty("after_claim").GetBoolean());
                Assert.Equal("host-fence-refusal"u8.ToArray(), refusalAudit.AuthoritySnapshot.ToArray());
                Assert.Equal("host-fence-refusal"u8.ToArray(), settled.StateSnapshot.ToArray());
                Assert.Equal("sys.forms-worker", settled.StateActorId);
                Assert.Equal(Now.AddMinutes(auditSkewMinutes), settled.StateChangedAt);
                Assert.Equal("records.command.revoked_compromise", settled.RefusalCode);
            }
            else
            {
                AssertClaimEvidence(settled);
                Assert.Null(settled.RefusalCode);
                Assert.Equal(2, sink.Executions.Count);
                Assert.All(sink.Executions, execution => Assert.Equal("sys.forms-worker", execution.WorkerId));
                Assert.Equal(ExpectedAcceptanceSnapshot(), Assert.Single(audits).AuthoritySnapshot.ToArray());
                Assert.Equal(ExpectedAcceptanceSnapshot(), settled.StateSnapshot.ToArray());
            }
        }
        finally
        {
            (store as IDisposable)?.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task LegacyFormat3ClaimReplaysForAuditButCannotRecoverWithoutFenceEvidence()
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-legacy-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        var path = Path.Combine(directory, "submission.hlfj");
        FileJournalFormSubmissionStore Open() => new(new() { JournalPath = path });

        try
        {
            string commandId;
            using (var store = Open())
            {
                var submitter = await AcceptingAsync(storeDecorator: _ => store);
                using var body = JsonDocument.Parse("""{"name":"Ada"}""");
                await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "legacy-fence-op"));
                var row = Assert.Single(await store.LeasePendingAsync(1));
                commandId = row.AcceptedCommand!.CommandId;
            }

            // Pre-revision-23 wire grammar: HLFJ, format 3, type 4, a checksummed claims-only payload.
            // The ordinary acceptance prefix is shared with the older store. No new claim writer is used.
            byte[] header = [(byte)'H', (byte)'L', (byte)'F', (byte)'J', 3, 4, 0, 0, 0, 0, 0, 0];
            var payload = Encoding.UTF8.GetBytes(
                "{\"CommandId\":" + JsonSerializer.Serialize(commandId) +
                ",\"WorkerId\":\"sys.forms-worker\",\"At\":\"2026-08-08T12:00:00.0000000+00:00\"}");
            BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(8, 4), payload.Length);
            using (var append = new FileStream(path, FileMode.Append, FileAccess.Write))
            {
                append.Write(header);
                append.Write(SHA256.HashData(header));
                append.Write(payload);
                append.Write(SHA256.HashData([.. header, .. payload]));
            }
            var legacyBytes = File.ReadAllBytes(path);

            var sink = new RecordsSink();
            for (var restart = 0; restart < 2; restart++)
            {
                using var store = Open();
                var consumer = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery",
                    storeDecorator: _ => store);
                await consumer.Engine.RecoverProjectionsAsync(10);

                var retained = (await store.GetAcceptedCommandAsync(Tenant, commandId))!;
                Assert.Empty(sink.Executions);
                Assert.Empty(sink.Records);
                Assert.Equal(FormAcceptedCommandState.Claimed, retained.State);
                AssertClaimEvidence(retained); // the original actor/time and acceptance evidence remain inspectable
                Assert.True(retained.StateSnapshot.IsEmpty);
                Assert.Null(retained.RefusalCode);
                var pending = Assert.Single(await store.LeasePendingAsync(1));
                Assert.Equal(commandId, pending.OutboxId);
                await store.ReleaseProjectionLeaseAsync(pending.OutboxId);
            }
            Assert.True(File.ReadAllBytes(path).AsSpan().StartsWith(legacyBytes)); // retries may append, never rewrite prior evidence
        }
        finally { Directory.Delete(directory, recursive: true); }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task BuiltInClaimWinsAgainstPendingOnlyRefusal(bool journal)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        IFormSubmissionTransactionStore store = journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore();
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "losing-refusal"));
            var command = Assert.Single(await store.LeasePendingAsync(1)).AcceptedCommand!;
            var commands = (IFormAcceptedCommandStore)store;
            // Oracle: existing Pending-only store contract and ADR-0110 open item 2; real store Changed semantics.
            Assert.True((await commands.ClaimAcceptedCommandAsync(command.CommandId, Worker, Now))!.Changed);
            var audit = FormAcceptedCommandAudit.Refused(command, FormAcceptedCommandState.Pending, Worker, Now,
                "records.command.revoked_compromise");
            Assert.False((await commands.RefuseAcceptedCommandAsync(command.CommandId, FormAcceptedCommandState.Pending,
                "records.command.revoked_compromise", audit))!.Changed);
        }
        finally
        {
            (store as IDisposable)?.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    [Theory]
    [InlineData(false, FormAcceptedCommandRevocationReason.Ordinary, false)]
    [InlineData(true, FormAcceptedCommandRevocationReason.Ordinary, false)]
    [InlineData(false, FormAcceptedCommandRevocationReason.TenantSuspension, true)]
    [InlineData(true, FormAcceptedCommandRevocationReason.TenantSuspension, true)]
    public async Task BuiltInFencePreservesOrdinaryRevocationAndRefusesTenantSuspension(bool journal,
        FormAcceptedCommandRevocationReason reason, bool refuses)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        IFormSubmissionTransactionStore store = journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore();
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "fence-reasons"));
            var row = Assert.Single(await store.LeasePendingAsync(1));
            await store.ReleaseProjectionLeaseAsync(row.OutboxId);
            var fence = (IFormAcceptedCommandFenceStore)store;
            // Oracle: ADR-0110 decision 3 and open item 2; tenant isolation is the public store contract.
            Assert.Null(await fence.RevokeAcceptedCommandAsync(new("other-tenant"), row.OutboxId, reason, Worker, Now, "authority"u8.ToArray()));
            var transition = (await fence.RevokeAcceptedCommandAsync(Tenant, row.OutboxId, reason, Worker, Now, "authority"u8.ToArray()))!;
            Assert.Equal(refuses, transition.Changed);
            var sink = new RecordsSink();
            var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => store);
            await worker.Engine.RecoverProjectionsAsync(10);
            var command = (await ((IFormAcceptedCommandStore)store).GetAcceptedCommandAsync(Tenant, row.OutboxId))!;
            Assert.Equal(refuses ? FormAcceptedCommandState.Refused : FormAcceptedCommandState.Completed, command.State);
            Assert.Equal(refuses ? "records.command.revoked_tenant_suspension" : null, command.RefusalCode);
            Assert.Equal(refuses ? 0 : 1, sink.Records.Count);
        }
        finally
        {
            (store as IDisposable)?.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    [Theory]
    [InlineData(false, -60)]
    [InlineData(false, 60)]
    [InlineData(true, -60)]
    [InlineData(true, 60)]
    public async Task ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim(bool journal, int auditSkewMinutes)
    {
        var directory = Path.Combine(Path.GetTempPath(), $"forms-fence-{Guid.NewGuid():N}");
        Directory.CreateDirectory(directory);
        var state = new InMemoryFormSubmissionState();
        IFormSubmissionTransactionStore store = journal
            ? new FileJournalFormSubmissionStore(new() { JournalPath = Path.Combine(directory, "submission.hlfj") })
            : new InMemoryFormSubmissionStore(state);
        try
        {
            var submitter = await AcceptingAsync(storeDecorator: _ => store);
            using var body = JsonDocument.Parse("""{"name":"Ada"}""");
            await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "lease-race"));
            var schedulingStore = new RevokeBeforeClaimStore(store, Now.AddMinutes(auditSkewMinutes));
            var sink = new RecordsSink();
            var worker = await AcceptingAsync(worker: Worker, sink: sink, actorId: "sys.forms-recovery", storeDecorator: _ => schedulingStore);
            await worker.Engine.RecoverProjectionsAsync(10);
            await worker.Engine.RecoverProjectionsAsync(10);
            // Oracle: ADR-0110 open item 2 and the claim contract: real terminal refusal is never executed.
            Assert.Equal(1, schedulingStore.ClaimCalls);
            Assert.Empty(sink.Executions);
            Assert.Empty(sink.Records);
            Assert.Empty(await store.LeasePendingAsync(10));
            var audits = store is FileJournalFormSubmissionStore durable ? await durable.AuditsAsync() : state.Audits.Values.ToArray();
            Assert.Equal(2, audits.Count);
        }
        finally
        {
            (store as IDisposable)?.Dispose();
            Directory.Delete(directory, recursive: true);
        }
    }

    [Fact]
    public async Task WorkerAuthorizationDenialRetainsClaimAndRetries()
    {
        var state = new InMemoryFormSubmissionState();
        var submitter = await AcceptingAsync(state: state);
        using var body = JsonDocument.Parse("""{"name":"Ada"}""");
        await submitter.Engine.SubmitAsync(new(submitter.Definition.Id, body, "worker-gate-op"));
        var sink = new WorkerAuthorizationSink();
        sink.DenyWorker = true;
        var worker = await Harness.CreateAsync(state: state, definitionFactory: Targeted, submitGates: Port(new Decider()),
            recordTypePolicies: new FormOnlyReader(), projectionSink: sink,
            options: new FormEngineOptions { AcceptedCommandWorkerId = Worker }, actorId: "sys.forms-recovery");

        await worker.Engine.RecoverProjectionsAsync(10);

        // Consumer oracle: literal worker identity, no effects, Claimed with no refusal and one pending row.
        // The public sink contract throws worker authorization failures, keeping the command retryable.
        Assert.Equal("sys.forms-worker", Assert.Single(sink.WorkerAttempts).WorkerId);
        Assert.Empty(sink.Records.Records);
        var claimed = Assert.Single(state.Commands.Values).Command;
        Assert.Equal(FormAcceptedCommandState.Claimed, claimed.State);
        Assert.Equal("sys.forms-worker", claimed.StateActorId);
        Assert.Null(claimed.RefusalCode);
        AssertClaimEvidence(claimed);
        Assert.Empty(sink.Records.Executions);
        Assert.Single(state.Pending);

        // Consumer oracle: literal one effect, two attempts, Completed and no pending row after retry.
        sink.DenyWorker = false;
        await worker.Engine.RecoverProjectionsAsync(10);
        Assert.Single(sink.Records.Records);
        Assert.Equal(2, sink.WorkerAttempts.Count);
        Assert.Single(sink.Records.Executions);
        Assert.Equal(FormAcceptedCommandState.Completed, Assert.Single(state.Commands.Values).Command.State);
        Assert.Empty(state.Pending);
    }

    // Scheduling fixture only: commit a production revocation after lease, before the real production claim.
    private sealed class RevokeBeforeClaimStore(IFormSubmissionTransactionStore inner, DateTimeOffset revocationAt)
        : IFormSubmissionTransactionStore, IFormAcceptedCommandStore
    {
        private IFormAcceptedCommandStore Commands => (IFormAcceptedCommandStore)inner;
        internal int ClaimCalls { get; private set; }
        public ValueTask<IFormSubmissionTransactionScope> BeginTransactionAsync(CancellationToken cancellationToken = default) => inner.BeginTransactionAsync(cancellationToken);
        public ValueTask<FormSubmissionCommitResult> CommitAsync(FormSubmissionCommit commit, CancellationToken cancellationToken = default) => inner.CommitAsync(commit, cancellationToken);
        public ValueTask<FormSubmissionRecord?> GetAsync(TenantId tenant, EntityId instanceId, CancellationToken cancellationToken = default) => inner.GetAsync(tenant, instanceId, cancellationToken);
        public ValueTask<IReadOnlyList<FormProjectionEnvelope>> LeasePendingAsync(int maximum, CancellationToken cancellationToken = default) => inner.LeasePendingAsync(maximum, cancellationToken);
        public ValueTask<IReadOnlyList<FormProjectionEnvelope>> LeasePendingAsync(int maximum, FormProjectionLeaseKinds kinds, CancellationToken cancellationToken = default) => Commands.LeasePendingAsync(maximum, kinds, cancellationToken);
        public ValueTask ReleaseProjectionLeaseAsync(string outboxId, CancellationToken cancellationToken = default) => inner.ReleaseProjectionLeaseAsync(outboxId, cancellationToken);
        public ValueTask CompleteProjectionAsync(string outboxId, IReadOnlyList<FormProjectionSkip> skips, CancellationToken cancellationToken = default) => inner.CompleteProjectionAsync(outboxId, skips, cancellationToken);
        public ValueTask RetryProjectionAsync(string outboxId, string stableErrorCode, CancellationToken cancellationToken = default) => inner.RetryProjectionAsync(outboxId, stableErrorCode, cancellationToken);
        public ValueTask<FormAcceptedRecordCommand?> GetAcceptedCommandAsync(TenantId tenant, string commandId, CancellationToken cancellationToken = default) => Commands.GetAcceptedCommandAsync(tenant, commandId, cancellationToken);
        public async ValueTask<FormAcceptedCommandTransition?> ClaimAcceptedCommandAsync(string commandId, string workerId, DateTimeOffset at, CancellationToken cancellationToken = default)
        {
            ClaimCalls++;
            Assert.Equal("sys.forms-worker", workerId);
            await ((IFormAcceptedCommandFenceStore)inner).RevokeAcceptedCommandAsync(Tenant, commandId,
                FormAcceptedCommandRevocationReason.Compromise, workerId, revocationAt, "host-fence-refusal"u8.ToArray(), cancellationToken);
            return await Commands.ClaimAcceptedCommandAsync(commandId, workerId, at, cancellationToken);
        }
        public ValueTask<FormAcceptedCommandTransition?> CancelAcceptedCommandAsync(TenantId tenant, string commandId, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.CancelAcceptedCommandAsync(tenant, commandId, audit, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> RefuseAcceptedCommandAsync(string commandId, FormAcceptedCommandState expectedState, string refusalCode, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.RefuseAcceptedCommandAsync(commandId, expectedState, refusalCode, audit, cancellationToken);
        public ValueTask<FormProjectionEnvelope?> LeasePendingProjectionAsync(TenantId tenant, string outboxId, CancellationToken cancellationToken = default) => Commands.LeasePendingProjectionAsync(tenant, outboxId, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> RecordBindingFailureAsync(string commandId, string code, CancellationToken cancellationToken = default) => Commands.RecordBindingFailureAsync(commandId, code, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> RecordFenceLookupFailureAsync(string commandId, string code, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.RecordFenceLookupFailureAsync(commandId, code, audit, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> QuarantineAcceptedCommandAsync(string commandId, string code, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.QuarantineAcceptedCommandAsync(commandId, code, audit, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> AbandonQuarantinedCommandAsync(TenantId tenant, string commandId, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.AbandonQuarantinedCommandAsync(tenant, commandId, audit, cancellationToken);
        public ValueTask<FormAcceptedCommandTransition?> ResolveQuarantinedCommandAsync(TenantId tenant, string commandId, Harborline.Kernel.Core.KernelAuditEvidence audit, CancellationToken cancellationToken = default) => Commands.ResolveQuarantinedCommandAsync(tenant, commandId, audit, cancellationToken);

    }

    private static void AssertClaimEvidence(FormAcceptedRecordCommand command)
    {
        Assert.Equal("sys.forms-worker", command.StateActorId);
        Assert.Equal(DateTimeOffset.Parse("2026-08-08T12:00:00Z", System.Globalization.CultureInfo.InvariantCulture), command.StateChangedAt);
        Assert.Equal(ExpectedAcceptanceSnapshot(), command.AcceptanceSnapshot.ToArray());
        Assert.False(string.IsNullOrWhiteSpace(command.AcceptanceAuditId));
    }

    // Literal grammar/decision oracle (ADR-0068, AuthoritySnapshotEncoding's public grammar), not Encode output.
    private static byte[] ExpectedAcceptanceSnapshot() =>
        """{"tenant":"tenant-engine","principal":"alice","version":2,"steps":[{"ordinal":1,"stage":"act","facts":["kind:Gate","act:forms:submit-gate","target:form/inspection@1.0.0","principal:alice","tenant:tenant-engine","at:2026-08-08T12:00:00.0000000\u002B00:00"]},{"ordinal":2,"stage":"effective-roles","facts":["roles:none","deciding:grant:fixture@1"]},{"ordinal":3,"stage":"standings","facts":["standings:none"]},{"ordinal":4,"stage":"verdict","facts":["verdict:allowed","refusal:None","version:2"]}]}"""u8.ToArray();

    // Worker authorization can fail independently after the real built-in fence validates the claim.
    private sealed class WorkerAuthorizationSink : IFormProjectionSink, IFormAcceptedRecordBodies
    {
        internal RecordsSink Records { get; } = new();
        internal bool DenyWorker { get; set; }
        internal List<FormAcceptedCommandDelivery> WorkerAttempts { get; } = [];
        public bool ExecutesAcceptedCommands => true;
        public ValueTask<FormProjectionDeliveryResult> DeliverAsync(FormProjectionEnvelope envelope, CancellationToken cancellationToken = default) =>
            Records.DeliverAsync(envelope, cancellationToken);
        public ValueTask<FormProjectionDeliveryResult> DeliverAcceptedAsync(FormAcceptedCommandDelivery delivery, CancellationToken cancellationToken = default)
        {
            WorkerAttempts.Add(delivery);
            if (DenyWorker) throw new UnauthorizedAccessException("Worker authorization denied.");
            return Records.DeliverAcceptedAsync(delivery, cancellationToken);
        }
        public ValueTask<FormAcceptedRecordBodyDigest> DigestAsync(FormAcceptedRecordBodyRequest request, CancellationToken cancellationToken = default) =>
            Records.DigestAsync(request, cancellationToken);

    }
}
