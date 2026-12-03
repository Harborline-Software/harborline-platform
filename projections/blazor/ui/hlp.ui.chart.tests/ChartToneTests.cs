using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class ChartToneTests : BunitContext
{
    private IRenderedComponent<HarborlineChart> RenderChart(ChartDefinition definition) =>
        Render<HarborlineChart>(parameters => parameters.Add(component => component.Definition, definition).Add(component => component.AccessibleName, "Status"));

    private static string Seq(IEnumerable<string?> values) => string.Join(" | ", values.Select(value => value ?? "<null>"));

    [Fact]
    public void TonedSegmentsAndLegendKeysTakeTheToneColourAndCarryTheirPattern()
    {
        var cut = RenderChart(new SegmentedChartDefinition(
        [
            new DonutChartSlice("No work order", 8) { Tone = ChartTone.Danger, Pattern = ChartPattern.Hatched },
            new DonutChartSlice("Not started", 18) { Tone = ChartTone.Warning, Pattern = ChartPattern.Dotted },
            new DonutChartSlice("In progress", 3) { Tone = ChartTone.Info },
            new DonutChartSlice("Done", 11) { Tone = ChartTone.Success, Pattern = ChartPattern.Solid },
            new DonutChartSlice("On hold", 2) { Tone = ChartTone.Neutral },
            new DonutChartSlice("Flagged", 1) { Tone = ChartTone.Accent },
        ]));
        var segments = cut.FindAll(".hl-chart__segment");
        Assert.Equal("danger | warning | info | success | neutral | accent", Seq(segments.Select(segment => segment.GetAttribute("data-tone"))));
        Assert.Equal("--hl-chart-series:var(--hl-chart-tone-danger);--hl-chart-share:18.605", segments[0].GetAttribute("style"));
        Assert.Equal("hatched | dotted | <null> | solid | <null> | <null>", Seq(segments.Select(segment => segment.GetAttribute("data-fill"))));
        var keys = cut.FindAll(".hl-chart__legend-key");
        Assert.Equal("danger | warning | info | success | neutral | accent", Seq(keys.Select(key => key.GetAttribute("data-tone"))));
        Assert.Equal("hatched | dotted | <null> | solid | <null> | <null>", Seq(keys.Select(key => key.GetAttribute("data-fill"))));
        Assert.Equal("--hl-chart-series:var(--hl-chart-tone-danger)", keys[0].GetAttribute("style"));
    }

    [Fact]
    public void AnUntonedSliceBesideATonedOneKeepsItsPositionalColour()
    {
        var cut = RenderChart(new SegmentedChartDefinition([new DonutChartSlice("Late", 2) { Tone = ChartTone.Danger }, new DonutChartSlice("Other", 5)]));
        var segment = cut.FindAll(".hl-chart__segment")[1];
        Assert.Null(segment.GetAttribute("data-tone"));
        Assert.Equal("--hl-chart-series:var(--hl-chart-series-2);--hl-chart-share:71.429", segment.GetAttribute("style"));
    }

    [Fact]
    public void ATonedDonutSliceTakesItsToneColour()
    {
        var cut = RenderChart(new DonutChartDefinition([new DonutChartSlice("Late", 2) { Tone = ChartTone.Danger }, new DonutChartSlice("On time", 8)]));
        var slices = cut.FindAll(".hl-chart__slice");
        Assert.Equal("danger", slices[0].GetAttribute("data-tone"));
        Assert.Equal("--hl-chart-series:var(--hl-chart-tone-danger)", slices[0].GetAttribute("style"));
        Assert.Null(slices[1].GetAttribute("data-tone"));
        Assert.Equal("--hl-chart-series:var(--hl-chart-series-2)", slices[1].GetAttribute("style"));
    }

    [Fact]
    public void UntonedDefinitionsAreUnchanged()
    {
        var cut = RenderChart(new SegmentedChartDefinition([new DonutChartSlice("A", 1), new DonutChartSlice("B", 2)]));
        Assert.Empty(cut.FindAll("[data-tone], [data-fill]"));
    }
}
