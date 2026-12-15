using Xunit;
using static Harborline.Foundation.Telemetry.Tests.Samples;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>
/// The keeper's write path never waits on the store or lets a store failure reach the caller, and its reads never
/// return a sample past retention (T-1254/telemetry-store acceptance 3 to 6; ADR-0191 decision 2). Each stall is a
/// <see cref="GatedStore"/> the test holds and releases itself; expected counts are literals from the scenario.
/// </summary>
public sealed class TelemetryKeeperTests
{
    [Fact]
    public async Task A_write_past_the_budget_is_dropped_and_counted_and_the_call_returns_without_waiting_on_the_store()
    {
        var full = new InMemoryTelemetryStore(Options(budget: 2 * RefusalSize));
        await full.AppendAsync(Refusal(T0));
        await full.AppendAsync(Refusal(T0.AddSeconds(1)));
        var gated = new GatedStore(full);
        var keeper = new TelemetryKeeper(gated, Options(budget: 2 * RefusalSize), TimeProvider.System);

        var accepted = await Task.Run(() => keeper.Keep(Refusal(T0.AddSeconds(2)))).WaitAsync(Patience);
        await gated.Entered.Task.WaitAsync(Patience);

        Assert.True(accepted);
        Assert.Equal(0, gated.Completed);
        Assert.Equal(0, keeper.DroppedSamples);

        gated.Release.SetResult();
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        Assert.Equal(1, keeper.DroppedSamples);
        Assert.Equal(2 * RefusalSize, full.UsedBytes);
        Assert.Equal(2, (await full.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1))).Count);
    }

    [Theory]
    [InlineData(FailingStore.Mode.ThrowsAsynchronously)]
    [InlineData(FailingStore.Mode.ThrowsSynchronously)]
    [InlineData(FailingStore.Mode.ReportsUnavailable)]
    [InlineData(FailingStore.Mode.ReportsFull)]
    [InlineData(FailingStore.Mode.ReportsUndefinedResult)]
    public async Task A_store_that_fails_has_its_sample_dropped_and_counted_and_the_next_sample_is_kept(FailingStore.Mode mode)
    {
        var inner = new InMemoryTelemetryStore(Options());
        var keeper = new TelemetryKeeper(new FailingStore(inner, mode), Options(), TimeProvider.System);

        Assert.True(keeper.Keep(Refusal(T0, value: 1)));
        Assert.True(keeper.Keep(Refusal(T0.AddSeconds(1), value: 2)));
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        Assert.Equal(1, keeper.DroppedSamples);
        Assert.Equal(2, Assert.Single(await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1))).Value);
    }

    [Fact]
    public async Task Every_failure_counts_once()
    {
        var inner = new InMemoryTelemetryStore(Options());
        var keeper = new TelemetryKeeper(new FailingStore(inner, FailingStore.Mode.ThrowsAsynchronously, failures: 3), Options(), TimeProvider.System);

        for (var n = 0; n < 5; n++) Assert.True(keeper.Keep(Refusal(T0.AddSeconds(n), value: n)));
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        Assert.Equal(3, keeper.DroppedSamples);
        Assert.Equal([3.0, 4.0], (await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1))).Select(sample => sample.Value));
    }

    [Fact]
    public async Task A_write_within_budget_to_a_stalled_store_returns_before_the_store_completes()
    {
        var inner = new InMemoryTelemetryStore(Options());
        var gated = new GatedStore(inner);
        var keeper = new TelemetryKeeper(gated, Options(), TimeProvider.System);

        var accepted = await Task.Run(() => keeper.Keep(Refusal(T0))).WaitAsync(Patience);
        await gated.Entered.Task.WaitAsync(Patience);

        Assert.True(accepted);
        Assert.Equal(0, gated.Completed);
        Assert.Empty(await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1)));

        gated.Release.SetResult();
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        Assert.Equal(1, gated.Completed);
        Assert.Equal(0, keeper.DroppedSamples);
        Assert.Single(await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1)));
    }

    [Fact]
    public async Task A_write_while_the_hand_off_is_full_is_dropped_and_counted_at_once()
    {
        var inner = new InMemoryTelemetryStore(Options());
        var gated = new GatedStore(inner);
        var keeper = new TelemetryKeeper(gated, Options(handOffCapacity: 1), TimeProvider.System);

        Assert.True(keeper.Keep(Refusal(T0, value: 1)));
        await gated.Entered.Task.WaitAsync(Patience);
        Assert.True(keeper.Keep(Refusal(T0.AddSeconds(1), value: 2)));

        Assert.False(keeper.Keep(Refusal(T0.AddSeconds(2), value: 3)));
        Assert.Equal(1, keeper.DroppedSamples);

        gated.Release.SetResult();
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        Assert.Equal(1, keeper.DroppedSamples);
        Assert.Equal([1.0, 2.0], (await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1))).Select(sample => sample.Value));
    }

    [Fact]
    public async Task A_write_after_the_keeper_is_disposed_is_dropped_and_counted()
    {
        var inner = new InMemoryTelemetryStore(Options());
        var keeper = new TelemetryKeeper(inner, Options(), TimeProvider.System);
        await keeper.DisposeAsync();

        Assert.False(keeper.Keep(Refusal(T0)));
        Assert.Equal(1, keeper.DroppedSamples);
        Assert.Empty(await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddMinutes(1)));
        await keeper.DisposeAsync();
    }

    [Fact]
    public async Task Every_sample_written_from_many_threads_is_either_kept_or_counted()
    {
        const int Writers = 4;
        const int PerWriter = 2_000;
        var inner = new InMemoryTelemetryStore(Options(budget: 1_000 * RefusalSize));
        var keeper = new TelemetryKeeper(inner, Options(budget: 1_000 * RefusalSize, handOffCapacity: 64), TimeProvider.System);

        await Task.WhenAll(Enumerable.Range(0, Writers).Select(writer => Task.Run(() =>
        {
            for (var n = 0; n < PerWriter; n++) keeper.Keep(Refusal(T0.AddMilliseconds(n), value: writer));
        }))).WaitAsync(Patience);
        await keeper.DisposeAsync().AsTask().WaitAsync(Patience);

        var kept = (await inner.ReadAsync("refusals", "tenant-a", T0, T0.AddDays(1))).Count;
        Assert.InRange(kept, 1, 1_000);
        Assert.Equal(Writers * PerWriter - kept, keeper.DroppedSamples);
    }

    [Fact]
    public async Task A_read_never_returns_a_sample_past_retention_even_before_the_next_prune()
    {
        var clock = new TestClock(T0);
        var inner = new InMemoryTelemetryStore(Options());
        await inner.AppendAsync(Refusal(T0.AddDays(-8), value: 1));
        await inner.AppendAsync(Refusal(T0.AddDays(-7), value: 2));
        await inner.AppendAsync(Refusal(T0.AddDays(-1), value: 3));
        var keeper = new TelemetryKeeper(inner, Options(retention: TimeSpan.FromDays(7)), clock);

        // Nothing has been pruned yet; the window starts 30 days back.
        Assert.Equal([2.0, 3.0], (await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0)).Select(sample => sample.Value));

        clock.Now = T0.AddDays(1);
        Assert.Equal([3.0], (await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0.AddDays(1))).Select(sample => sample.Value));
        Assert.Empty(await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0.AddDays(-6)));

        // A window that starts inside retention is left alone.
        Assert.Equal([3.0], (await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-1), T0)).Select(sample => sample.Value));
        Assert.Empty(await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-1).AddTicks(1), T0));

        // The store still holds all three until the keeper prunes.
        Assert.Equal(3, (await inner.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0)).Count);
        await keeper.DisposeAsync();
    }

    [Fact]
    public async Task A_read_filters_expired_samples_when_the_store_finishes()
    {
        var clock = new TestClock(T0);
        var inner = new InMemoryTelemetryStore(Options());
        await inner.AppendAsync(Refusal(T0.AddDays(-7), value: 1));
        await inner.AppendAsync(Refusal(T0.AddDays(-6), value: 2));
        await inner.AppendAsync(Refusal(T0.AddDays(-1), value: 3));
        var gated = new GatedReadStore(inner);
        await using var keeper = new TelemetryKeeper(gated, Options(retention: TimeSpan.FromDays(7)), clock);

        var read = keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0).AsTask();
        await gated.Entered.Task.WaitAsync(Patience);
        clock.Now = T0.AddDays(1);
        gated.Release.SetResult();

        Assert.Equal([2.0, 3.0], (await read.WaitAsync(Patience)).Select(sample => sample.Value));
    }

    [Fact]
    public async Task A_read_asks_the_store_only_from_the_retention_cutoff()
    {
        var recording = new WindowRecordingStore(new InMemoryTelemetryStore(Options()));
        await using var keeper = new TelemetryKeeper(recording, Options(retention: TimeSpan.FromDays(7)), new TestClock(T0));

        await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0);
        await keeper.ReadAsync("refusals", "tenant-a", T0.AddDays(-2), T0);

        // An expired sample is never asked for, so an adapter need not scan what the next prune removes.
        Assert.Equal([(T0.AddDays(-7), T0), (T0.AddDays(-2), T0)], recording.Reads);
    }

    [Fact]
    public async Task A_prune_removes_what_the_retention_window_has_passed_and_counts_it()
    {
        var clock = new TestClock(T0);
        var inner = new InMemoryTelemetryStore(Options());
        await inner.AppendAsync(Refusal(T0.AddDays(-8), value: 1));
        await inner.AppendAsync(Refusal(T0.AddDays(-7), value: 2));
        await inner.AppendAsync(Refusal(T0.AddDays(-1), value: 3));
        var keeper = new TelemetryKeeper(inner, Options(retention: TimeSpan.FromDays(7)), clock);

        Assert.Equal(1, await keeper.PruneAsync());
        Assert.Equal([2.0, 3.0], (await inner.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0)).Select(sample => sample.Value));

        clock.Now = T0.AddDays(1);
        Assert.Equal(1, await keeper.PruneAsync());
        Assert.Equal([3.0], (await inner.ReadAsync("refusals", "tenant-a", T0.AddDays(-30), T0)).Select(sample => sample.Value));
        await keeper.DisposeAsync();
    }

    [Fact]
    public async Task A_keeper_without_a_clock_measures_retention_from_the_system_clock()
    {
        var now = DateTimeOffset.UtcNow;
        var inner = new InMemoryTelemetryStore(Options());
        await inner.AppendAsync(Refusal(now.AddDays(-8), value: 1));
        await inner.AppendAsync(Refusal(now.AddDays(-1), value: 2));
        var keeper = new TelemetryKeeper(inner, Options(retention: TimeSpan.FromDays(7)), TimeProvider.System);

        Assert.Equal([2.0], (await keeper.ReadAsync("refusals", "tenant-a", now.AddDays(-30), now.AddDays(1))).Select(sample => sample.Value));
        Assert.Equal(1, await keeper.PruneAsync());
        await keeper.DisposeAsync();
    }

    [Fact]
    public async Task A_retention_longer_than_the_calendar_keeps_everything()
    {
        var inner = new InMemoryTelemetryStore(Options());
        await inner.AppendAsync(Refusal(DateTimeOffset.MinValue, value: 1));
        await inner.AppendAsync(Refusal(T0, value: 2));
        var keeper = new TelemetryKeeper(inner, Options(retention: TimeSpan.MaxValue), new TestClock(T0));

        Assert.Equal([1.0, 2.0], (await keeper.ReadAsync("refusals", "tenant-a", DateTimeOffset.MinValue, T0.AddDays(1))).Select(sample => sample.Value));
        Assert.Equal(0, await keeper.PruneAsync());
        await keeper.DisposeAsync();
    }

    [Fact]
    public async Task A_null_sample_is_refused()
    {
        await using var keeper = new TelemetryKeeper(new InMemoryTelemetryStore(Options()), Options(), TimeProvider.System);
        Assert.Throws<ArgumentNullException>(() => keeper.Keep(null!));
        Assert.Equal(0, keeper.DroppedSamples);
    }
}
