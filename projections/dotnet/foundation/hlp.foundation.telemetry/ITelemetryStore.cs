namespace Harborline.Foundation.Telemetry;

/// <summary>What a store answered to one append.</summary>
public enum TelemetryAppendResult
{
    /// <summary>The sample is kept.</summary>
    Stored,

    /// <summary>Keeping the sample would pass the storage budget, so nothing of it was kept.</summary>
    Full,

    /// <summary>The store cannot take samples now, so nothing of it was kept.</summary>
    Unavailable,
}

/// <summary>
/// The telemetry channel's own bounded store (ADR-0191 decision 2, DES-0013 section 4). It is separate from Records
/// storage: an adapter shares no table, backup, sync or recovery path with Records. Every adapter passes the published
/// contract suite <c>TelemetryStoreContractTests</c>.
/// </summary>
public interface ITelemetryStore
{
    /// <summary>
    /// Keeps <paramref name="sample"/>, or answers <see cref="TelemetryAppendResult.Full"/> and keeps nothing of it when
    /// it would pass the storage budget. Callers on a Records path never await this directly; they hand samples to a
    /// <see cref="TelemetryKeeper"/>.
    /// </summary>
    ValueTask<TelemetryAppendResult> AppendAsync(TelemetrySample sample, CancellationToken cancellationToken = default);

    /// <summary>
    /// Returns one signal's samples for one tenant with <paramref name="since"/> &lt;= timestamp &lt; <paramref name="until"/>,
    /// oldest first. Signal and tenant match by ordinal comparison.
    /// </summary>
    ValueTask<IReadOnlyList<TelemetrySample>> ReadAsync(string signal, string tenantId, DateTimeOffset since, DateTimeOffset until, CancellationToken cancellationToken = default);

    /// <summary>
    /// Removes every sample whose timestamp is earlier than <paramref name="olderThan"/>, gives back the budget they held,
    /// and returns how many were removed. A sample exactly at the cutoff is kept.
    /// </summary>
    ValueTask<int> PruneAsync(DateTimeOffset olderThan, CancellationToken cancellationToken = default);
}
