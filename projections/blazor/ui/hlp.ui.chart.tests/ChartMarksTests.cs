using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class ChartMarksTests : BunitContext
{
    private static readonly BarChartDefinition Years = new(
        ["2026", "2027", "2028", "2029"],
        [new LineChartSeries("Renewal cost", [40, 0, null, 10])]);

    private IRenderedComponent<HarborlineChart> RenderChart(ChartDefinition definition, ChartSize size = ChartSize.Regular) =>
        Render<HarborlineChart>(parameters => parameters
            .Add(component => component.Definition, definition)
            .Add(component => component.AccessibleName, "Renewal cost by year")
            .Add(component => component.Size, size));

    private static void AssertSequence(string?[] expected, IEnumerable<string?> actual) =>
        Assert.Equal(string.Join(" | ", expected.Select(value => value ?? "<null>")), string.Join(" | ", actual.Select(value => value ?? "<null>")));

    private static string?[] Sizes(IRenderedComponent<HarborlineChart> cut) =>
        cut.FindAll(".hl-chart__bar").Select(bar => bar.GetAttribute("style")!.Split(';')
            .Select(part => part.Split(':', 2)).Where(pair => pair[0] == "--hl-chart-size").Select(pair => pair[1]).FirstOrDefault()).ToArray();

    [Fact]
    public void BarsSitOnAZeroBasedScaleMarkZeroAndOmitMissing()
    {
        var cut = RenderChart(Years);
        Assert.Equal("bar", cut.Find("figure").GetAttribute("data-chart-kind"));
        Assert.Equal("vertical", cut.Find(".hl-chart__bars").GetAttribute("data-orientation"));
        AssertSequence(["2026", "2027", "2028", "2029"], cut.FindAll(".hl-chart__group").Select(group => group.GetAttribute("data-category")).ToArray());
        AssertSequence(["present", "zero", "missing", "present"], cut.FindAll(".hl-chart__bar").Select(bar => bar.GetAttribute("data-value-state")).ToArray());
        AssertSequence(["100%", "0%", null, "25%"], Sizes(cut));
        AssertSequence(["40", "20", "0"], cut.FindAll(".hl-chart__scale > span").Select(tick => tick.TextContent).ToArray());
        AssertSequence(["2026", "2027", "2028", "2029"], cut.FindAll(".hl-chart__categories > span").Select(label => label.TextContent).ToArray());
        Assert.Equal("Renewal cost · 2026 · 40", cut.FindAll(".hl-chart__bar")[0].GetAttribute("title"));
        Assert.Null(cut.FindAll(".hl-chart__bar")[2].GetAttribute("title"));
        AssertSequence(["40", "0", "null", "10"], cut.FindAll("tbody td").Select(cell => cell.TextContent).ToArray());
    }

    [Fact]
    public void HorizontalBarsKeepTheDataOrder()
    {
        var cut = RenderChart(Years with { Orientation = ChartBarOrientation.Horizontal });
        Assert.Equal("horizontal", cut.Find(".hl-chart__bars").GetAttribute("data-orientation"));
        AssertSequence(["100%", "0%", null, "25%"], Sizes(cut));
    }

    [Fact]
    public void AReferenceExtendsTheScaleAndJoinsTheAccessibleData()
    {
        var cut = RenderChart(Years with { Reference = new ChartReference("Annual budget", 80) });
        AssertSequence(["50%", "0%", null, "12.5%"], Sizes(cut));
        var reference = cut.Find(".hl-chart__reference");
        Assert.Equal("--hl-chart-at:100%", reference.GetAttribute("style"));
        Assert.Equal("Annual budget 80", reference.TextContent.Trim());
        Assert.Equal("Annual budget", cut.Find("tfoot th").TextContent);
        Assert.Equal("80", cut.Find("tfoot td").TextContent);
    }

    [Fact]
    public void ACallerMaximumLetsSmallMultiplesShareOneScale()
    {
        var cut = RenderChart(Years with { Maximum = 160 });
        AssertSequence(["25%", "0%", null, "6.25%"], Sizes(cut));
        AssertSequence(["160", "80", "0"], cut.FindAll(".hl-chart__scale > span").Select(tick => tick.TextContent).ToArray());
    }

    [Theory]
    [InlineData("bar-negative", "negative-value")]
    [InlineData("segment-negative", "negative-value")]
    [InlineData("reference-unnamed", "label-required")]
    [InlineData("bar-count", "category-value-count-mismatch")]
    public void InvalidBarsAndSegmentsUseStableErrorCodes(string shape, string code)
    {
        ChartDefinition definition = shape switch
        {
            "bar-negative" => Years with { Series = [new LineChartSeries("A", [-1, 0, 0, 0])] },
            "segment-negative" => new SegmentedChartDefinition([new DonutChartSlice("A", -1)]),
            "reference-unnamed" => Years with { Reference = new ChartReference(" ", 1) },
            _ => Years with { Series = [new LineChartSeries("A", [1])] },
        };
        var exception = Assert.ThrowsAny<Exception>(() => RenderChart(definition));
        Assert.Contains(code, exception.ToString());
    }

    [Fact]
    public void SegmentsSplitOneWholeInOrderAndKeepEntityColours()
    {
        var cut = RenderChart(new SegmentedChartDefinition(
            [new DonutChartSlice("Critical", 42), new DonutChartSlice("Poor", 0), new DonutChartSlice("Fair", null), new DonutChartSlice("Good", 493)]));
        var segments = cut.FindAll(".hl-chart__segment");
        AssertSequence(["Critical", "Good"], segments.Select(segment => segment.GetAttribute("data-slice")).ToArray());
        AssertSequence(
            ["--hl-chart-series:var(--hl-chart-series-1);--hl-chart-share:7.85", "--hl-chart-series:var(--hl-chart-series-4);--hl-chart-share:92.15"],
            segments.Select(segment => segment.GetAttribute("style")).ToArray());
        Assert.Equal("Critical · 42", segments[0].GetAttribute("title"));
        AssertSequence(["42 Critical", "0 Poor", "Fair", "493 Good"], cut.FindAll(".hl-chart__legend-item").Select(item => item.TextContent.Trim()).ToArray());
        AssertSequence(["Critical", "Poor", "Fair", "Good"], cut.FindAll("tbody th").Select(cell => cell.TextContent).ToArray());
    }

    [Fact]
    public void SegmentsFillTheWholeAtAnyScale()
    {
        var cut = RenderChart(new SegmentedChartDefinition([new DonutChartSlice("A", 0.1), new DonutChartSlice("B", 0.2)]));
        AssertSequence(["--hl-chart-series:var(--hl-chart-series-1);--hl-chart-share:33.333", "--hl-chart-series:var(--hl-chart-series-2);--hl-chart-share:66.667"],
            cut.FindAll(".hl-chart__segment").Select(segment => segment.GetAttribute("style")));
    }

    [Fact]
    public void EqualSegmentsStayEqualWhenTheirSumWouldOverflow()
    {
        var cut = RenderChart(new SegmentedChartDefinition([new DonutChartSlice("A", 1e308), new DonutChartSlice("B", 1e308)]));
        AssertSequence(["--hl-chart-series:var(--hl-chart-series-1);--hl-chart-share:50", "--hl-chart-series:var(--hl-chart-series-2);--hl-chart-share:50"],
            cut.FindAll(".hl-chart__segment").Select(segment => segment.GetAttribute("style")));
    }

    [Fact]
    public void AHugeScaleDoesNotOverflow()
    {
        var cut = RenderChart(new BarChartDefinition(["A"], [new LineChartSeries("S", [1e307])]));
        AssertSequence(["100%"], Sizes(cut));
    }

    [Fact]
    public void CompactKeepsAVisibleDotForAnIsolatedValue()
    {
        var cut = RenderChart(new LineChartDefinition(["A", "B", "C"], [new LineChartSeries("S", [null, 5, null])]), ChartSize.Compact);
        Assert.Matches(@"^M [\d.]+ [\d.]+ l 0 0$", cut.Find(".hl-chart__line").GetAttribute("d"));
    }

    [Fact]
    public void SegmentsWithNothingAboveZeroDrawTheEmptyState()
    {
        var cut = RenderChart(new SegmentedChartDefinition([new DonutChartSlice("A", 0), new DonutChartSlice("B", null)]));
        Assert.Equal("empty", cut.Find(".hl-chart__visual").GetAttribute("data-chart-state"));
    }

    [Fact]
    public void CompactDropsTheDisclosureButKeepsANamedFigureAndItsTable()
    {
        var cut = RenderChart(new LineChartDefinition(["W1", "W2", "W3"], [new LineChartSeries("Value", [18.9, 18.9, 19])]), ChartSize.Compact);
        Assert.Equal("compact", cut.Find("figure").GetAttribute("data-size"));
        Assert.Empty(cut.FindAll("details, summary"));
        Assert.Equal("hidden", cut.Find(".hl-chart__data").GetAttribute("data-chart-data"));
        AssertSequence(["18.9", "18.9", "19"], cut.FindAll("tbody td").Select(cell => cell.TextContent).ToArray());
        Assert.Equal("none", cut.Find(".hl-chart__graphic").GetAttribute("preserveAspectRatio"));
        Assert.Empty(cut.FindAll(".hl-chart__axis, .hl-chart__point"));
        Assert.Single(cut.FindAll(".hl-chart__line"));
    }

    [Fact]
    public void CompactHidesItsTableWithoutAScrollContainer()
    {
        var cut = RenderChart(new LineChartDefinition(["A"], [new LineChartSeries("S", [1])]), ChartSize.Compact);
        Assert.Single(cut.FindAll(".hl-chart__data[data-chart-data=\"hidden\"] > table"));
        Assert.Empty(cut.FindAll(".hl-chart__table-scroll"));
        Assert.Empty(cut.FindAll("[tabindex]"));
    }

    [Fact]
    public void ADisclosedTableScrollsInAFocusableRegionNamedBySummary()
    {
        var cut = Render<HarborlineChart>(parameters => parameters
            .Add(component => component.Definition, (ChartDefinition)new LineChartDefinition(["A"], [new LineChartSeries("S", [1])]))
            .Add(component => component.AccessibleName, "Shown data")
            .Add(component => component.DataSummaryLabel, "Chart data"));
        var scroll = cut.Find("details > .hl-chart__table-scroll");
        Assert.Equal("region", scroll.GetAttribute("role"));
        Assert.Equal("0", scroll.GetAttribute("tabindex"));
        Assert.Equal("Chart data", scroll.GetAttribute("aria-label"));
    }

    [Fact]
    public void CompactCropsADonutToItsRing()
    {
        var cut = RenderChart(new DonutChartDefinition([new DonutChartSlice("Assessed", 5), new DonutChartSlice("Not assessed", 95)]), ChartSize.Compact);
        Assert.Equal("202 42 236 236", cut.Find(".hl-chart__graphic").GetAttribute("viewBox"));
    }

    [Fact]
    public void RegularIsTheDefaultSize()
    {
        var cut = Render<HarborlineChart>(parameters => parameters.Add(component => component.Definition, (ChartDefinition)new LineChartDefinition(["A"], [new LineChartSeries("S", [1])])));
        Assert.Equal("regular", cut.Find("figure").GetAttribute("data-size"));
        Assert.Equal("0 0 640 320", cut.Find(".hl-chart__graphic").GetAttribute("viewBox"));
        Assert.Null(cut.Find(".hl-chart__graphic").GetAttribute("preserveAspectRatio"));
        Assert.Single(cut.FindAll("summary"));
    }
}
