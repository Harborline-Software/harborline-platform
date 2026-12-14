namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>A clock the test sets by hand.</summary>
internal sealed class TestClock(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = now;

    public override DateTimeOffset GetUtcNow() => Now;
}

/// <summary>Holds every append on a release signal the test controls, then passes it to the inner store.</summary>
internal sealed class GatedStore(ITelemetryStore inner) : ITelemetryStore
{
    public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public int Completed;

    public async ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default)
    {
        Entered.TrySetResult();
        await Release.Task.ConfigureAwait(false);
        var result = await inner.AppendAsync(sample, cancellationToken).ConfigureAwait(false);
        Interlocked.Increment(ref Completed);
        return result;
    }

    public ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
        => inner.ReadAsync(signal, tenantId, since, until, cancellationToken);

    public ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default)
        => inner.PruneAsync(olderThan, cancellationToken);
}

/// <summary>Holds a read until the test releases it, then reads the original window.</summary>
internal sealed class GatedReadStore(ITelemetryStore inner) : ITelemetryStore
{
    public TaskCompletionSource Entered { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public TaskCompletionSource Release { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

    public ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default)
        => inner.AppendAsync(sample, cancellationToken);

    public async ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(
        string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
    {
        Entered.TrySetResult();
        await Release.Task.WaitAsync(cancellationToken).ConfigureAwait(false);
        return await inner.ReadAsync(signal, tenantId, since, until, cancellationToken).ConfigureAwait(false);
    }

    public ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default)
        => inner.PruneAsync(olderThan, cancellationToken);
}

/// <summary>Records the window each read asks the inner store for.</summary>
internal sealed class WindowRecordingStore(ITelemetryStore inner) : ITelemetryStore
{
    public List<(DateTimeOffset Since, DateTimeOffset Until)> Reads { get; } = [];

    public ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default)
        => inner.AppendAsync(sample, cancellationToken);

    public ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(
        string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
    {
        Reads.Add((since, until));
        return inner.ReadAsync(signal, tenantId, since, until, cancellationToken);
    }

    public ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default)
        => inner.PruneAsync(olderThan, cancellationToken);
}

/// <summary>Fails the first <c>failures</c> appends in the way <c>mode</c> names, then passes appends to the inner store.</summary>
public sealed class FailingStore(ITelemetryStore inner, FailingStore.Mode mode, int failures = 1) : ITelemetryStore
{
    /// <summary>How the store fails.</summary>
    public enum Mode
    {
        ThrowsAsynchronously,
        ThrowsSynchronously,
        ReportsUnavailable,
        ReportsFull,
        ReportsUndefinedResult,
    }

    private int remaining = failures;

    public ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default)
    {
        if (Interlocked.Decrement(ref remaining) < 0) return inner.AppendAsync(sample, cancellationToken);
        return mode switch
        {
            Mode.ThrowsSynchronously => throw new InvalidOperationException("the telemetry database is locked"),
            Mode.ThrowsAsynchronously => ThrowLater(),
            Mode.ReportsUnavailable => ValueTask.FromResult(TelemetryAppendResult.Unavailable),
            Mode.ReportsFull => ValueTask.FromResult(TelemetryAppendResult.Full),
            _ => ValueTask.FromResult((TelemetryAppendResult)99),
        };

        static async ValueTask<TelemetryAppendResult> ThrowLater()
        {
            await Task.Yield();
            throw new IOException("disk unavailable");
        }
    }

    public ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
        => inner.ReadAsync(signal, tenantId, since, until, cancellationToken);

    public ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default)
        => inner.PruneAsync(olderThan, cancellationToken);
}

internal static class Samples
{
    public static readonly DateTimeOffset T0 = new(2026, 12, 1, 12, 0, 0, TimeSpan.Zero);

    public static readonly TimeSpan Patience = TimeSpan.FromSeconds(10);

    /// <summary>
    /// Signal "refusals" (8 UTF-8 bytes), tenant "tenant-a" (8), one attribute stage=submit (5 + 6), plus 8 bytes of
    /// value and 8 of timestamp: 43 bytes under the in-memory store's documented size rule.
    /// </summary>
    public const long RefusalSize = 43;

    public static TelemetrySample Refusal(DateTimeOffset at, double value = 1, string tenant = "tenant-a", string signal = "refusals")
        => new(signal, tenant, value, at, new Dictionary<string, string>(StringComparer.Ordinal) { ["stage"] = "submit" });

    public static TelemetryKeepingOptions Options(long budget = 1_000_000, TimeSpan? retention = null, int handOffCapacity = 2048)
        => new() { Retention = retention ?? TimeSpan.FromDays(7), StorageBudgetBytes = budget, HandOffCapacity = handOffCapacity };
}
