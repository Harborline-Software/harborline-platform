using System.Threading.Channels;

namespace Harborline.Foundation.Telemetry;

/// <summary>
/// The caller-facing side of the telemetry channel (ADR-0191 decision 2). <see cref="Keep"/> hands a sample to a
/// bounded queue and returns at once; one background reader appends queued samples to the store. A sample is dropped
/// and counted in <see cref="DroppedSamples"/> when the queue is full, when the store answers anything but
/// <see cref="TelemetryAppendResult.Stored"/> or throws, or when the keeper is disposed. No store failure or stall
/// reaches the caller. Reads and prunes measure retention from the keeper's clock, so a read never returns a sample
/// past retention, even before the next prune.
/// </summary>
public sealed class TelemetryKeeper : IAsyncDisposable
{
    private readonly ITelemetryStore _store;
    private readonly TimeSpan _retention;
    private readonly TimeProvider _clock;
    private readonly Channel<TelemetrySample> _handOff;
    private readonly Task _pump;
    private long _dropped;

    /// <summary>Starts a keeper over <paramref name="store"/>. Fails at once when <paramref name="options"/> do not validate.</summary>
    /// <param name="store">The telemetry channel's own store.</param>
    /// <param name="options">The host-supplied bounds; see <see cref="TelemetryKeepingOptions.Validate"/>.</param>
    /// <param name="timeProvider">The clock retention is measured from; the system clock when omitted.</param>
    public TelemetryKeeper(ITelemetryStore store, TelemetryKeepingOptions options, TimeProvider? timeProvider = null)
    {
        ArgumentNullException.ThrowIfNull(store);
        ArgumentNullException.ThrowIfNull(options);
        options.Validate();
        _store = store;
        _retention = options.Retention!.Value;
        _clock = timeProvider ?? TimeProvider.System;
        _handOff = Channel.CreateBounded<TelemetrySample>(new BoundedChannelOptions(options.HandOffCapacity)
        {
            SingleReader = true,
            FullMode = BoundedChannelFullMode.Wait,
        });
        _pump = Task.Run(PumpAsync);
    }

    /// <summary>How many samples were dropped since the keeper started.</summary>
    public long DroppedSamples => Interlocked.Read(ref _dropped);

    /// <summary>
    /// Hands <paramref name="sample"/> to the store without waiting for it. Returns false, and counts a drop, when the
    /// queue is full or the keeper is disposed; a later store failure is counted the same way.
    /// </summary>
    public bool Keep(TelemetrySample sample)
    {
        ArgumentNullException.ThrowIfNull(sample);
        if (_handOff.Writer.TryWrite(sample)) return true;
        Interlocked.Increment(ref _dropped);
        return false;
    }

    /// <summary>
    /// Returns one signal's samples for one tenant in the window <paramref name="since"/> to <paramref name="until"/>,
    /// with the window's start raised to the retention cutoff. Samples that expire during the read are omitted.
    /// </summary>
    public async ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default)
    {
        var cutoff = Cutoff();
        var windowStart = since > cutoff ? since : cutoff;
        var samples = await _store.ReadAsync(signal, tenantId, windowStart, until, cancellationToken).ConfigureAwait(false);
        var completionCutoff = Cutoff();
        return completionCutoff > windowStart
            ? samples.Where(sample => sample.Timestamp >= completionCutoff).ToArray()
            : samples;
    }

    /// <summary>Removes every sample older than the retention window and returns how many were removed.</summary>
    public ValueTask<int> PruneAsync(CancellationToken cancellationToken = default)
        => _store.PruneAsync(Cutoff(), cancellationToken);

    /// <summary>
    /// Stops taking samples and waits until those already queued have reached the store. A store that never completes
    /// an append holds this wait; it never holds <see cref="Keep"/>.
    /// </summary>
    public async ValueTask DisposeAsync()
    {
        _handOff.Writer.TryComplete();
        await _pump.ConfigureAwait(false);
    }

    private DateTimeOffset Cutoff()
    {
        var now = _clock.GetUtcNow();
        return now - DateTimeOffset.MinValue < _retention ? DateTimeOffset.MinValue : now - _retention;
    }

    private async Task PumpAsync()
    {
        await foreach (var sample in _handOff.Reader.ReadAllAsync().ConfigureAwait(false))
        {
            TelemetryAppendResult result;
            try
            {
                result = await _store.AppendAsync(sample).ConfigureAwait(false);
            }
            catch (Exception)
            {
                result = TelemetryAppendResult.Unavailable;
            }

            if (result != TelemetryAppendResult.Stored) Interlocked.Increment(ref _dropped);
        }
    }
}
