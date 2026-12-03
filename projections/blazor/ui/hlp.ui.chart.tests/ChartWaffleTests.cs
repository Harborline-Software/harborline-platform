using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Harborline.UIAdapters.Blazor.Localization;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class ChartWaffleTests : BunitContext
{
    private static readonly WaffleChartDefinition Bands = new(
        [new DonutChartSlice("Critical", 42), new DonutChartSlice("Poor", 154), new DonutChartSlice("Fair", 323),
         new DonutChartSlice("Not recorded", 200), new DonutChartSlice("Good", 493)]);

    private static readonly WaffleChartDefinition Funding = new([new DonutChartSlice("Funded", 72), new DonutChartSlice("Unfunded", 28)]);

    private IRenderedComponent<HarborlineChart> RenderChart(ChartDefinition definition, ChartSize size = ChartSize.Regular) =>
        Render<HarborlineChart>(parameters => parameters
            .Add(component => component.Definition, definition)
            .Add(component => component.AccessibleName, "Waffle")
            .Add(component => component.Size, size));

    private static string CellsBySlice(IRenderedComponent<HarborlineChart> cut) =>
        string.Join(" | ", cut.FindAll(".hl-chart__cell").GroupBy(cell => cell.GetAttribute("data-slice")).Select(group => $"{group.Key}={group.Count()}"));

    private static string Texts(IEnumerable<string> values) => string.Join(" | ", values);

    [Fact]
    public void LargestRemainderGivesExactlyOneHundredCells()
    {
        var cut = RenderChart(Bands);
        Assert.Equal("waffle", cut.Find("figure").GetAttribute("data-chart-kind"));
        // 42/1212 = 3.47, 154/1212 = 12.71, 323/1212 = 26.65, 200/1212 = 16.50, 493/1212 = 40.68: floors total 97, and the
        // three largest remainders (Poor, Good, Fair) take the last three cells.
        Assert.Equal("Critical=3 | Poor=13 | Fair=27 | Not recorded=16 | Good=41", CellsBySlice(cut));
        Assert.Equal(100, cut.FindAll(".hl-chart__cell").Count);
        var grid = cut.Find("[role=img]");
        Assert.Equal("3.5% Critical, 12.7% Poor, 26.7% Fair, 16.5% Not recorded, 40.7% Good", grid.GetAttribute("aria-label"));
        Assert.All(cut.FindAll(".hl-chart__cell"), cell => Assert.Equal("true", cell.GetAttribute("aria-hidden")));
        Assert.Equal("Critical | Poor | Fair | Not recorded | Good", Texts(cut.FindAll("tbody th").Select(cell => cell.TextContent)));
    }

    [Fact]
    public void SlicesFillContiguousRunsInOrderColouredByPosition()
    {
        var cut = RenderChart(Funding);
        var cells = cut.FindAll(".hl-chart__cell");
        Assert.All(cells.Take(72), cell => Assert.Equal("Funded", cell.GetAttribute("data-slice")));
        Assert.All(cells.Skip(72), cell => Assert.Equal("Unfunded", cell.GetAttribute("data-slice")));
        Assert.Equal("--hl-chart-series:var(--hl-chart-series-1)", cells[0].GetAttribute("style"));
        Assert.Equal("--hl-chart-series:var(--hl-chart-series-2)", cells[99].GetAttribute("style"));
        Assert.Equal("72% Funded, 28% Unfunded", cut.Find("[role=img]").GetAttribute("aria-label"));
        Assert.Equal("72 Funded 72% | 28 Unfunded 28%", Texts(cut.FindAll(".hl-chart__legend-item").Select(item => item.TextContent.Trim())));
    }

    [Fact]
    public void RightToLeftKeepsTheCellOrderSoTheGridFillsFromTheTopStart()
    {
        var cut = Render<HarborlineLocaleProvider>(parameters => parameters
            .Add(provider => provider.Locale, "ar-SA")
            .AddChildContent<HarborlineChart>(chart => chart
                .Add(component => component.Definition, (ChartDefinition)new WaffleChartDefinition([new DonutChartSlice("ممول", 72), new DonutChartSlice("غير ممول", 28)]))
                .Add(component => component.AccessibleName, "التمويل")));
        Assert.Equal("rtl", cut.Find("figure").GetAttribute("dir"));
        var cells = cut.FindAll(".hl-chart__cell");
        Assert.Equal("ممول", cells[0].GetAttribute("data-slice"));
        Assert.Equal("ممول", cells[71].GetAttribute("data-slice"));
        Assert.Equal("غير ممول", cells[72].GetAttribute("data-slice"));
    }

    [Fact]
    public void ZeroAndMissingSlicesDrawNothingButStayInTheLegendAndTable()
    {
        var cut = RenderChart(new WaffleChartDefinition(
            [new DonutChartSlice("A", 0), new DonutChartSlice("B", null), new DonutChartSlice("C", 3), new DonutChartSlice("D", 1)]));
        Assert.Equal("C=75 | D=25", CellsBySlice(cut));
        Assert.Equal("--hl-chart-series:var(--hl-chart-series-3)", cut.Find("[data-slice=C]").GetAttribute("style"));
        Assert.Equal("75% C, 25% D", cut.Find("[role=img]").GetAttribute("aria-label"));
        Assert.Equal("0 A 0% | B | 3 C 75% | 1 D 25%", Texts(cut.FindAll(".hl-chart__legend-item").Select(item => item.TextContent.Trim())));
        Assert.Equal("A | B | C | D", Texts(cut.FindAll("tbody th").Select(cell => cell.TextContent)));
    }

    [Fact]
    public void AShareTooSmallForACellIsStatedNotInvented()
    {
        var cut = RenderChart(new WaffleChartDefinition([new DonutChartSlice("Rare", 3), new DonutChartSlice("Common", 997)]));
        Assert.Equal("Common=100", CellsBySlice(cut));
        Assert.Equal("0.3% Rare, 99.7% Common", cut.Find("[role=img]").GetAttribute("aria-label"));
        Assert.Equal("3 Rare 0.3%", cut.FindAll(".hl-chart__legend-item")[0].TextContent.Trim());
    }

    [Fact]
    public void NothingAboveZeroIsEmptyAndNegativeValuesAreRejected()
    {
        Assert.Equal("empty", RenderChart(new WaffleChartDefinition([new DonutChartSlice("A", 0)])).Find(".hl-chart__visual").GetAttribute("data-chart-state"));
        var exception = Assert.ThrowsAny<Exception>(() => RenderChart(new WaffleChartDefinition([new DonutChartSlice("A", -1)])));
        Assert.Contains("negative-value", exception.ToString(), StringComparison.Ordinal);
    }

    [Fact]
    public void CompactKeepsTheGridAndHidesTheTable()
    {
        var cut = RenderChart(Funding, ChartSize.Compact);
        Assert.Equal("compact", cut.Find("figure").GetAttribute("data-size"));
        Assert.Equal(100, cut.FindAll(".hl-chart__cell").Count);
        Assert.Equal("hidden", cut.Find(".hl-chart__data").GetAttribute("data-chart-data"));
    }
}
