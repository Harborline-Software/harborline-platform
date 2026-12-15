using Xunit;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>
/// The contract every <see cref="ITelemetryStore"/> adapter passes (T-1254/telemetry-store acceptance 7). An adapter's
/// test project derives from this class and supplies <see cref="CreateStore"/>; the api runs it against its own
/// adapter (T-1255). Nothing here assumes how an adapter measures its bytes: the budget cases fill the store until it
/// answers <see cref="TelemetryAppendResult.Full"/> and check what was kept.
/// </summary>
public abstract class TelemetryStoreContractTests
{
    private static readonly DateTimeOffset T0 = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);

    /// <summary>The default budget for the fill and budget recovery tests.</summary>
    protected const long SmallBudgetBytes = 4096;

    /// <summary>
    /// A budget that fits at least one fixture sample and fills before the test's append limit.
    /// Override for adapters whose allocation overhead requires a different budget.
    /// </summary>
    protected virtual long FillTestBudgetBytes => SmallBudgetBytes;

    /// <summary>Creates an empty store bound to <paramref name="options"/>.</summary>
    protected abstract ITelemetryStore CreateStore(TelemetryKeepingOptions options);

    private ITelemetryStore Create(long budget = 1_000_000)
        => CreateStore(new TelemetryKeepingOptions { Retention = TimeSpan.FromDays(7), StorageBudgetBytes = budget });

    private static TelemetrySample Sample(DateTimeOffset at, string signal = "refusals", string tenant = "tenant-a", double value = 1)
        => new(signal, tenant, value, at, new Dictionary<string, string>(StringComparer.Ordinal) { ["stage"] = "submit", ["code"] = "rule.refused" });

    [Fact]
    public async Task An_appended_sample_reads_back_with_its_signal_tenant_attributes_value_and_timestamp()
    {
        var store = Create();
        Assert.Equal(TelemetryAppendResult.Stored, await store.AppendAsync(Sample(T0, value: 2.5)));

        var read = Assert.Single(await store.ReadAsync("refusals", "tenant-a", T0.AddMinutes(-1), T0.AddMinutes(1)));
        Assert.Equal("refusals", read.Signal);
        Assert.Equal("tenant-a", read.TenantId);
        Assert.Equal(2.5, read.Value);
        Assert.Equal(T0, read.Timestamp);
        Assert.Equal(2, read.Attributes.Count);
        Assert.Equal("submit", read.Attributes["stage"]);
        Assert.Equal("rule.refused", read.Attributes["code"]);
    }

    [Fact]
    public async Task A_read_returns_only_the_named_signal_for_the_named_tenant()
    {
        var store = Create();
        await store.AppendAsync(Sample(T0, value: 1));
        await store.AppendAsync(Sample(T0, tenant: "tenant-b", value: 2));
        await store.AppendAsync(Sample(T0, signal: "latency", value: 3));
        await store.AppendAsync(Sample(T0, tenant: "Tenant-A", value: 4));

        var read = Assert.Single(await store.ReadAsync("refusals", "tenant-a", T0.AddMinutes(-1), T0.AddMinutes(1)));
        Assert.Equal(1, read.Value);
        Assert.Empty(await store.ReadAsync("refusals", "tenant-c", T0.AddMinutes(-1), T0.AddMinutes(1)));
    }

    [Fact]
    public async Task A_read_window_includes_its_start_and_excludes_its_end()
    {
        var store = Create();
        await store.AppendAsync(Sample(T0.AddTicks(-1), value: 1));
        await store.AppendAsync(Sample(T0, value: 2));
        await store.AppendAsync(Sample(T0.AddMinutes(5).AddTicks(-1), value: 3));
        await store.AppendAsync(Sample(T0.AddMinutes(5), value: 4));

        var read = await store.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(5));
        Assert.Equal([2.0, 3.0], read.Select(sample => sample.Value));
        Assert.Empty(await store.ReadAsync("refusals", "tenant-a", T0, T0));
        Assert.Empty(await store.ReadAsync("refusals", "tenant-a", T0.AddMinutes(5), T0));
    }

    [Fact]
    public async Task A_read_returns_samples_oldest_first_whatever_order_they_were_appended_in()
    {
        var store = Create();
        await store.AppendAsync(Sample(T0.AddMinutes(2), value: 3));
        await store.AppendAsync(Sample(T0, value: 1));
        await store.AppendAsync(Sample(T0.AddMinutes(1), value: 2));

        var read = await store.ReadAsync("refusals", "tenant-a", T0.AddHours(-1), T0.AddHours(1));
        Assert.Equal([1.0, 2.0, 3.0], read.Select(sample => sample.Value));
    }

    [Fact]
    public async Task An_append_past_the_budget_answers_full_and_keeps_nothing_of_that_sample()
    {
        var store = Create(FillTestBudgetBytes);
        var stored = 0;
        TelemetryAppendResult result;
        do
        {
            result = await store.AppendAsync(Sample(T0.AddSeconds(stored), value: stored));
            if (result == TelemetryAppendResult.Stored) stored++;
        }
        while (result == TelemetryAppendResult.Stored && stored < 100_000);

        Assert.Equal(TelemetryAppendResult.Full, result);
        Assert.InRange(stored, 1, 99_999);
        var kept = await store.ReadAsync("refusals", "tenant-a", T0.AddDays(-1), T0.AddDays(2));
        Assert.Equal(stored, kept.Count);
        Assert.Equal(Enumerable.Range(0, stored).Select(n => (double)n), kept.Select(sample => sample.Value));
        Assert.Equal(TelemetryAppendResult.Full, await store.AppendAsync(Sample(T0.AddDays(1), value: -1)));
    }

    [Fact]
    public async Task A_prune_removes_samples_older_than_its_cutoff_keeps_one_at_the_cutoff_and_counts_what_it_removed()
    {
        var store = Create();
        await store.AppendAsync(Sample(T0.AddDays(-9), value: 1));
        await store.AppendAsync(Sample(T0.AddDays(-8), tenant: "tenant-b", value: 2));
        await store.AppendAsync(Sample(T0.AddDays(-7), value: 3));
        await store.AppendAsync(Sample(T0.AddDays(-1), value: 4));

        Assert.Equal(2, await store.PruneAsync(T0.AddDays(-7)));
        Assert.Equal([3.0, 4.0], (await store.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0)).Select(sample => sample.Value));
        Assert.Empty(await store.ReadAsync("refusals", "tenant-b", T0.AddDays(-30), T0));
        Assert.Equal(0, await store.PruneAsync(T0.AddDays(-7)));
    }

    [Fact]
    public async Task A_prune_returns_the_budget_its_samples_held()
    {
        var store = Create(FillTestBudgetBytes);
        var stored = 0;
        while (stored < 100_000 && await store.AppendAsync(Sample(T0.AddSeconds(stored))) == TelemetryAppendResult.Stored) stored++;
        // Every stored sample is older than the cutoff, however many the adapter's budget let in.
        var cutoff = T0.AddSeconds(stored);
        Assert.Equal(TelemetryAppendResult.Full, await store.AppendAsync(Sample(cutoff)));

        Assert.Equal(stored, await store.PruneAsync(cutoff));
        Assert.Equal(TelemetryAppendResult.Stored, await store.AppendAsync(Sample(cutoff, value: 7)));
        Assert.Equal(7, Assert.Single(await store.ReadAsync("refusals", "tenant-a", T0, cutoff.AddSeconds(1))).Value);
    }
}
