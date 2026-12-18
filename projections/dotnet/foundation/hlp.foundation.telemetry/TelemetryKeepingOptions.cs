namespace Harborline.Foundation.Telemetry;

/// <summary>
/// The host-supplied bounds of the telemetry channel. Retention and storage budget have no default: DES-0013 open
/// ruling 4 holds their values (researched in R-0212), so a host must set both and startup fails without them.
/// </summary>
public sealed class TelemetryKeepingOptions
{
    /// <summary>How long a sample is kept. Required and positive.</summary>
    public TimeSpan? Retention { get; set; }

    /// <summary>The most bytes the store may hold. Required and positive. How an adapter counts its bytes is its own.</summary>
    public long? StorageBudgetBytes { get; set; }

    /// <summary>
    /// How many samples may wait between a caller and the store before further samples are dropped and counted.
    /// Defaults to 2048, the OpenTelemetry SDK batch processor's default <c>maxQueueSize</c>.
    /// </summary>
    public int HandOffCapacity { get; set; } = 2048;

    /// <summary>Throws <see cref="InvalidOperationException"/> naming every option that is missing or not positive.</summary>
    public void Validate()
    {
        var problems = new List<string>();
        if (Retention is not { } retention) problems.Add($"{nameof(Retention)} is not set");
        else if (retention <= TimeSpan.Zero) problems.Add($"{nameof(Retention)} must be positive (was {retention})");

        if (StorageBudgetBytes is not { } budget) problems.Add($"{nameof(StorageBudgetBytes)} is not set");
        else if (budget <= 0) problems.Add($"{nameof(StorageBudgetBytes)} must be positive (was {budget})");

        if (HandOffCapacity <= 0) problems.Add($"{nameof(HandOffCapacity)} must be positive (was {HandOffCapacity})");

        if (problems.Count > 0)
        {
            throw new InvalidOperationException(
                $"Telemetry keeping options are invalid: {string.Join("; ", problems)}. The host must supply retention and storage budget; there is no default until DES-0013 open ruling 4 is decided.");
        }
    }
}
