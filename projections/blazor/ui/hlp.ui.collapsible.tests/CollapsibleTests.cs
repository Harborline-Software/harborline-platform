using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class CollapsibleTests : BunitContext
{
    [Fact]
    public void TitledPanelRelationshipsAndUncontrolledToggleMatchContract()
    {
        var calls = new List<bool>();
        var cut = Render<HarborlineCollapsible>(p => p
            .Add(x => x.Title, "Settings")
            .Add(x => x.Subtitle, "Optional configuration")
            .Add(x => x.OpenChanged, calls.Add)
            .Add(x => x.Class, "consumer")
            .AddUnmatched("dir", "rtl")
            .AddChildContent("Body"));
        var button = cut.Find("button");
        Assert.Equal("false", button.GetAttribute("aria-expanded"));
        AssertTriggerNamedAndWired(cut, "Settings", "Optional configuration");
        button.Click();
        Assert.Equal([true], calls);
        Assert.Equal("true", cut.Find("button").GetAttribute("aria-expanded"));
        AssertTriggerNamedAndWired(cut, "Settings", "Optional configuration");
        Assert.Contains("consumer", cut.Find(".hl-collapsible").ClassList);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    public void WithoutASubtitleTheTriggerHasNoDescription(string? subtitle)
    {
        var cut = Render<HarborlineCollapsible>(p => p.Add(x => x.Title, "Settings").Add(x => x.Subtitle, subtitle));
        AssertTriggerNamedAndWired(cut, "Settings", "");
    }

    [Fact]
    public void TwoCollapsiblesOnOnePageKeepTheirIdsApart()
    {
        string[] titles = ["Settings", "Advanced"];
        var cut = Render(builder =>
        {
            foreach (var title in titles)
            {
                builder.OpenComponent<HarborlineCollapsible>(0);
                builder.AddAttribute(1, nameof(HarborlineCollapsible.Title), title);
                builder.AddAttribute(2, nameof(HarborlineCollapsible.Subtitle), $"{title} options");
                builder.CloseComponent();
            }
        });
        Accname.AssertIdReferencesResolve(cut);
        var triggers = cut.FindAll(".hl-collapsible__trigger");
        var regions = cut.FindAll("[role=region]");
        Assert.Equal(["Settings", "Advanced"], triggers.Select(Accname.AccessibleName));
        Assert.Equal(["Settings options", "Advanced options"], triggers.Select(Accname.AccessibleDescription));
        Assert.Equal(["Settings", "Advanced"], regions.Select(Accname.AccessibleName));
        Accname.AssertReferences(triggers[0], "aria-controls", regions[0]);
        Accname.AssertReferences(triggers[1], "aria-controls", regions[1]);
    }

    // The trigger is named by the title alone, through aria-labelledby, and described by the subtitle; it
    // controls the region, which the same title names. Ids resolve, once each, and the region is hidden
    // exactly when the trigger reports aria-expanded="false".
    private static void AssertTriggerNamedAndWired(IRenderedComponent<HarborlineCollapsible> cut, string name, string description)
    {
        Accname.AssertIdReferencesResolve(cut);
        var trigger = cut.Find(".hl-collapsible__trigger");
        var region = cut.Find("[role=region]");
        Assert.Equal(name, Accname.AccessibleName(trigger));
        Assert.Equal(description, Accname.AccessibleDescription(trigger));
        Accname.AssertReferences(trigger, "aria-labelledby", cut.Find(".hl-collapsible__title"));
        Accname.AssertReferences(trigger, "aria-controls", region);
        Assert.Equal(name, Accname.AccessibleName(region));
        var expanded = trigger.GetAttribute("aria-expanded");
        Assert.True(expanded is "true" or "false", $"trigger: aria-expanded is {expanded ?? "absent"}");
        Assert.True(region.HasAttribute("hidden") == (expanded == "false"),
            $"region: hidden must be the inverse of the trigger's aria-expanded=\"{expanded}\"");
    }

    [Fact]
    public void HeaderActionDoesNotToggleAndMissingTitleFailsClosed()
    {
        var actionCalls = 0;
        var openCalls = 0;
        var cut = Render<HarborlineCollapsible>(p => p
            .Add(x => x.Title, "Settings")
            .Add(x => x.OpenChanged, _ => openCalls++)
            .Add(x => x.HeaderActions, builder =>
            {
                builder.OpenElement(0, "button");
                builder.AddAttribute(1, "type", "button");
                builder.AddAttribute(2, "onclick", Microsoft.AspNetCore.Components.EventCallback.Factory.Create(this, () => actionCalls++));
                builder.AddContent(3, "Action");
                builder.CloseElement();
            }));
        cut.Find(".hl-collapsible__actions button").Click();
        Assert.Equal(1, actionCalls);
        Assert.Equal(0, openCalls);
        Assert.ThrowsAny<Exception>(() => Render<HarborlineCollapsible>());
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.collapsible")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.collapsible", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current;
            if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = System.Text.Json.JsonDocument.Parse(raw);
            var id = fixture.RootElement.GetProperty("id").GetString()!;
            Assert.StartsWith("collapsible.", id);
            Assert.Equal("button", Render<HarborlineCollapsible>(p => p.Add(x => x.Title, "Settings")).Find("button").GetAttribute("type"));
            var input = fixture.RootElement.GetProperty("input");
            var expected = fixture.RootElement.GetProperty("expected");
            if (id == "collapsible.title-content") TitleContent(input, expected);
            if (id == "collapsible.heading-level") HeadingLevel(input, expected);
            if (id == "collapsible.heading-level-invalid") foreach (var level in input.GetProperty("headingLevels").EnumerateArray())
                Assert.Equal(expected.GetProperty("error").GetString(), Assert.Throws<InvalidOperationException>(() => Render<HarborlineCollapsible>(p => p.Add(x => x.Title, "Settings").Add(x => x.HeadingLevel, level.GetInt32()))).Message);
            if (id == "collapsible.blank-subtitle")
            {
                var seen = input.GetProperty("subtitles").EnumerateArray().Select(sub => Render<HarborlineCollapsible>(p => p.Add(x => x.Title, input.GetProperty("title").GetString()).Add(x => x.Subtitle, sub.GetString()))).ToArray();
                Assert.Equal(expected.GetProperty("subtitleSpans").EnumerateArray().Select(x => x.GetInt32()).ToArray(), seen.Select(c => c.FindAll(".hl-collapsible__subtitle").Count).ToArray());
                Assert.Equal(expected.GetProperty("describedBy").EnumerateArray().Select(x => x.GetBoolean()).ToArray(), seen.Select(c => c.Find("button").HasAttribute("aria-describedby")).ToArray());
            }
            if (id == "collapsible.boolean-title")
            {
                // Blazor's Title is a string and TitleContent a fragment, so a boolean title cannot be passed; the shared
                // half of the case is that a title of 0 is valid and renders as text.
                Assert.Equal(typeof(string), typeof(HarborlineCollapsible).GetProperty(nameof(HarborlineCollapsible.Title))!.PropertyType);
                Assert.Equal(expected.GetProperty("zeroTitleText").GetString(), Render<HarborlineCollapsible>(p => p.Add(x => x.Title, input.GetProperty("validRichTitle").GetInt32().ToString(System.Globalization.CultureInfo.InvariantCulture))).Find(".hl-collapsible__title").TextContent);
            }
            if (id == "collapsible.markup")
            {
                var cut = Render<HarborlineCollapsible>(p => p.Add(x => x.Title, input.GetProperty("title").GetString()).Add(x => x.HeadingLevel, input.GetProperty("headingLevel").GetInt32()).AddChildContent(input.GetProperty("content").GetString()!));
                Assert.Equal(expected.GetProperty("canonical").GetString(), Canonical(cut.Find(".hl-collapsible")));
            }
        });
    }

    private void TitleContent(JsonElement input, JsonElement expected)
    {
        var text = input.GetProperty("titleText").GetString();
        var strong = input.GetProperty("elementText").GetString();
        var cut = Render<HarborlineCollapsible>(p => p.Add(x => x.DefaultOpen, true).Add(x => x.TitleContent, b => { b.AddContent(0, text); b.OpenElement(1, "strong"); b.AddContent(2, strong); b.CloseElement(); }).AddChildContent("Content"));
        var title = cut.Find(".hl-collapsible__title");
        Assert.Equal(expected.GetProperty("titleChildTag").GetString(), title.Children[0].TagName);
        Assert.Equal(expected.GetProperty("titleText").GetString(), title.TextContent);
        Assert.Equal(expected.GetProperty("regionNamedByTitle").GetBoolean(), cut.Find("[role=region]").GetAttribute("aria-labelledby") == title.Id);
        Assert.Equal(title.Id, cut.Find("button").GetAttribute("aria-labelledby"));
    }

    private void HeadingLevel(JsonElement input, JsonElement expected)
    {
        var title = input.GetProperty("title").GetString()!;
        var cut = Render<HarborlineCollapsible>(p => p.Add(x => x.Title, title).Add(x => x.HeadingLevel, input.GetProperty("headingLevel").GetInt32())
            .Add(x => x.HeaderActions, b => { b.OpenElement(0, "button"); b.AddAttribute(1, "type", "button"); b.AddContent(2, "Act"); b.CloseElement(); }));
        var heading = cut.Find(".hl-collapsible__heading");
        Assert.Equal(expected.GetProperty("headingTag").GetString(), heading.TagName);
        Assert.Contains(expected.GetProperty("headingClass").GetString()!, heading.ClassList);
        Assert.Equal(expected.GetProperty("triggerParentTag").GetString(), cut.Find(".hl-collapsible__trigger").ParentElement!.TagName);
        Assert.Equal(expected.GetProperty("actionsInsideHeading").GetBoolean(), heading.QuerySelector(".hl-collapsible__actions") is not null);
        var others = input.GetProperty("levels").EnumerateArray().Select(l => Render<HarborlineCollapsible>(p => p.Add(x => x.Title, title).Add(x => x.HeadingLevel, l.GetInt32())).Find(".hl-collapsible__heading").TagName).ToArray();
        Assert.Equal(expected.GetProperty("otherTags").EnumerateArray().Select(x => x.GetString()).ToArray(), others);
        Assert.Equal(expected.GetProperty("withoutLevelHeadings").GetInt32(), Render<HarborlineCollapsible>(p => p.Add(x => x.Title, title)).FindAll("h1, h2, h3, h4, h5, h6").Count);
    }

    // The same canonical form the React lane computes: attributes sorted by name, generated id references
    // renamed id-1, id-2 in order of first use, whitespace-only text and comments dropped, bUnit's blazor:* markers dropped.
    private static string Canonical(IElement root)
    {
        var ids = new Dictionary<string, string>(StringComparer.Ordinal);
        string Id(string value) => ids.TryGetValue(value, out var known) ? known : ids[value] = $"id-{ids.Count + 1}";
        static string Escape(string value) => value.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");
        var output = new StringBuilder();
        void Walk(INode node)
        {
            if (node is IText text)
            {
                var value = Regex.Replace(text.Data, @"\s+", " ").Trim();
                if (value.Length > 0) output.Append(Escape(value));
                return;
            }
            if (node is not IElement element) return;
            output.Append('<').Append(element.LocalName);
            foreach (var attribute in element.Attributes.Where(a => !a.Name.StartsWith("blazor:", StringComparison.Ordinal)).OrderBy(a => a.Name, StringComparer.Ordinal))
            {
                var value = attribute.Name is "id" or "aria-labelledby" or "aria-controls" ? Id(attribute.Value) : attribute.Value;
                output.Append(' ').Append(attribute.Name).Append("=\"").Append(Escape(value)).Append('"');
            }
            output.Append('>');
            foreach (var child in element.ChildNodes) Walk(child);
            output.Append("</").Append(element.LocalName).Append('>');
        }
        Walk(root);
        return output.ToString();
    }
}
