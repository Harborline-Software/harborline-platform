using System.Buffers.Binary;
using System.Security.Cryptography;
using System.Text.Json;
using Harborline.Blocks.Workflow.Durable;
using Xunit;
using static Harborline.Blocks.Workflow.Tests.FileJournalWorkflowStoreTests;

namespace Harborline.Blocks.Workflow.Tests;

public sealed class WorkflowHistoryFeedTests
{
    private static async Task<WorkflowHistoryPage> Read(IWorkflowStore store, string tenant = "a",
        string? after = null, string? through = null, int limit = 1)
        => Assert.IsType<WorkflowHistoryPage>(await store.ReadHistoryAsync(tenant, limit, after, through));

    [Fact]
    public async Task Restart_and_torn_tail_preserve_replay_and_live_ranges()
    {
        using var fixture = new JournalFixture();
        string boundary, checkpoint, empty;
        using (var store = fixture.Open())
        {
            empty = (await Read(store)).Boundary;
            await CreateInstanceAsync(store, "one", "a");
            await CreateInstanceAsync(store, "other", "b");
            await CreateInstanceAsync(store, "two", "a");
            var page = await Read(store);
            Assert.False(page.AtBoundary);
            Assert.False(page.PrefixRemoved);
            var first = Assert.Single(page.Entries);
            Assert.Equal("one", first.Fact.InstanceId);
            Assert.Equal("WorkflowStarted", first.Fact.EventType);
            checkpoint = page.NextPosition;
            Assert.Equal(first.Position, checkpoint);
            boundary = page.Boundary;
            await CreateInstanceAsync(store, "three", "a");
        }
        using (var file = File.Open(fixture.JournalPath, FileMode.Append))
            file.Write([1, 2, 3]);
        using var reopened = fixture.Open();
        await CreateInstanceAsync(reopened, "four", "a");
        var none = await Read(reopened, through: empty);
        Assert.True(none.AtBoundary);
        Assert.Empty(none.Entries);
        Assert.Equal(empty, none.NextPosition);
        var replay = await Read(reopened, after: checkpoint, through: boundary);
        Assert.True(replay.AtBoundary);
        Assert.Equal("two", Assert.Single(replay.Entries).Fact.InstanceId);
        var live = await Read(reopened, after: replay.NextPosition, limit: 2);
        Assert.Equal(["three", "four"], live.Entries.Select(e => e.Fact.InstanceId));
        Assert.False(live.PrefixRemoved);
        Assert.Empty((await Read(reopened, after: live.NextPosition)).Entries);
        Assert.IsType<WorkflowHistoryInvalidPosition>(await reopened.ReadHistoryAsync("b", 1, checkpoint));
        Assert.IsType<WorkflowHistoryInvalidPosition>(await reopened.ReadHistoryAsync("a", 1, through: "sqlite:1"));
        Assert.IsType<WorkflowHistoryInvalidPosition>(await reopened.ReadHistoryAsync("a", 1, boundary, checkpoint));
        using var second = new JournalFixture();
        using var other = second.Open();
        Assert.IsType<WorkflowHistoryInvalidPosition>(await other.ReadHistoryAsync("a", 1, through: empty));
    }

    [Fact]
    public async Task Concurrent_runs_keep_every_commit_in_sequence_for_each_tenant()
    {
        using var fixture = new JournalFixture();
        using var store = fixture.Open();
        var start = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var writers = Task.WhenAll(Enumerable.Range(0, 24).Select(async i =>
        {
            await start.Task;
            var id = $"run-{i}";
            await CreateInstanceAsync(store, id, i % 2 == 0 ? "a" : "b");
            await store.AdvanceAsync(new WorkflowStepKey(id, 0, "decide"), null, "{}", "Outcome", "{}", "done", WorkflowStatus.Completed);
        }));
        async Task Drain(string tenant, int parity)
        {
            var entries = new List<WorkflowHistoryEntry>();
            string? checkpoint = null;
            while (true)
            {
                var finished = writers.IsCompleted;
                var page = await Read(store, tenant, checkpoint, limit: 3);
                Assert.InRange(page.Entries.Count, 0, 3);
                Assert.False(page.PrefixRemoved);
                entries.AddRange(page.Entries);
                checkpoint = page.NextPosition;
                if (finished && page.AtBoundary) break;
                await Task.Yield();
            }
            Assert.Equal(24, entries.Count);
            Assert.All(entries, e => Assert.Equal(tenant, e.TenantId));
            Assert.Equal(24, entries.Select(e => e.Position).Distinct().Count());
            for (var i = parity; i < 24; i += 2)
                Assert.Equal(new long[] { 1, 2 }, entries.Where(e => e.Fact.InstanceId == $"run-{i}").Select(e => e.Fact.Seq));
        }
        var readers = Task.WhenAll(Drain("a", 0), Drain("b", 1));
        start.SetResult();
        await Task.WhenAll(writers, readers).WaitAsync(TimeSpan.FromSeconds(30));
    }

