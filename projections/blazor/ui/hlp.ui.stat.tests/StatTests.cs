using System.Text.Json;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.stat/fixtures.yaml), which the
// component never reads; the sizes there are the DES-0008 prototype's KPI strip and card figures.
public sealed class StatTests : BunitContext
{
    [Fact]
    public void TheCallerOrderIsTheReadingOrderAndStatAddsNoText()
    {
        var cut = Render<HarborlineStat>(p => p
            .AddChildContent<HarborlineStatLabel>(x => x.AddChildContent("overdue"))
            .AddChildContent<HarborlineStatValue>(x => x.AddChildContent("12")));
        Assert.Equal("overdue12", cut.Find(".hl-stat").TextContent);
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.stat")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.stat", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            var fixtures = string.IsNullOrWhiteSpace(raw) ? AllCases() : [JsonDocument.Parse(raw).RootElement];
            foreach (var fixture in fixtures) Conform(fixture);
        });
    }

    private void Conform(JsonElement fixture)
    {
        var id = fixture.GetProperty("id").GetString()!;
        var input = fixture.GetProperty("input");
        var expected = fixture.GetProperty("expected");
        switch (id)
        {
            case "stat.parts":
            {
                var root = Render<HarborlineStat>(p => p
                    .AddChildContent<HarborlineStatValue>(x => x.AddChildContent(input.GetProperty("value").GetString()!))
                    .AddChildContent<HarborlineStatLabel>(x => x.AddChildContent(input.GetProperty("label").GetString()!))
                    .AddChildContent<HarborlineStatCaption>(x => x.AddChildContent(input.GetProperty("caption").GetString()!))
                    .AddChildContent<HarborlineStatTrend>(x => x.AddChildContent(input.GetProperty("trend").GetString()!))).Find(".hl-stat");
                Assert.Equal(expected.GetProperty("rootClass").GetString(), root.ClassName);
                Assert.Null(root.GetAttribute("role"));
                Assert.Equal(Strings(expected.GetProperty("partClasses")), root.Children.Select(child => child.ClassName ?? string.Empty).ToArray());
                Assert.All(root.Children, child => Assert.Equal(expected.GetProperty("partTag").GetString(), child.TagName));
                return;
            }
            case "stat.sizes":
            {
                Assert.Equal(expected.GetProperty("default").GetString(), Render<HarborlineStat>().Find(".hl-stat").GetAttribute("data-size"));
                foreach (var size in Strings(input.GetProperty("sizes")))
                {
                    var value = Enum.Parse<StatSize>(size, ignoreCase: true);
                    Assert.Equal(size, Render<HarborlineStat>(p => p.Add(x => x.Size, value)).Find(".hl-stat").GetAttribute("data-size"));
                    Assert.Contains($"--hl-stat-value-size: {expected.GetProperty("valueSize").GetProperty(size).GetString()};", Rule($".hl-stat[data-size='{size}']"), StringComparison.Ordinal);
                }
                return;
            }
            case "stat.caption-direction":
            {
                var directions = input.GetProperty("directions").EnumerateArray().Select(value => value.ValueKind == JsonValueKind.Null ? null : value.GetString()).ToArray();
                var tokens = expected.GetProperty("dataDirection").EnumerateArray().Select(value => value.ValueKind == JsonValueKind.Null ? null : value.GetString()).ToArray();
                var icons = expected.GetProperty("icons").EnumerateArray().Select(value => value.GetInt32()).ToArray();
                for (var index = 0; index < directions.Length; index++)
                {
                    var direction = directions[index] is { } name ? Enum.Parse<StatDirection>(name, ignoreCase: true) : StatDirection.None;
                    var caption = Render<HarborlineStatCaption>(p => p.Add(x => x.Direction, direction).AddChildContent("3 in 4 weeks")).Find(".hl-stat__caption");
                    Assert.Equal(tokens[index], caption.GetAttribute("data-direction"));
                    var svg = caption.QuerySelectorAll("svg.hl-stat__icon");
                    Assert.Equal(icons[index], svg.Length);
                    if (directions[index] is { } key)
                    {
                        Assert.Equal(expected.GetProperty("iconHidden").GetString(), svg[0].GetAttribute("aria-hidden"));
                        Assert.Equal(expected.GetProperty("paths").GetProperty(key).GetString(), svg[0].QuerySelector("path")!.GetAttribute("d"));
                    }
                    Assert.Equal("3 in 4 weeks", caption.TextContent.Trim());
                }
                return;
            }
            case "stat.caption-tone":
            {
                var tones = Strings(input.GetProperty("tones"));
                var tokens = expected.GetProperty("dataTone").EnumerateArray().Select(value => value.ValueKind == JsonValueKind.Null ? null : value.GetString()).ToArray();
                for (var index = 0; index < tones.Length; index++)
                {
                    var tone = Enum.Parse<StatTone>(tones[index], ignoreCase: true);
                    Assert.Equal(tokens[index], Render<HarborlineStatCaption>(p => p.Add(x => x.Tone, tone).AddChildContent("decisions waiting")).Find(".hl-stat__caption").GetAttribute("data-tone"));
                }
                foreach (var colour in expected.GetProperty("colours").EnumerateObject())
                    Assert.Contains($"--hl-stat-tone: {colour.Value.GetString()};", Rule($".hl-stat__caption[data-tone='{colour.Name}']"), StringComparison.Ordinal);
                return;
            }
            case "stat.direction-independent-of-tone":
            {
                var rendered = input.GetProperty("pairs").EnumerateArray().Select(pair =>
                {
                    var direction = Enum.Parse<StatDirection>(pair[0].GetString()!, ignoreCase: true);
                    var tone = Enum.Parse<StatTone>(pair[1].GetString()!, ignoreCase: true);
                    var caption = Render<HarborlineStatCaption>(p => p.Add(x => x.Direction, direction).Add(x => x.Tone, tone).AddChildContent("change")).Find(".hl-stat__caption");
                    return $"{caption.GetAttribute("data-direction")}/{caption.GetAttribute("data-tone")}";
                }).ToArray();
                Assert.Equal(expected.GetProperty("rendered").EnumerateArray().Select(pair => $"{pair[0].GetString()}/{pair[1].GetString()}").ToArray(), rendered);
                return;
            }
            case "stat.tabular-figures":
            {
                foreach (var selector in Strings(input.GetProperty("selectors")))
                    Assert.Contains(expected.GetProperty("declaration").GetString()!, Rule(selector), StringComparison.Ordinal);
                return;
            }
            case "stat.accessible-text":
            {
                var direction = Enum.Parse<StatDirection>(input.GetProperty("direction").GetString()!, ignoreCase: true);
                var tone = Enum.Parse<StatTone>(input.GetProperty("tone").GetString()!, ignoreCase: true);
                var root = Render<HarborlineStat>(p => p
                    .AddChildContent<HarborlineStatValue>(x => x.AddChildContent(input.GetProperty("value").GetString()!))
                    .AddChildContent<HarborlineStatLabel>(x => x.AddChildContent(input.GetProperty("label").GetString()!))
                    .AddChildContent<HarborlineStatCaption>(x => x.Add(c => c.Direction, direction).Add(c => c.Tone, tone).AddChildContent(input.GetProperty("caption").GetString()!))).Find(".hl-stat");
                var blocks = root.Children.Select(child => child.TextContent).ToArray();
                Assert.Equal(Strings(expected.GetProperty("blocks")), blocks);
                Assert.Equal(expected.GetProperty("text").GetString(), string.Join(" ", blocks));
                Assert.Null(root.GetAttribute("aria-label"));
                return;
            }
            case "stat.trend-slot":
            {
                var cut = Render<HarborlineStat>(p => p
                    .AddChildContent<HarborlineStatValue>(x => x.AddChildContent("1"))
                    .AddChildContent<HarborlineStatTrend>(x => x.AddChildContent($"<span data-placeholder=\"\">{input.GetProperty("trend").GetString()}</span>")));
                Assert.Equal(expected.GetProperty("trendText").GetString(), cut.Find(".hl-stat__trend > span[data-placeholder]").TextContent);
                Assert.Contains("grid-template-areas: 'value value' 'trend caption' 'label label';", Rule(expected.GetProperty("layoutSelector").GetString()!), StringComparison.Ordinal);
                return;
            }
            case "stat.host-attributes":
            {
                var className = input.GetProperty("className").GetString()!;
                var attribute = input.GetProperty("attribute").GetString()!;
                var value = input.GetProperty("value").GetString()!;
                var root = Render<HarborlineStat>(p => p.Add(x => x.Class, className).AddUnmatched(attribute, value)
                    .AddChildContent<HarborlineStatValue>(x => x.Add(c => c.Class, className).AddUnmatched(attribute, value).AddChildContent("1"))
                    .AddChildContent<HarborlineStatLabel>(x => x.Add(c => c.Class, className).AddUnmatched(attribute, value).AddChildContent("l"))
                    .AddChildContent<HarborlineStatCaption>(x => x.Add(c => c.Class, className).AddUnmatched(attribute, value).AddChildContent("c"))
                    .AddChildContent<HarborlineStatTrend>(x => x.Add(c => c.Class, className).AddUnmatched(attribute, value).AddChildContent("t"))).Find(".hl-stat");
                Assert.Equal(Strings(expected.GetProperty("rootClasses")), root.ClassList.ToArray());
                var all = new[] { root }.Concat(root.Children).ToArray();
                Assert.Equal(expected.GetProperty("partsKeepClassAndAttribute").GetBoolean(), all.All(element => element.ClassList.Contains(className) && element.GetAttribute(attribute) == value));
                Assert.All(all, element => Assert.Null(element.GetAttribute("style")));
                return;
            }
            case "stat.projection-equivalence":
            {
                var cut = Render<HarborlineStat>(p => p.Add(x => x.Size, StatSize.Lg)
                    .AddChildContent<HarborlineStatValue>(x => x.AddChildContent("12"))
                    .AddChildContent<HarborlineStatLabel>(x => x.AddChildContent("overdue"))
                    .AddChildContent<HarborlineStatCaption>(x => x.Add(c => c.Direction, StatDirection.Up).Add(c => c.Tone, StatTone.Danger).AddChildContent("up 3")));
                cut.MarkupMatches("<div class=\"hl-stat\" data-size=\"lg\"><div class=\"hl-stat__value\">12</div><div class=\"hl-stat__label\">overdue</div><div class=\"hl-stat__caption\" data-direction=\"up\" data-tone=\"danger\"><svg class=\"hl-stat__icon\" viewBox=\"0 0 16 16\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M8 13V3M4 7l4-4 4 4\"></path></svg>up 3</div></div>");
                return;
            }
            default:
                throw new InvalidOperationException($"unhandled stat case {id}");
        }
    }

    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(value => value.GetString()!).ToArray();
    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);
    private static string Stylesheet() => File.ReadAllText(Repo("specs/modules/ui/hlp.ui.stat/style.css"));
    private static string Rule(string selector)
    {
        var match = System.Text.RegularExpressions.Regex.Match(Stylesheet(), @"(?:^|\n)" + System.Text.RegularExpressions.Regex.Escape(selector) + @" \{([^}]*)\}");
        return match.Success ? match.Groups[1].Value : string.Empty;
    }
    private static JsonElement[] AllCases() => JsonDocument.Parse(File.ReadAllText(Repo("conformance/hlp.ui.stat/fixtures.yaml"))).RootElement.GetProperty("cases").EnumerateArray().Select(value => value.Clone()).ToArray();
}
