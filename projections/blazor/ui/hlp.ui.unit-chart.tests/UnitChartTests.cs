using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.unit-chart/fixtures.yaml),
// which the component never reads; its thresholds and colours are the DES-0008 prototype's.
public sealed class UnitChartTests : BunitContext
{
    private static readonly UnitChartRecord[] WorkOrders =
    [
        new("W-1", "W-1 · Replace boiler valve", "Overdue", UnitChartTone.Critical),
        new("W-2", "W-2 · Clear roof drain", "Open", UnitChartTone.Fair),
        new("W-3", "W-3 · Service lift", "Done", UnitChartTone.Good),
    ];

    [Fact]
    public void TheConsumerComposesLegendItemsAndCells()
    {
        var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, WorkOrders)
            .AddChildContent<HarborlineUnitChartLegend>(l => l.Add(x => x.Label, "Status")
                .Add<HarborlineUnitChartLegendItem, UnitChartCategory>(x => x.ChildContent, category => item => item.Add(x => x.Category, category).AddChildContent(category.Name.ToUpperInvariant())))
            .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Label, "Work orders")
                .Add<HarborlineUnitChartCell, UnitChartRecord>(x => x.ChildContent, record => cell => cell.Add(x => x.Record, record).AddUnmatched("data-kind", "custom"))));
        Assert.Equal(["1 OVERDUE", "1 OPEN", "1 DONE"], cut.FindAll(".hl-unit-chart__legend-item").Select(item => item.TextContent).ToArray());
        Assert.Equal(3, cut.FindAll("[data-kind='custom']").Count);
    }

    [Fact]
    public void ThePartsAndTheReactProjectionEmitTheSameMarkup()
    {
        var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, WorkOrders.Take(1).ToArray())
            .AddChildContent<HarborlineUnitChartLegend>(l => l.Add(x => x.Label, "Status").Add(x => x.ValueChanged, (string? _) => { }))
            .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Label, "Work orders").Add(x => x.OnOpen, (UnitChartRecord _) => { })));
        cut.MarkupMatches(
            "<div class=\"hl-unit-chart\" data-mode=\"toned\">" +
            "<div aria-label=\"Status\" class=\"hl-unit-chart__legend\" role=\"group\"><button class=\"hl-unit-chart__legend-item\" data-slot=\"critical\" aria-pressed=\"false\" type=\"button\"><span aria-hidden=\"true\" class=\"hl-unit-chart__swatch\"></span><span class=\"hl-unit-chart__legend-text\"><span class=\"hl-unit-chart__legend-count\">1</span> Overdue</span></button></div>" +
            "<ul aria-label=\"Work orders\" class=\"hl-unit-chart__field\" data-density=\"l\" role=\"list\"><li class=\"hl-unit-chart__cell\" data-slot=\"critical\" style=\"--hl-unit-chart-i:0\"><button class=\"hl-unit-chart__mark\" title=\"W-1 · Replace boiler valve — Overdue\" type=\"button\"><span class=\"hl-unit-chart__text\">W-1 · Replace boiler valve — Overdue</span></button></li></ul>" +
            "</div>");
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.unit-chart")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.unit-chart", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            var fixtures = string.IsNullOrWhiteSpace(raw) ? AllCases() : [JsonElement.Parse(raw)];
            foreach (var fixture in fixtures) Conform(fixture);
        });
    }

    private IRenderedComponent<HarborlineUnitChart> Full(UnitChartRecord[] records, string? value = null, Action<string?>? onValueChange = null, Action<UnitChartRecord>? onOpen = null) =>
        Render<HarborlineUnitChart>(p => p.Add(x => x.Records, records)
            .AddChildContent<HarborlineUnitChartHeader>(h => h.AddChildContent<HarborlineUnitChartCount>().AddChildContent(" records by condition"))
            .AddChildContent<HarborlineUnitChartLegend>(l =>
            {
                l.Add(x => x.Label, "Filter records by condition").Add(x => x.Value, value);
                if (onValueChange is not null) l.Add(x => x.ValueChanged, onValueChange);
            })
            .AddChildContent<HarborlineUnitChartField>(f =>
            {
                f.Add(x => x.Label, $"{records.Length} records by condition");
                if (onOpen is not null) f.Add(x => x.OnOpen, onOpen);
            }));

    private void Conform(JsonElement fixture)
    {
        var id = fixture.GetProperty("id").GetString()!;
        var input = fixture.GetProperty("input");
        var expected = fixture.GetProperty("expected");
        switch (id)
        {
            case "unit-chart.order":
            {
                var cut = Full(Expand(input.GetProperty("groups")));
                Assert.Equal(expected.GetProperty("mode").GetString(), cut.Find(".hl-unit-chart").GetAttribute("data-mode"));
                var items = cut.FindAll(".hl-unit-chart__legend-item");
                var categories = Strings(expected.GetProperty("categories"));
                var counts = expected.GetProperty("counts").EnumerateArray().Select(value => value.GetInt32()).ToArray();
                Assert.Equal(categories.Select((category, index) => $"{counts[index]} {category}").ToArray(), items.Select(item => item.TextContent).ToArray());
                var slots = Strings(expected.GetProperty("slots"));
                Assert.Equal(slots, items.Select(item => item.GetAttribute("data-slot")).ToArray());
                Assert.Equal(Bools(expected.GetProperty("alt")), items.Select(item => item.GetAttribute("data-alternate") == "true").ToArray());
                var cells = cut.FindAll(".hl-unit-chart__cell");
                Assert.Equal(Strings(expected.GetProperty("firstCells")), cells.Take(4).Select(cell => cell.QuerySelector(".hl-unit-chart__text")!.TextContent.Split(" — ")[0]).ToArray());
                Assert.Equal(slots.SelectMany((slot, index) => Enumerable.Repeat(slot, counts[index])).ToArray(), cells.Select(cell => cell.GetAttribute("data-slot")).ToArray());
                return;
            }
            case "unit-chart.categorical":
            {
                var cut = Full(Expand(input.GetProperty("groups")));
                Assert.Equal(expected.GetProperty("mode").GetString(), cut.Find(".hl-unit-chart").GetAttribute("data-mode"));
                var items = cut.FindAll(".hl-unit-chart__legend-item");
                Assert.Equal(Strings(expected.GetProperty("categories")), items.Select(item => Regex.Replace(item.TextContent, @"^\d+ ", "")).ToArray());
                Assert.Equal(Strings(expected.GetProperty("slots")), items.Select(item => item.GetAttribute("data-slot")).ToArray());
                Assert.Equal(Bools(expected.GetProperty("alt")), items.Select(item => item.GetAttribute("data-alternate") == "true").ToArray());
                return;
            }
            case "unit-chart.colours":
            {
                var light = Rule(".hl-unit-chart");
                foreach (var token in expected.GetProperty("tokens").EnumerateObject())
                {
                    Assert.Contains($"--hl-unit-chart-{token.Name}: {token.Value.GetString()};", light, StringComparison.Ordinal);
                    Assert.Contains($"[data-slot='{token.Name}'] {{ --hl-unit-chart-hue: var(--hl-unit-chart-{token.Name});", Stylesheet(), StringComparison.Ordinal);
                }
                var dark = Rule(".hl-unit-chart[data-theme='dark']");
                foreach (var token in expected.GetProperty("darkTokens").EnumerateObject())
                    Assert.Contains($"--hl-unit-chart-{token.Name}: {token.Value.GetString()};", dark, StringComparison.Ordinal);
                return;
            }
            case "unit-chart.density":
            {
                var densities = input.GetProperty("counts").EnumerateArray()
                    .Select(count => Full(Group("Good", UnitChartTone.Good, count.GetInt32())).Find(".hl-unit-chart__field").GetAttribute("data-density"))
                    .ToArray();
                Assert.Equal(Strings(expected.GetProperty("density")), densities);
                foreach (var columns in expected.GetProperty("columns").EnumerateObject())
                    Assert.Contains($"grid-template-columns: repeat({columns.Value.GetInt32()}, minmax(0, 1fr));", Rule($".hl-unit-chart__field[data-density='{columns.Name}']"), StringComparison.Ordinal);
                var css = Stylesheet();
                var narrow = css[css.IndexOf("@container (max-width: 640px)", StringComparison.Ordinal)..];
                foreach (var columns in expected.GetProperty("narrowColumns").EnumerateObject())
                {
                    Assert.Contains($".hl-unit-chart__field[data-density='{columns.Name}']", narrow, StringComparison.Ordinal);
                    Assert.Contains($"grid-template-columns: repeat({columns.Value.GetInt32()}, minmax(0, 1fr));", narrow, StringComparison.Ordinal);
                }
                return;
            }
            case "unit-chart.cells":
            {
                var records = input.GetProperty("records").EnumerateArray().Select(Record).ToArray();
                var opened = new List<string>();
                var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, records)
                    .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Label, input.GetProperty("fieldLabel").GetString()).Add(x => x.OnOpen, (UnitChartRecord record) => opened.Add(record.Id))));
                var list = cut.Find("ul[role='list']");
                Assert.Equal(expected.GetProperty("listName").GetString(), list.GetAttribute("aria-label"));
                Assert.Equal(expected.GetProperty("items").GetInt32(), list.QuerySelectorAll("li").Length);
                Assert.Equal(expected.GetProperty("buttons").GetInt32(), cut.FindAll("button").Count);
                Assert.Equal(Strings(expected.GetProperty("titles")), cut.FindAll(".hl-unit-chart__mark").Select(mark => mark.GetAttribute("title")).ToArray());
                Assert.Equal(Strings(expected.GetProperty("titles")), cut.FindAll(".hl-unit-chart__mark").Select(mark => mark.TextContent).ToArray());
                cut.Find("button").Click();
                Assert.Equal([expected.GetProperty("opened").GetString()!], opened);
                var plain = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, records)
                    .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Label, input.GetProperty("fieldLabel").GetString())));
                Assert.Equal(expected.GetProperty("buttonsWithoutHandler").GetInt32(), plain.FindAll("button").Count);
                return;
            }
            case "unit-chart.legend":
            {
                var records = Expand(input.GetProperty("groups"));
                var label = input.GetProperty("legendLabel").GetString()!;
                var requested = new List<string?>();
                var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, records)
                    .AddChildContent<HarborlineUnitChartLegend>(l => l.Add(x => x.Label, label).Add(x => x.Value, input.GetProperty("value").GetString()).Add(x => x.ValueChanged, (string? value) => requested.Add(value))));
                var group = cut.Find("[role='group']");
                Assert.Equal(expected.GetProperty("groupName").GetString(), group.GetAttribute("aria-label"));
                var buttons = cut.FindAll("button");
                Assert.Equal(Strings(expected.GetProperty("items")), buttons.Select(button => button.TextContent).ToArray());
                Assert.Equal(Strings(expected.GetProperty("pressed")), buttons.Select(button => button.GetAttribute("aria-pressed")).ToArray());
                cut.FindAll("button")[1].Click();
                cut.FindAll("button")[0].Click();
                Assert.Equal([expected.GetProperty("pressGood").GetString(), null], requested);
                var plain = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, records)
                    .AddChildContent<HarborlineUnitChartLegend>(l => l.Add(x => x.Label, label)));
                Assert.Equal(expected.GetProperty("buttonsWithoutHandler").GetInt32(), plain.FindAll("button").Count);
                Assert.Equal(Strings(expected.GetProperty("items")), plain.FindAll(".hl-unit-chart__legend-item").Select(item => item.TextContent).ToArray());
                return;
            }
            case "unit-chart.segmented":
            {
                var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, Expand(input.GetProperty("groups")))
                    .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Label, input.GetProperty("fieldLabel").GetString()).Add(x => x.OnOpen, (UnitChartRecord _) => { })));
                Assert.Equal(expected.GetProperty("list").GetBoolean(), cut.FindAll("[role='list']").Count > 0);
                var bar = cut.Find($"[role='{expected.GetProperty("role").GetString()}']");
                Assert.Equal(expected.GetProperty("name").GetString(), bar.GetAttribute("aria-label"));
                var segments = bar.QuerySelectorAll(".hl-unit-chart__segment");
                Assert.Equal(expected.GetProperty("grow").EnumerateArray().Select(value => $"flex-grow:{value.GetInt32()}").ToArray(), segments.Select(segment => segment.GetAttribute("style")).ToArray());
                Assert.Equal(Strings(expected.GetProperty("titles")), segments.Select(segment => segment.GetAttribute("title")).ToArray());
                Assert.Empty(cut.FindAll(".hl-unit-chart__cell"));
                return;
            }
            case "unit-chart.header":
            {
                var previous = CultureInfo.CurrentCulture;
                CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo(input.GetProperty("locale").GetString()!);
                try
                {
                    var cut = Full(Expand(input.GetProperty("groups")));
                    Assert.Equal(expected.GetProperty("count").GetString(), cut.Find(".hl-unit-chart__header .hl-unit-chart__count").TextContent);
                }
                finally { CultureInfo.CurrentCulture = previous; }
                return;
            }
            case "unit-chart.motion":
            {
                var cells = Full(Expand(input.GetProperty("groups"))).FindAll(".hl-unit-chart__cell");
                foreach (var delay in expected.GetProperty("delays").EnumerateObject())
                    Assert.Equal($"--hl-unit-chart-i:{delay.Value.GetString()}", cells[int.Parse(delay.Name, CultureInfo.InvariantCulture)].GetAttribute("style"));
                var css = Stylesheet();
                Assert.Contains(expected.GetProperty("reducedMotionRule").GetString()!, css[css.IndexOf("@media (prefers-reduced-motion: reduce)", StringComparison.Ordinal)..], StringComparison.Ordinal);
                return;
            }
            case "unit-chart.invalid-input":
            {
                var duplicate = Assert.Throws<InvalidOperationException>(() => Render<HarborlineUnitChart>(p => p.Add(x => x.Records, input.GetProperty("duplicate").EnumerateArray().Select(Record).ToArray())));
                Assert.Equal(expected.GetProperty("duplicate").GetString(), duplicate.Message);
                var blank = Assert.Throws<InvalidOperationException>(() => Render<HarborlineUnitChart>(p => p.Add(x => x.Records, input.GetProperty("blank").EnumerateArray().Select(Record).ToArray())));
                Assert.Equal(expected.GetProperty("blank").GetString(), blank.Message);
                return;
            }
            case "unit-chart.projection-equivalence":
            {
                var part = expected.GetProperty("partClass").GetString()!;
                var cut = Render<HarborlineUnitChart>(p => p.Add(x => x.Records, Expand(input.GetProperty("groups"))).Add(x => x.Class, "consumer").AddUnmatched("data-test", "x")
                    .AddChildContent<HarborlineUnitChartHeader>(h => h.Add(x => x.Class, part).AddChildContent<HarborlineUnitChartCount>(c => c.Add(x => x.Class, part)).AddChildContent(" records"))
                    .AddChildContent<HarborlineUnitChartLegend>(l => l.Add(x => x.Class, part).Add(x => x.Label, "Filter"))
                    .AddChildContent<HarborlineUnitChartField>(f => f.Add(x => x.Class, part).Add(x => x.Label, "Records")));
                var root = cut.Find(".hl-unit-chart");
                Assert.Equal(Strings(expected.GetProperty("rootClasses")), root.ClassList.ToArray());
                Assert.Equal(expected.GetProperty("dataTest").GetString(), root.GetAttribute("data-test"));
                Assert.Equal(Strings(expected.GetProperty("children")), root.Children.Select(child => child.ClassList[0]).ToArray());
                foreach (var child in root.Children.Append(root.QuerySelector(".hl-unit-chart__count")!)) Assert.Contains(part, child.ClassList);
                return;
            }
            default:
                throw new InvalidOperationException($"unhandled unit-chart case {id}");
        }
    }

    private static UnitChartTone? Tone(JsonElement element, string name) =>
        element.TryGetProperty(name, out var tone) ? Enum.Parse<UnitChartTone>(tone.GetString()!, ignoreCase: true) : null;
    private static UnitChartRecord Record(JsonElement element) => new(
        element.GetProperty("id").GetString()!, element.GetProperty("label").GetString()!, element.GetProperty("category").GetString()!,
        Tone(element, "tone"), !element.TryGetProperty("openable", out var openable) || openable.GetBoolean());
    private static UnitChartRecord[] Group(string category, UnitChartTone? tone, int count) =>
        Enumerable.Range(1, count).Select(index => new UnitChartRecord($"{category}-{index}", $"{category}-{index}", category, tone)).ToArray();
    private static UnitChartRecord[] Expand(JsonElement groups) => groups.EnumerateArray()
        .SelectMany(group => Group(group.GetProperty("category").GetString()!, Tone(group, "tone"), group.GetProperty("count").GetInt32())).ToArray();
    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(value => value.GetString()!).ToArray();
    private static bool[] Bools(JsonElement array) => array.EnumerateArray().Select(value => value.GetBoolean()).ToArray();
    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);
    private static string Stylesheet() => File.ReadAllText(Repo("specs/modules/ui/hlp.ui.unit-chart/style.css"));
    private static string Rule(string selector)
    {
        var match = Regex.Match(Stylesheet(), Regex.Escape(selector) + @" \{([^}]*)\}");
        return match.Success ? match.Groups[1].Value : string.Empty;
    }
    private static JsonElement[] AllCases() => JsonElement.Parse(File.ReadAllText(Repo("conformance/hlp.ui.unit-chart/fixtures.yaml"))).GetProperty("cases").EnumerateArray().Select(value => value.Clone()).ToArray();
}