    [Fact]
    public async Task Checkpoint_at_a_committed_advance_survives_restart()
    {
        using var fixture = new JournalFixture();
        string checkpoint;
        using (var store = fixture.Open())
        {
            await CreateInstanceAsync(store, "one", "a");
            await store.AdvanceAsync(new WorkflowStepKey("one", 0, "decide"), null, "{}", "Decision", "{}", "done", WorkflowStatus.Completed);
            await CreateInstanceAsync(store, "other", "b");
            var before = await Read(store, limit: 2);
            Assert.Equal(new long[] { 1, 2 }, before.Entries.Select(entry => entry.Fact.Seq));
            checkpoint = before.NextPosition;
            await CreateInstanceAsync(store, "two", "a");
        }

        using var reopened = fixture.Open();
        var next = Assert.Single((await Read(reopened, after: checkpoint)).Entries);
        Assert.Equal("a", next.TenantId);
        Assert.Equal("two", next.Fact.InstanceId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(" ")]
    [InlineData("other-run")]
    public void Journal_fact_binding_requires_the_enclosing_instance(string? factInstance)
    {
        FileJournalWorkflowStore.RequireEventInstance("run", "run");
        Assert.Throws<InvalidDataException>(() => FileJournalWorkflowStore.RequireEventInstance("run", factInstance));
    }

    [Fact]
    public async Task Park_and_migration_facts_keep_their_live_positions_after_reopen()
    {
        using var fixture = new JournalFixture();
        string checkpoint;
        WorkflowHistoryPage live;
        using (var store = fixture.Open())
        {
            await CreateInstanceAsync(store, "run", "a");
            checkpoint = (await Read(store)).NextPosition;
            await store.ParkAsync("run", "waiting", "{}");
            var parked = Assert.IsType<WorkflowInstanceRecord>(await store.LoadAsync("run"));
            await store.MigrateAsync(parked, "2.0.0", "resume", """{"map":{"waiting":"resume"}}""");
            live = await Read(store, after: checkpoint, limit: 2);
            Assert.Equal(["Parked", "Migrated"], live.Entries.Select(entry => entry.Fact.EventType));
            Assert.Equal(new long[] { 2, 3 }, live.Entries.Select(entry => entry.Fact.Seq));
        }

        using var reopened = fixture.Open();
        var replay = await Read(reopened, after: checkpoint, through: live.Boundary, limit: 2);
        Assert.True(replay.AtBoundary);
        Assert.Equal(live.Entries.Select(entry => entry.Position), replay.Entries.Select(entry => entry.Position));
        Assert.Equal(["Parked", "Migrated"], replay.Entries.Select(entry => entry.Fact.EventType));
        Assert.All(replay.Entries, entry => Assert.Equal("run", entry.Fact.InstanceId));
    }

    [Fact]
    public async Task Staging_failure_never_advances_the_checkpoint()
    {
        using var fixture = new JournalFixture();
        using var store = fixture.Open();
        await CreateInstanceAsync(store, "one", "a");
        var first = await Read(store);
        Assert.Single(first.Entries).Fact.Seq = 99;
        var effect = new WorkflowEffect((_, _) => throw new InvalidOperationException("rollback"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => store.AdvanceAsync(new WorkflowStepKey("one", 0, "decide"),
            effect, "{}", "Outcome", "{}", "done", WorkflowStatus.Completed));
        Assert.Empty((await Read(store, after: first.NextPosition)).Entries);
        Assert.Equal(1, Assert.Single((await Read(store)).Entries).Fact.Seq);
        await Assert.ThrowsAsync<ArgumentException>(() => store.ReadHistoryAsync(" ", 1));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => store.ReadHistoryAsync("a", 1, ct: new CancellationToken(true)));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => store.ReadHistoryAsync("a", 0));
        await Assert.ThrowsAsync<ArgumentOutOfRangeException>(() => store.ReadHistoryAsync("a", 1025));
    }

