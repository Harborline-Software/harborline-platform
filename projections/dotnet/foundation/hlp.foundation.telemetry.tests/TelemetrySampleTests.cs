using Xunit;
using static Harborline.Foundation.Telemetry.Tests.Samples;

namespace Harborline.Foundation.Telemetry.Tests;

/// <summary>A sample names its signal and tenant and owns a copy of its attributes.</summary>
public sealed class TelemetrySampleTests
{
    [Theory]
    [InlineData("", "tenant-a")]
    [InlineData(" ", "tenant-a")]
    [InlineData("refusals", "")]
    [InlineData("refusals", "\t")]
    public void A_sample_needs_a_signal_and_a_tenant(string signal, string tenant)
        => Assert.ThrowsAny<ArgumentException>(() => new TelemetrySample(signal, tenant, 1, T0));

    [Fact]
    public void An_attribute_without_a_value_is_refused()
    {
        var error = Assert.Throws<ArgumentException>(() => new TelemetrySample("refusals", "tenant-a", 1, T0, new Dictionary<string, string> { ["stage"] = null! }));
        Assert.Equal("attributes", error.ParamName);
        Assert.Contains("stage", error.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void A_sample_keeps_its_own_copy_of_the_attributes_keyed_by_ordinal_comparison()
    {
        var attributes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { ["Stage"] = "submit" };
        var sample = new TelemetrySample("refusals", "tenant-a", 1, T0, attributes);
        attributes["Stage"] = "changed";
        attributes["code"] = "added";

        Assert.Equal("submit", Assert.Single(sample.Attributes).Value);
        Assert.False(sample.Attributes.ContainsKey("stage"));
    }

    [Fact]
    public void A_sample_without_attributes_has_none()
        => Assert.Empty(new TelemetrySample("refusals", "tenant-a", 1, T0).Attributes);
}
