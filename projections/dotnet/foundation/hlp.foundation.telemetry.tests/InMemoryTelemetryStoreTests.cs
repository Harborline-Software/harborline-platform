using Xunit;
using static Harborline.Foundation.Telemetry.Tests.Samples;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>The in-memory reference store passes the published adapter contract (acceptance 7).</summary>
public sealed class InMemoryTelemetryStoreContractTests : TelemetryStoreContractTests
{
    protected override ITelemetryStore CreateStore(TelemetryKeepingOptions options) => new InMemoryTelemetryStore(options);
}

/// <summary>
/// The contract with a fill budget an adapter may choose: 90,000 fixture samples of 59 bytes each ("refusals" 8,
/// "tenant-a" 8, "stage" 5, "submit" 6, "code" 4, "rule.refused" 12, plus 16). The fill tests store one sample a second
/// from the first, so this fill runs past the 86,400 seconds of one day.
/// </summary>
public sealed class InMemoryTelemetryStoreLargeFillContractTests : TelemetryStoreContractTests
{
    protected override long FillTestBudgetBytes => 90_000 * 59;

    protected override ITelemetryStore CreateStore(TelemetryKeepingOptions options) => new InMemoryTelemetryStore(options);
}

/// <summary>
/// The in-memory store's own byte accounting. Expected sizes are literals worked from the size rule its documentation
/// states: the UTF-8 bytes of the signal, the tenant id and every attribute key and value, plus 16 bytes for the value
/// and the timestamp.
/// </summary>
public sealed class InMemoryTelemetryStoreTests
{
    [Fact]
    public async Task A_sample_counts_its_utf8_bytes_plus_sixteen_against_the_budget()
    {
        var store = new InMemoryTelemetryStore(Options());
        Assert.Equal(0, store.UsedBytes);

        await store.AppendAsync(Refusal(T0));
        Assert.Equal(RefusalSize, store.UsedBytes);

        // "tenant-é" is eight characters and nine UTF-8 bytes; no attributes.
        await store.AppendAsync(new TelemetrySample("refusals", "tenant-é", 1, T0));
        Assert.Equal(RefusalSize + 8 + 9 + 16, store.UsedBytes);
    }

    [Fact]
    public async Task A_write_that_lands_exactly_on_the_budget_is_kept_and_one_byte_over_is_full()
    {
        var exact = new InMemoryTelemetryStore(Options(budget: 2 * RefusalSize));
        Assert.Equal(TelemetryAppendResult.Stored, await exact.AppendAsync(Refusal(T0)));
        Assert.Equal(TelemetryAppendResult.Stored, await exact.AppendAsync(Refusal(T0.AddSeconds(1))));
        Assert.Equal(86, exact.UsedBytes);

        var under = new InMemoryTelemetryStore(Options(budget: 2 * RefusalSize - 1));
        Assert.Equal(TelemetryAppendResult.Stored, await under.AppendAsync(Refusal(T0)));
        Assert.Equal(TelemetryAppendResult.Full, await under.AppendAsync(Refusal(T0.AddSeconds(1))));
        Assert.Equal(43, under.UsedBytes);
    }

    [Fact]
    public async Task A_prune_gives_back_exactly_the_bytes_of_the_samples_it_removed()
    {
        var store = new InMemoryTelemetryStore(Options());
        await store.AppendAsync(Refusal(T0.AddDays(-2)));
        await store.AppendAsync(new TelemetrySample("refusals", "tenant-é", 1, T0));

        Assert.Equal(1, await store.PruneAsync(T0.AddDays(-1)));
        Assert.Equal(33, store.UsedBytes);
    }

    [Fact]
    public void The_store_refuses_options_without_a_budget_or_a_retention()
    {
        var error = Assert.Throws<InvalidOperationException>(() => new InMemoryTelemetryStore(new TelemetryKeepingOptions { Retention = TimeSpan.FromDays(1) }));
        Assert.Contains("StorageBudgetBytes", error.Message, StringComparison.Ordinal);
        Assert.Throws<ArgumentNullException>(() => new InMemoryTelemetryStore(null!));
    }

    [Fact]
    public async Task A_read_with_a_blank_signal_or_tenant_and_a_null_sample_are_refused()
    {
        var store = new InMemoryTelemetryStore(Options());
        await Assert.ThrowsAsync<ArgumentException>(async () => await store.ReadAsync("", "tenant-a", T0, T0.AddDays(1)));
        await Assert.ThrowsAsync<ArgumentException>(async () => await store.ReadAsync("refusals", "", T0, T0.AddDays(1)));
        await Assert.ThrowsAsync<ArgumentNullException>(async () => await store.AppendAsync(null!));
    }

    [Fact]
    public async Task A_cancelled_call_does_nothing()
    {
        var store = new InMemoryTelemetryStore(Options());
        await store.AppendAsync(Refusal(T0.AddDays(-2)));
        using var cancelled = new CancellationTokenSource();
        await cancelled.CancelAsync();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await store.AppendAsync(Refusal(T0), cancelled.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await store.ReadAsync("refusals", "tenant-a", T0.AddDays(-3), T0.AddDays(1), cancelled.Token));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () => await store.PruneAsync(T0, cancelled.Token));
        Assert.Equal(RefusalSize, store.UsedBytes);
        Assert.Single(await store.ReadAsync("refusals", "tenant-a", T0.AddDays(-3), T0.AddDays(1)));
    }
}
