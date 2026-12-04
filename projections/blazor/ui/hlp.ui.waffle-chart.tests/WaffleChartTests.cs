using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Harborline.UIAdapters.Blazor.Localization;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.waffle-chart/fixtures.yaml),
// which the component never reads; the layout rules are the owner's WaffleChart spec.
public sealed class WaffleChartTests : BunitContext
{
    private static readonly WaffleSegment[] Two =
    [
        new("no_work_order", "No work order", 2, WaffleTone.Danger, WafflePattern.Dotted),
        new("open", "Open", 1, WaffleTone.Warning),
    ];

    private readonly BunitJSModuleInterop legendModule;

    public WaffleChartTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        legendModule = JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/waffle-chart.js");
    }

    [Theory]
    [InlineData(true, "ltr", "ArrowLeft")]
    [InlineData(false, "rtl", "ArrowRight")]
    public void PhysicalArrowFollowsClientDirectionRatherThanLocale(bool cssRtl, string localeDirection, string key)
    {
        legendModule.Setup<bool>("isRtl", _ => true).SetResult(cssRtl);
        WaffleSegment[] segments = [.. Two, new("waiting", "Waiting", 1, WaffleTone.Neutral)];
        var cut = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "en-US").Add(x => x.Direction, localeDirection)
            .AddChildContent<HarborlineWaffleChart>(c => c.Add(x => x.Segments, segments).Add(x => x.Label, "Records")
                .Add(x => x.SelectedKeyChanged, (string? _) => { })
                .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Status"))));
        var pills = cut.FindAll(".hl-waffle-chart__legend-item");
        pills[0].KeyDown(new KeyboardEventArgs { Key = key });
        Assert.Equal(new[] { "-1", "0", "-1" }, cut.FindAll(".hl-waffle-chart__legend-item").Select(pill => pill.GetAttribute("tabindex")).ToArray());
    }

    [Fact]
    public void SpanishExtensionPreservesDistinctHostNumberFormatting()
    {
        var cut = Render<HarborlineLocaleProvider>(p => p
            .Add(x => x.Locale, "es-ES-u-nu-latn")
            .Add(x => x.NumberFormatter, request => $"host:{request.Value.ToString(CultureInfo.InvariantCulture)}")
            .AddChildContent<HarborlineWaffleChart>(w => w
                .Add(x => x.Segments, [new("spanish", "Spanish", 1000, WaffleTone.Neutral)])
                .Add(x => x.Label, "Records")
                .AddChildContent<HarborlineWaffleChartCount>()));
        Assert.Equal("host:1000", cut.Find(".hl-waffle-chart__count").TextContent);
    }

    [Fact]
    public void DonorPriorityScalesAndRetainsItsTieBreaks()
    {
        var singletons = Enumerable.Range(0, 10_000)
            .Select(i => new WaffleSegment($"s{i}", "Singleton", 1, WaffleTone.Neutral)).ToArray();
        var layout = WaffleChartLayout.ComputeWaffle(singletons);
        Assert.Equal(50, layout.Unit);
        Assert.Equal(singletons.Select(segment => segment.Key), layout.Cells);
        int[] values = [40, 40, 1, 1, 1, 1];
        var donors = values.Select((v, i) => new WaffleSegment($"d{i}", "Row", v, WaffleTone.Neutral)).ToArray();
        var tie = WaffleChartLayout.ComputeWaffle(donors, unit: 10);
        Assert.Equal([3, 2, 1, 1, 1, 1], donors.Select(d => tie.Counts[d.Key]));
    }

    [Fact]
    public void ThePartsAndTheReactProjectionEmitTheSameMarkup()
    {
        var cut = Render<HarborlineWaffleChart>(p => p.Add(x => x.Segments, Two).Add(x => x.Label, "Records").Add(x => x.SelectedKeyChanged, (string? _) => { })
            .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Status"))
            .AddChildContent<HarborlineWaffleChartField>());
        cut.MarkupMatches(
            "<div class=\"hl-waffle-chart\">"
            + "<div aria-label=\"Status\" class=\"hl-waffle-chart__legend\" role=\"group\"><button class=\"hl-waffle-chart__legend-item\" data-pattern=\"dotted\" data-tone=\"danger\" aria-pressed=\"false\" tabindex=\"0\" type=\"button\"><span aria-hidden=\"true\" class=\"hl-waffle-chart__swatch\"></span><span class=\"hl-waffle-chart__legend-text\"><span class=\"hl-waffle-chart__legend-count\">2</span> No work order</span></button><button class=\"hl-waffle-chart__legend-item\" data-tone=\"warning\" aria-pressed=\"false\" tabindex=\"-1\" type=\"button\"><span aria-hidden=\"true\" class=\"hl-waffle-chart__swatch\"></span><span class=\"hl-waffle-chart__legend-text\"><span class=\"hl-waffle-chart__legend-count\">1</span> Open</span></button></div>"
            + "<div class=\"hl-waffle-chart__field\" style=\"--hl-waffle-chart-columns:20;--hl-waffle-chart-narrow-columns:10\"><div aria-label=\"Records: 2 No work order, 1 Open\" class=\"hl-waffle-chart__grid\" role=\"img\"><span class=\"hl-waffle-chart__cell\" data-pattern=\"dotted\" data-tone=\"danger\" title=\"No work order: 2 (67%)\"></span><span class=\"hl-waffle-chart__cell\" data-pattern=\"dotted\" data-tone=\"danger\" title=\"No work order: 2 (67%)\"></span><span class=\"hl-waffle-chart__cell\" data-tone=\"warning\" title=\"Open: 1 (33%)\"></span></div>"
            + "<table class=\"hl-waffle-chart__table\"><caption>Records</caption><tbody><tr><th scope=\"row\">No work order</th><td>2 (67%)</td></tr><tr><th scope=\"row\">Open</th><td>1 (33%)</td></tr></tbody></table></div>"
            + "</div>");
    }

    [Fact]
    public void TheConsumerRelabelsLegendItems()
    {
        var cut = Render<HarborlineWaffleChart>(p => p.Add(x => x.Segments, Two).Add(x => x.Label, "Records")
            .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Status")
                .Add<HarborlineWaffleChartLegendItem, WaffleSegment>(x => x.ChildContent, segment => item => item.Add(x => x.Segment, segment).AddChildContent(segment.Label.ToUpperInvariant()))));
        Assert.Equal(["2 NO WORK ORDER", "1 OPEN"], cut.FindAll(".hl-waffle-chart__legend-item").Select(item => item.TextContent).ToArray());
    }

    [Fact]
    public void TheFieldReadsTheSegmentsOncePerRenderWhateverTheCellCount()
    {
        int Reads(int value)
        {
            var segments = new CountingSegments([new("a", "A", value, WaffleTone.Neutral), new("b", "B", 1, WaffleTone.Info)]);
            var cut = Render<HarborlineWaffleChart>(p => p.Add(x => x.Segments, segments).Add(x => x.Label, "Records"));
            segments.Reads = 0;
            cut.Render(p => p.Add(x => x.Label, "Records").AddChildContent<HarborlineWaffleChartField>());
            return segments.Reads;
        }
        Assert.Equal(Reads(1), Reads(150));
    }

    private sealed class CountingSegments(WaffleSegment[] items) : IReadOnlyList<WaffleSegment>
    {
        public int Reads { get; set; }
        public WaffleSegment this[int index] { get { Reads++; return items[index]; } }
        public int Count => items.Length;
        public IEnumerator<WaffleSegment> GetEnumerator() { Reads++; return ((IEnumerable<WaffleSegment>)items).GetEnumerator(); }
        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.waffle-chart")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.waffle-chart", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            var fixtures = string.IsNullOrWhiteSpace(raw) ? AllCases() : [JsonElement.Parse(raw)];
            foreach (var fixture in fixtures) Conform(fixture);
        });
    }

    private IRenderedComponent<HarborlineWaffleChart> Full(WaffleSegment[] segments, string label = "Records by work status", string? selectedKey = null, Action<string?>? onSelect = null, int? maxCells = null, string empty = "No records match these filters.") =>
        Render<HarborlineWaffleChart>(p =>
        {
            p.Add(x => x.Segments, segments).Add(x => x.Label, label).Add(x => x.SelectedKey, selectedKey);
            if (maxCells is not null) p.Add(x => x.MaxCells, maxCells.Value);
            if (onSelect is not null) p.Add(x => x.SelectedKeyChanged, onSelect);
            p.AddChildContent<HarborlineWaffleChartHeader>(h => h.AddChildContent<HarborlineWaffleChartCount>().AddChildContent(" records by work status"))
                .AddChildContent<HarborlineWaffleChartUnitNote>(n => n.Add(x => x.ChildContent, (long unit) => (RenderFragment)(b => b.AddContent(0, $"1 cell = {unit} records"))))
                .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Select a work status"))
                .AddChildContent<HarborlineWaffleChartField>()
                .AddChildContent<HarborlineWaffleChartEmpty>(e => e.AddChildContent(empty));
        });

    private static void CheckLayout(JsonElement input, JsonElement expected)
    {
        var segments = Segments(input.GetProperty("segments"));
        var unit = input.TryGetProperty("unit", out var u) ? u.GetInt32() : 1;
        var maxCells = input.TryGetProperty("maxCells", out var m) ? m.GetInt32() : 200;
        var wide = WaffleChartLayout.ComputeWaffle(segments, unit, maxCells: maxCells);
        Assert.Equal(expected.GetProperty("unit").GetInt32(), wide.Unit);
        Assert.Equal(expected.GetProperty("totalCells").GetInt32(), wide.TotalCells);
        Assert.Equal(wide.TotalCells, wide.Cells.Count);
        Assert.Equal(expected.GetProperty("counts").EnumerateObject().ToDictionary(p => p.Name, p => p.Value.GetInt32()), wide.Counts);
        if (expected.TryGetProperty("wideColumns", out var wc)) Assert.Equal(wc.GetInt32(), wide.Columns);
        if (expected.TryGetProperty("narrowColumns", out var nc)) Assert.Equal(nc.GetInt32(), WaffleChartLayout.ComputeWaffle(segments, unit, maxCells: maxCells, containerWidth: 360).Columns);
        if (expected.TryGetProperty("firstCells", out var fc)) Assert.Equal(Strings(fc), wide.Cells.Take(fc.GetArrayLength()).ToArray());
    }

    private void Conform(JsonElement fixture)
    {
        var id = fixture.GetProperty("id").GetString()!;
        var input = fixture.GetProperty("input");
        var expected = fixture.GetProperty("expected");
        switch (id)
        {
            case "waffle-chart.eleven" or "waffle-chart.thirty" or "waffle-chart.eighty-one" or "waffle-chart.unit-scaling" or "waffle-chart.largest-remainder" or "waffle-chart.no-vanish":
                CheckLayout(input, expected);
                return;
            case "waffle-chart.unit-steps":
            {
                var units = input.GetProperty("totals").EnumerateArray()
                    .Select(total => WaffleChartLayout.ComputeWaffle([new WaffleSegment("a", "A", total.GetInt32(), WaffleTone.Neutral)], maxCells: input.GetProperty("maxCells").GetInt32()).Unit).ToArray();
                Assert.Equal(expected.GetProperty("units").EnumerateArray().Select(value => value.GetInt64()).ToArray(), units);
                var large = input.GetProperty("large");
                var layout = WaffleChartLayout.ComputeWaffle([new WaffleSegment("a", "A", large.GetProperty("total").GetInt32(), WaffleTone.Neutral)], maxCells: large.GetProperty("maxCells").GetInt32());
                Assert.Equal(expected.GetProperty("large").GetProperty("unit").GetInt64(), layout.Unit);
                Assert.Equal(expected.GetProperty("large").GetProperty("totalCells").GetInt32(), layout.TotalCells);
                return;
            }
            case "waffle-chart.columns":
            {
                WaffleSegment[] One(int total) => [new WaffleSegment("a", "A", total, WaffleTone.Neutral)];
                var totals = Ints(input.GetProperty("totals"));
                Assert.Equal(Ints(expected.GetProperty("wide")), totals.Select(total => WaffleChartLayout.ComputeWaffle(One(total)).Columns).ToArray());
                Assert.Equal(Ints(expected.GetProperty("narrow")), totals.Select(total => WaffleChartLayout.ComputeWaffle(One(total), containerWidth: 360).Columns).ToArray());
                Assert.Equal(expected.GetProperty("explicit").GetInt32(), WaffleChartLayout.ComputeWaffle(One(totals[0]), columns: input.GetProperty("explicit").GetInt32(), containerWidth: 200).Columns);
                return;
            }
            case "waffle-chart.property":
            {
                Assert.Equal(expected.GetProperty("holds").GetBoolean(), PropertyHolds(input.GetProperty("seed").GetUInt32(), input.GetProperty("iterations").GetInt32()));
                var boundary = input.GetProperty("singletonBoundary");
                var want = expected.GetProperty("singletonBoundary");
                var singletons = Enumerable.Range(0, boundary.GetProperty("categories").GetInt32())
                    .Select(i => new WaffleSegment($"boundary{i}", "Category", 1, WaffleTone.Neutral)).ToArray();
                var layout = WaffleChartLayout.ComputeWaffle(singletons, maxCells: boundary.GetProperty("maxCells").GetInt32());
                Assert.Equal(want.GetProperty("unit").GetInt64(), layout.Unit);
                Assert.Equal(want.GetProperty("totalCells").GetInt32(), layout.TotalCells);
                Assert.Equal(singletons.SelectMany(segment => Enumerable.Repeat(segment.Key, want.GetProperty("cellsPerCategory").GetInt32())), layout.Cells);
                return;
            }
            case "waffle-chart.empty":
            {
                var segments = Segments(input.GetProperty("segments"));
                var cut = Full(segments, empty: expected.GetProperty("emptyText").GetString()!);
                Assert.Equal(expected.GetProperty("totalCells").GetInt32(), WaffleChartLayout.ComputeWaffle(segments).TotalCells);
                Assert.Equal(expected.GetProperty("grid").GetBoolean(), cut.FindAll(".hl-waffle-chart__grid").Count > 0);
                Assert.Equal(expected.GetProperty("table").GetBoolean(), cut.FindAll("table").Count > 0);
                Assert.Equal(expected.GetProperty("emptyText").GetString(), cut.Find(".hl-waffle-chart__empty").TextContent);
                return;
            }
            case "waffle-chart.accessible-name":
            {
                var cut = Full(Segments(input.GetProperty("segments")), input.GetProperty("label").GetString()!);
                var figure = cut.Find($"[role='{expected.GetProperty("role").GetString()}']");
                Assert.Equal(expected.GetProperty("name").GetString(), figure.GetAttribute("aria-label"));
                Assert.Equal(expected.GetProperty("gridHidden").GetBoolean(), figure.GetAttribute("aria-hidden") == "true");
                Assert.Equal(expected.GetProperty("caption").GetString(), cut.Find("table caption").TextContent);
                var rows = cut.FindAll("tbody tr").Select(row => row.Children.Select(cell => cell.TextContent).ToArray()).ToArray();
                Assert.Equal(expected.GetProperty("rows").EnumerateArray().Select(Strings).ToArray(), rows);
                Assert.Equal(expected.GetProperty("firstCellTitle").GetString(), cut.Find(".hl-waffle-chart__cell").GetAttribute("title"));
                Assert.Empty(cut.FindAll(".hl-waffle-chart__empty"));
                return;
            }
            case "waffle-chart.selection":
            {
                var requested = new List<string?>();
                var cut = Full(Segments(input.GetProperty("segments")), selectedKey: input.GetProperty("selectedKey").GetString(), onSelect: requested.Add);
                Assert.Equal(Strings(expected.GetProperty("pressed")), cut.FindAll(".hl-waffle-chart__legend-item").Select(pill => pill.GetAttribute("aria-pressed")).ToArray());
                Assert.Equal(expected.GetProperty("selectedCells").GetInt32(), cut.FindAll(".hl-waffle-chart__cell[data-selected='true']").Count);
                cut.Find(".hl-waffle-chart__cell").Click();
                cut.FindAll(".hl-waffle-chart__legend-item")[1].Click();
                Assert.Equal([expected.GetProperty("pressFirstCell").GetString(), null], requested);
                var cell = cut.Find(".hl-waffle-chart__cell");
                Assert.Equal(expected.GetProperty("cellsFocusable").GetBoolean(), cell.HasAttribute("tabindex") || cell.TagName == "BUTTON");
                Assert.Equal(expected.GetProperty("selectedPills").GetInt32(), cut.FindAll(".hl-waffle-chart__legend-item[data-selected='true']").Count);
                var plain = Full(Segments(input.GetProperty("segments")), selectedKey: input.GetProperty("selectedKey").GetString());
                Assert.Equal(expected.GetProperty("selectedPills").GetInt32(), plain.FindAll(".hl-waffle-chart__legend-item[data-selected='true']").Count);
                return;
            }
            case "waffle-chart.keyboard":
            {
                var segments = Segments(input.GetProperty("segments"));
                var cut = Full(segments, onSelect: _ => { });
                string?[] TabStops() => cut.FindAll(".hl-waffle-chart__legend-item").Select(pill => pill.GetAttribute("tabindex")).ToArray();
                string Active() => Regex.Replace(cut.Find(".hl-waffle-chart__legend-item[tabindex='0'] .hl-waffle-chart__legend-text").TextContent, @"^\S+ ", "");
                Assert.Equal(Strings(expected.GetProperty("tabStops")), TabStops());
                cut.FindAll(".hl-waffle-chart__legend-item")[0].KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
                Assert.Equal(expected.GetProperty("arrowRight").GetString(), Active());
                cut.Find(".hl-waffle-chart__legend-item[tabindex='0']").KeyDown(new KeyboardEventArgs { Key = "End" });
                Assert.Equal(expected.GetProperty("end").GetString(), Active());
                cut.Find(".hl-waffle-chart__legend-item[tabindex='0']").KeyDown(new KeyboardEventArgs { Key = "Home" });
                Assert.Equal(expected.GetProperty("home").GetString(), Active());
                var selected = Full(segments, selectedKey: expected.GetProperty("selectedKey").GetString(), onSelect: _ => { });
                Assert.Equal(Strings(expected.GetProperty("selectedTabStops")), selected.FindAll(".hl-waffle-chart__legend-item").Select(pill => pill.GetAttribute("tabindex")).ToArray());
                // Pressing the selected pill clears the selection and keeps the tab stop on the pressed pill.
                selected.FindAll(".hl-waffle-chart__legend-item")[Array.IndexOf(Strings(expected.GetProperty("selectedTabStops")), "0")].Click();
                selected.Render(p => p.Add(x => x.SelectedKey, null));
                Assert.Equal(Strings(expected.GetProperty("deselectTabStops")), selected.FindAll(".hl-waffle-chart__legend-item").Select(pill => pill.GetAttribute("tabindex")).ToArray());
                legendModule.Setup<bool>("isRtl", _ => true).SetResult(true);
                var rtl = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "ar-SA").Add(x => x.Direction, "rtl")
                    .AddChildContent<HarborlineWaffleChart>(c => c.Add(x => x.Segments, segments).Add(x => x.Label, "Records").Add(x => x.SelectedKeyChanged, (string? _) => { })
                        .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Status"))));
                rtl.FindAll(".hl-waffle-chart__legend-item")[0].KeyDown(new KeyboardEventArgs { Key = "ArrowLeft" });
                Assert.Equal(expected.GetProperty("rtlArrowLeft").GetString(), Regex.Replace(rtl.Find(".hl-waffle-chart__legend-item[tabindex='0'] .hl-waffle-chart__legend-text").TextContent, @"^\S+ ", ""));
                return;
            }
            case "waffle-chart.tones":
            {
                var css = Stylesheet();
                foreach (var tone in expected.GetProperty("tokens").EnumerateObject())
                    Assert.Contains($"[data-tone='{tone.Name}'] {{ --hl-waffle-chart-hue: var({tone.Value.GetString()}", css, StringComparison.Ordinal);
                foreach (var pattern in expected.GetProperty("patterns").EnumerateObject())
                {
                    var rule = css[css.IndexOf($"[data-pattern='{pattern.Name}']", StringComparison.Ordinal)..];
                    Assert.Contains(pattern.Value.GetString()!, rule[..rule.IndexOf('}', StringComparison.Ordinal)], StringComparison.Ordinal);
                }
                Assert.Equal(expected.GetProperty("bareHexDeclarations").GetInt32(), css.Split('\n').Count(line => Regex.IsMatch(line, @":\s*#[0-9a-fA-F]{3,8}\b")));
                return;
            }
            case "waffle-chart.unit-note":
            {
                var cut = Full(Segments(input.GetProperty("segments")), maxCells: input.GetProperty("maxCells").GetInt32());
                Assert.Equal(expected.GetProperty("note").GetString(), cut.Find(".hl-waffle-chart__unit-note").TextContent);
                var plain = Full([new WaffleSegment("a", "A", 3, WaffleTone.Neutral)]);
                Assert.Equal(expected.GetProperty("noteAtUnitOne").GetBoolean(), plain.FindAll(".hl-waffle-chart__unit-note").Count > 0);
                return;
            }
            case "waffle-chart.motion":
            {
                var css = Stylesheet();
                Assert.Contains(expected.GetProperty("animation").GetString()!, css, StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("reducedMotionRule").GetString()!, css[css.IndexOf("@media (prefers-reduced-motion: reduce)", StringComparison.Ordinal)..], StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("dimmed").GetString()!, css, StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("reducedMotionPill").GetString()!, css[css.IndexOf("@media (prefers-reduced-motion: reduce)", StringComparison.Ordinal)..], StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("dimmedPill").GetString()!, css, StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("legendText").GetString()!, css, StringComparison.Ordinal);
                Assert.Contains(expected.GetProperty("fieldClip").GetString()!, css, StringComparison.Ordinal);
                return;
            }
            case "waffle-chart.number-format":
            {
                var segments = Segments(input.GetProperty("segments"));
                var label = input.GetProperty("label").GetString()!;
                foreach (var locale in Strings(input.GetProperty("locales")))
                {
                    void Chart(ComponentParameterCollectionBuilder<HarborlineWaffleChart> c) => c.Add(x => x.Segments, segments).Add(x => x.Label, label).Add(x => x.SelectedKeyChanged, (string? _) => { })
                        .AddChildContent<HarborlineWaffleChartHeader>(h => h.AddChildContent<HarborlineWaffleChartCount>())
                        .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Label, "Status"))
                        .AddChildContent<HarborlineWaffleChartField>();
                    IRenderedComponent<IComponent> cut = locale.Length == 0
                        ? Render<HarborlineWaffleChart>(Chart)
                        : Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, locale).AddChildContent<HarborlineWaffleChart>(Chart));
                    var want = expected.GetProperty(locale);
                    Assert.Equal(want.GetProperty("count").GetString(), cut.Find(".hl-waffle-chart__count").TextContent);
                    Assert.Equal(Strings(want.GetProperty("legend")), cut.FindAll(".hl-waffle-chart__legend-count").Select(item => item.TextContent).ToArray());
                    Assert.Equal(want.GetProperty("name").GetString(), cut.Find("[role='img']").GetAttribute("aria-label"));
                    var rows = want.GetProperty("rows").EnumerateArray().Select(Strings).ToArray();
                    Assert.Equal(rows, cut.FindAll("tbody tr").Select(row => row.Children.Select(cell => cell.TextContent).ToArray()).ToArray());
                    Assert.Equal($"{rows[0][0]}: {rows[0][1]}", cut.Find(".hl-waffle-chart__cell").GetAttribute("title"));
                }
                return;
            }
            case "waffle-chart.invalid-input":
            {
                WaffleSegment[] ok = [new("a", "A", 1, WaffleTone.Neutral)];
                Assert.Equal(expected.GetProperty("duplicate").GetString(), Assert.Throws<InvalidOperationException>(() => WaffleChartLayout.ComputeWaffle(Segments(input.GetProperty("duplicate")))).Message);
                Assert.Equal(expected.GetProperty("negative").GetString(), Assert.Throws<InvalidOperationException>(() => WaffleChartLayout.ComputeWaffle(Segments(input.GetProperty("negative")))).Message);
                // A fractional value cannot reach the C# contract: WaffleSegment.Value is an int.
                Assert.False(input.GetProperty("fraction")[0].GetProperty("value").TryGetInt32(out _));
                Assert.Equal(expected.GetProperty("unit").GetString(), Assert.Throws<InvalidOperationException>(() => WaffleChartLayout.ComputeWaffle(ok, input.GetProperty("unit").GetInt32())).Message);
                Assert.Equal(expected.GetProperty("label").GetString(), Assert.Throws<InvalidOperationException>(() => Render<HarborlineWaffleChart>(p => p.Add(x => x.Segments, ok).Add(x => x.Label, input.GetProperty("label").GetString()))).Message);
                return;
            }
            case "waffle-chart.projection-equivalence":
            {
                var part = expected.GetProperty("partClass").GetString()!;
                var cut = Render<HarborlineWaffleChart>(p => p.Add(x => x.Segments, Segments(input.GetProperty("segments"))).Add(x => x.Label, "Records").Add(x => x.Class, "consumer").AddUnmatched("data-test", "x")
                    .AddChildContent<HarborlineWaffleChartHeader>(h => h.Add(x => x.Class, part).AddChildContent<HarborlineWaffleChartCount>(c => c.Add(x => x.Class, part)).AddChildContent(" records"))
                    .AddChildContent<HarborlineWaffleChartLegend>(l => l.Add(x => x.Class, part).Add(x => x.Label, "Work status"))
                    .AddChildContent<HarborlineWaffleChartField>(f => f.Add(x => x.Class, part)));
                var root = cut.Find(".hl-waffle-chart");
                Assert.Equal(Strings(expected.GetProperty("rootClasses")), root.ClassList.ToArray());
                Assert.Equal(expected.GetProperty("dataTest").GetString(), root.GetAttribute("data-test"));
                Assert.Equal(Strings(expected.GetProperty("children")), root.Children.Select(child => child.ClassList[0]).ToArray());
                foreach (var child in root.Children.Append(root.QuerySelector(".hl-waffle-chart__count")!)) Assert.Contains(part, child.ClassList);
                return;
            }
            default:
                throw new InvalidOperationException($"unhandled waffle-chart case {id}");
        }
    }

    // The shared property generator: mulberry32, the same sequence as the React host.
    private static bool PropertyHolds(uint seed, int iterations)
    {
        var state = seed;
        double Next()
        {
            unchecked
            {
                state += 0x6D2B79F5;
                var t = state;
                t = (t ^ (t >> 15)) * (t | 1);
                t ^= t + (t ^ (t >> 7)) * (t | 61);
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }
        static IEnumerable<int> Steps(int from)
        {
            for (long decade = 1; ; decade *= 10)
                foreach (var m in new[] { 1, 2, 5 })
                    if (m * decade >= from) yield return (int)(m * decade);
        }
        var holds = true;
        for (var iteration = 0; iteration < iterations; iteration++)
        {
            var n = 1 + (int)Math.Floor(Next() * 6);
            var segments = Enumerable.Range(0, n).Select(index => new WaffleSegment($"s{index}", $"S{index}", Next() < 0.2 ? 0 : (int)Math.Floor(Next() * 2000), WaffleTone.Neutral)).ToArray();
            var unit = 1 + (int)Math.Floor(Next() * 20);
            var maxCells = 1 + (int)Math.Floor(Next() * 300);
            var layout = WaffleChartLayout.ComputeWaffle(segments, unit, maxCells: maxCells);
            var sum = segments.Sum(segment => segment.Value);
            var nonZero = segments.Count(segment => segment.Value > 0);
            var expectedUnit = (sum + unit - 1) / unit <= maxCells ? unit : Steps(unit).First(step => (sum + step - 1) / step <= maxCells);
            holds &= layout.Counts.Values.Sum() == layout.TotalCells
                && layout.Cells.Count == layout.TotalCells
                && layout.Unit == expectedUnit
                && layout.TotalCells == Math.Max((sum + layout.Unit - 1) / layout.Unit, nonZero)
                && segments.All(segment => segment.Value > 0 == layout.Counts[segment.Key] > 0);
        }
        return holds;
    }

    private static WaffleSegment[] Segments(JsonElement array) => array.EnumerateArray().Select(item => new WaffleSegment(
        item.GetProperty("key").GetString()!, item.GetProperty("label").GetString()!, item.GetProperty("value").GetInt32(),
        Enum.Parse<WaffleTone>(item.GetProperty("tone").GetString()!, ignoreCase: true),
        item.TryGetProperty("pattern", out var pattern) ? Enum.Parse<WafflePattern>(pattern.GetString()!, ignoreCase: true) : WafflePattern.Solid)).ToArray();
    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(value => value.GetString()!).ToArray();
    private static int[] Ints(JsonElement array) => array.EnumerateArray().Select(value => value.GetInt32()).ToArray();
    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);
    private static string Stylesheet() => File.ReadAllText(Repo("specs/modules/ui/hlp.ui.waffle-chart/style.css"));
    private static JsonElement[] AllCases() => JsonElement.Parse(File.ReadAllText(Repo("conformance/hlp.ui.waffle-chart/fixtures.yaml"))).GetProperty("cases").EnumerateArray().Select(value => value.Clone()).ToArray();
}
