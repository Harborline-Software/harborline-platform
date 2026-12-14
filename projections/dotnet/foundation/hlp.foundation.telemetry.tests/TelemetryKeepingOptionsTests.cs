using Xunit;
using static Harborline.Foundation.Telemetry.Tests.Samples;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>
/// Acceptance 2: retention and storage budget are options the host must supply. Their defaults wait on DES-0013 open
/// ruling 4 (T-1254/retention-and-budget-defaults), so the module ships none, and the keeper refuses to start without
/// them. Expected option names are the literal names the slice and this module's interface spec give.
/// </summary>
public sealed class TelemetryKeepingOptionsTests
{
    private static readonly ITelemetryStore Store = new InMemoryTelemetryStore(Options());

    [Fact]
    public void The_module_ships_no_retention_or_budget_default()
    {
        var options = new TelemetryKeepingOptions();
        Assert.Null(options.Retention);
        Assert.Null(options.StorageBudgetBytes);
    }

    [Fact]
    public void A_keeper_without_a_retention_fails_at_startup_naming_the_retention()
    {
        var error = Assert.Throws<InvalidOperationException>(() => new TelemetryKeeper(Store, new TelemetryKeepingOptions { StorageBudgetBytes = 4096 }, TimeProvider.System));
        Assert.Contains("Retention", error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("StorageBudgetBytes", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_keeper_without_a_storage_budget_fails_at_startup_naming_the_budget()
    {
        var error = Assert.Throws<InvalidOperationException>(() => new TelemetryKeeper(Store, new TelemetryKeepingOptions { Retention = TimeSpan.FromDays(15) }, TimeProvider.System));
        Assert.Contains("StorageBudgetBytes", error.Message, StringComparison.Ordinal);
        Assert.DoesNotContain("Retention", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_keeper_with_neither_names_both()
    {
        var error = Assert.Throws<InvalidOperationException>(() => new TelemetryKeeper(Store, new TelemetryKeepingOptions(), TimeProvider.System));
        Assert.Contains("Retention", error.Message, StringComparison.Ordinal);
        Assert.Contains("StorageBudgetBytes", error.Message, StringComparison.Ordinal);

        // Each problem is its own clause of a semicolon-separated list, the form Microsoft.Extensions.Options gives
        // OptionsValidationException.Message ("a semicolon-separated list of the Failures").
        Assert.DoesNotContain(error.Message.Split(';'), clause =>
            clause.Contains("Retention", StringComparison.Ordinal) && clause.Contains("StorageBudgetBytes", StringComparison.Ordinal));
    }

    [Theory]
    [InlineData(0, 4096, 1, "Retention")]
    [InlineData(-1, 4096, 1, "Retention")]
    [InlineData(1, 0, 1, "StorageBudgetBytes")]
    [InlineData(1, -1, 1, "StorageBudgetBytes")]
    [InlineData(1, 4096, 0, "HandOffCapacity")]
    public void A_value_that_is_not_positive_is_refused_by_name(long retentionTicks, long budget, int capacity, string named)
    {
        var options = new TelemetryKeepingOptions { Retention = TimeSpan.FromTicks(retentionTicks), StorageBudgetBytes = budget, HandOffCapacity = capacity };
        var error = Assert.Throws<InvalidOperationException>(() => new TelemetryKeeper(Store, options, TimeProvider.System));
        Assert.Contains(named, error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_smallest_positive_values_are_accepted()
    {
        var options = new TelemetryKeepingOptions { Retention = TimeSpan.FromTicks(1), StorageBudgetBytes = 1, HandOffCapacity = 1 };
        options.Validate();
        await using var keeper = new TelemetryKeeper(Store, options, TimeProvider.System);
        Assert.Equal(0, keeper.DroppedSamples);
    }

    [Fact]
    public void The_hand_off_holds_2048_samples_unless_the_host_says_otherwise()
    {
        // The OpenTelemetry SDK specification's batch processor default maxQueueSize.
        Assert.Equal(2048, new TelemetryKeepingOptions().HandOffCapacity);
    }

    [Fact]
    public void A_keeper_needs_a_store_options_and_a_clock()
    {
        Assert.Throws<ArgumentNullException>(() => new TelemetryKeeper(null!, Options(), TimeProvider.System));
        Assert.Throws<ArgumentNullException>(() => new TelemetryKeeper(Store, null!, TimeProvider.System));
        Assert.Throws<ArgumentNullException>(() => new TelemetryKeeper(Store, Options(), null!));
    }
}
