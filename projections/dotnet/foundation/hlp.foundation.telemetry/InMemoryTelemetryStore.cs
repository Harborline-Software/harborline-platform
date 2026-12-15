using System.Text;

namespace Harborline.Foundation.Telemetry;

/// <summary>
/// The reference <see cref="ITelemetryStore"/>, held in process memory and lost on restart. A sample's size is the
/// UTF-8 bytes of its signal, its tenant id and every attribute key and value, plus 16 bytes for its value and
/// timestamp; an append that would take the total past <see cref="TelemetryKeepingOptions.StorageBudgetBytes"/>
/// answers <see cref="TelemetryAppendResult.Full"/>.
/// </summary>
public sealed class InMemoryTelemetryStore : ITelemetryStore
{
    private const int FixedBytes = sizeof(double) + sizeof(long);

    private readonly Lock _gate = new();
    private readonly List<Kept> _samples = [];
    private readonly long _budget;
    private long _used;

    /// <summary>Creates an empty store bounded by <paramref name="options"/>, which must pass validation.</summary>
    public InMemoryTelemetryStore(TelemetryKeepingOptions options)
    {
        ArgumentNullException.ThrowIfNull(options);
        options.Validate();
        _budget = options.StorageBudgetBytes!.Value;
    }

    /// <summary>The bytes the kept samples count against the budget.</summary>
    public long UsedBytes
    {
        get
        {
            lock (_gate) return _used;
        }
    }

    /// <inheritdoc />
    public ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(sample);
        cancellationToken.ThrowIfCancellationRequested();
        var size = SizeOf(sample);
        lock (_gate)
        {
            if (size > _budget - _used) return ValueTask.FromResult(TelemetryAppendResult.Full);
            _samples.Add(new Kept(sample, size));
            _used += size;
        }

        return ValueTask.FromResult(TelemetryAppendResult.Stored);
    }

    /// <inheritdoc />
    public ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(signal);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        cancellationToken.ThrowIfCancellationRequested();
        TelemetrySample[] read;
        lock (_gate)
        {
            read = _samples
                .Select(kept => kept.Sample)
                .Where(sample => string.Equals(sample.Signal, signal, StringComparison.Ordinal)
                    && string.Equals(sample.TenantId, tenantId, StringComparison.Ordinal)
                    && sample.Timestamp >= since
                    && sample.Timestamp < until)
                .OrderBy(sample => sample.Timestamp)
                .ToArray();
        }

        return ValueTask.FromResult<IReadOnlyList<TelemetrySample>>(read);
    }

    /// <inheritdoc />
    public ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        int removed;
        lock (_gate)
        {
            long freed = 0;
            removed = _samples.RemoveAll(kept =>
            {
                if (kept.Sample.Timestamp >= olderThan) return false;
                freed += kept.Size;
                return true;
            });
            _used -= freed;
        }

        return ValueTask.FromResult(removed);
    }

    private static long SizeOf(TelemetrySample sample)
    {
        long size = (long)FixedBytes + Encoding.UTF8.GetByteCount(sample.Signal) + Encoding.UTF8.GetByteCount(sample.TenantId);
        foreach (var attribute in sample.Attributes)
        {
            size += (long)Encoding.UTF8.GetByteCount(attribute.Key) + Encoding.UTF8.GetByteCount(attribute.Value);
        }

        return size;
    }

    private readonly record struct Kept(TelemetrySample Sample, long Size);
}
