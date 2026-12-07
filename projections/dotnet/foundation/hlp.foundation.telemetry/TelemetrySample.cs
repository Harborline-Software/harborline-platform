using System.Collections.Frozen;

namespace Harborline.Foundation.Telemetry;

/// <summary>
/// One telemetry measurement: a named signal's value for one tenant at one instant, with optional string attributes.
/// A sample carries no Records content; it is the unit the separate telemetry channel keeps (ADR-0191 decision 2).
/// </summary>
public sealed class TelemetrySample
{
    /// <summary>Creates a sample. The attributes are copied, so later changes to the caller's dictionary do not reach it.</summary>
    /// <param name="signal">The signal name, for example <c>refusals</c>. Must not be blank.</param>
    /// <param name="tenantId">The tenant the measurement belongs to. Must not be blank.</param>
    /// <param name="value">The measured value.</param>
    /// <param name="timestamp">When the measurement was taken.</param>
    /// <param name="attributes">Optional dimensions, compared by ordinal key. No key or value may be null.</param>
    public TelemetrySample(string signal, string tenantId, double value, DateTimeOffset timestamp, IReadOnlyDictionary<string, string>? attributes = null)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(signal);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        if (attributes is not null)
        {
            foreach (var attribute in attributes)
            {
                if (attribute.Value is null) throw new ArgumentException($"Attribute '{attribute.Key}' has no value.", nameof(attributes));
            }
        }

        Signal = signal;
        TenantId = tenantId;
        Value = value;
        Timestamp = timestamp;
        Attributes = attributes is null ? FrozenDictionary<string, string>.Empty : attributes.ToFrozenDictionary(StringComparer.Ordinal);
    }

    /// <summary>The signal name.</summary>
    public string Signal { get; }

    /// <summary>The tenant the measurement belongs to.</summary>
    public string TenantId { get; }

    /// <summary>The measured value.</summary>
    public double Value { get; }

    /// <summary>When the measurement was taken.</summary>
    public DateTimeOffset Timestamp { get; }

    /// <summary>The sample's dimensions, keyed by ordinal comparison.</summary>
    public IReadOnlyDictionary<string, string> Attributes { get; }
}