    [Fact]
    public async Task Removal_is_visible_to_fresh_and_checkpointed_readers()
    {
        var retention = new ExpiringStore();
        IWorkflowStore store = retention;
        var original = await Read(store);
        Assert.False(original.PrefixRemoved);
        Assert.Equal("one", Assert.Single(original.Entries).Fact.InstanceId);
        retention.RemoveFirstTwo();
        var gap = Assert.IsType<WorkflowHistoryGap>(await store.ReadHistoryAsync("a", 1, original.NextPosition));
        Assert.Equal("two", gap.OldestPosition);
        var fresh = await Read(store);
        Assert.True(fresh.PrefixRemoved);
        Assert.Equal("two", fresh.OldestPosition);
        Assert.Equal("three", Assert.Single(fresh.Entries).Fact.InstanceId);
        Assert.Equal("three", Assert.Single((await Read(store, after: gap.OldestPosition)).Entries).Fact.InstanceId);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData(" \t")]
    public async Task Invalid_tenant_leaves_no_frame_and_allows_retry(string? tenant)
    {
        using var fixture = new JournalFixture();
        using (var store = fixture.Open())
        {
            await Assert.ThrowsAsync<ArgumentException>(() => CreateInstanceAsync(store, "run", tenant!));
            Assert.Equal(0, new FileInfo(fixture.JournalPath).Length);
            Assert.Null(await store.LoadAsync("run"));
            await CreateInstanceAsync(store, "run", "a");
        }

        using var reopened = fixture.Open();
        Assert.Equal("run", Assert.Single((await Read(reopened)).Entries).Fact.InstanceId);
    }

    [Theory]
    [InlineData(1, null)]
    [InlineData(1, " ")]
    [InlineData(2, null)]
    [InlineData(2, " ")]
    public void Recovery_refuses_invalid_tenant_without_truncating_the_journal(int version, string? tenant)
    {
        using var fixture = new JournalFixture();
        const string instant = "2001-02-03T04:05:06.0000000+00:00";
        var instance = new Dictionary<string, object>
        {
            ["Id"] = "run", ["DefinitionKey"] = "flow", ["DefinitionVersion"] = "1.0.0",
            ["CurrentStep"] = "A", ["Iteration"] = 0, ["Status"] = 0, ["StateJson"] = "{}",
            ["CreatedAt"] = instant, ["UpdatedAt"] = instant,
        };
        if (tenant is not null) instance["TenantId"] = tenant;
        var fact = new { InstanceId = "run", Seq = 1, Step = "A", EventType = "WorkflowStarted", DataJson = "{}", At = instant };
        // Use the original creation layouts so the new admission check cannot affect the fixture.
        var payload = version == 1 ? JsonSerializer.SerializeToUtf8Bytes(instance)
            : JsonSerializer.SerializeToUtf8Bytes(new { Instance = instance, Event = fact });
        byte[] header = [0x48, 0x4c, 0x57, 0x4a, (byte)version, 1, 0, 0, 0, 0, 0, 0];
        BinaryPrimitives.WriteInt32LittleEndian(header.AsSpan(8), payload.Length);
        byte[] frame = [.. header, .. SHA256.HashData(header), .. payload, .. SHA256.HashData(header.Concat(payload).ToArray())];
        File.WriteAllBytes(fixture.JournalPath, frame);

        var error = Assert.Throws<InvalidDataException>(() => { using var store = fixture.Open(); });
        Assert.Contains("tenant", error.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(frame, File.ReadAllBytes(fixture.JournalPath));
    }

    private sealed class ExpiringStore : IWorkflowStore
    {
        private readonly string[] ids = ["one", "two", "three"];
        private int removed;
        public void RemoveFirstTwo() => removed = 2;
        public Task<WorkflowHistoryRead> ReadHistoryAsync(string tenantId, int limit, string? after = null,
            string? through = null, CancellationToken ct = default)
        {
            var oldest = removed == 0 ? "origin" : ids[removed - 1];
            var start = after is null ? removed : Array.IndexOf(ids, after) + 1;
            if (start < removed) return Task.FromResult<WorkflowHistoryRead>(new WorkflowHistoryGap(oldest));
            var entries = ids.Skip(start).Take(limit).Select(id => new WorkflowHistoryEntry(tenantId,
                new WorkflowEventRecord { InstanceId = id, Seq = 1, Step = "decide", EventType = "WorkflowStarted" }, id)).ToArray();
            return Task.FromResult<WorkflowHistoryRead>(new WorkflowHistoryPage(entries,
                entries.LastOrDefault()?.Position ?? oldest, ids[^1], start + entries.Length == ids.Length, removed > 0, oldest));
        }

        public Task<WorkflowInstanceRecord?> LoadAsync(string instanceId, CancellationToken ct = default) => throw new NotSupportedException();
        public Task CreateInstanceAsync(WorkflowInstanceRecord instance, CancellationToken ct = default) => throw new NotSupportedException();
        public Task<WorkflowStepIdempotencyRecord?> FindStepResultAsync(WorkflowStepKey key, CancellationToken ct = default) => throw new NotSupportedException();
        public Task AdvanceAsync(WorkflowStepKey key, WorkflowEffect? effect, string resultJson, string eventType,
            string eventDataJson, string nextStep, WorkflowStatus nextStatus, CancellationToken ct = default) => throw new NotSupportedException();
        public Task ParkAsync(string instanceId, string step, string reasonJson, int iteration = 0, CancellationToken ct = default) => throw new NotSupportedException();
    }
}
