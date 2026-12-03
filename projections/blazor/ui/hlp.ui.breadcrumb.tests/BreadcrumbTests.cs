using System.Text.Json;
using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Components.Navigation;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class BreadcrumbTests : BunitContext
{
    [Theory]
    [InlineData("javascript:void(0)")][InlineData("//example.invalid/")][InlineData("data:text/html,x")][InlineData("vbscript:msgbox(1)")][InlineData(" /safe")][InlineData("/\\evil")][InlineData("/bad\npath")][InlineData("https://")]
    public void UnsafeBreadcrumbIsText(string href)
    {
        var cut = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, [new("a", "Unsafe", href), new("b", "Current")]));
        Assert.Empty(cut.FindAll("a"));
        Assert.Equal("Unsafe", cut.Find(".hl-breadcrumb__text").TextContent);
    }

    private static readonly IReadOnlyList<HarborlineBreadcrumbItem> Items =
    [
        new("home", "Home", "/"),
        new("section", "Section", "/section", false),
        new("current", "Current"),
    ];

    // The shared fixture is the authority: read the declared case, drive the render from its
    // `input`, and assert its `expected`. A test that parses the injected document and then renders
    // a hardcoded list is not consuming the fixture -- mutating `expected` leaves it green.
    private static JsonElement Case(string id)
    {
        var injected = SharedFixtureBatch.Current;
        if (!string.IsNullOrWhiteSpace(injected))
        {
            var value = JsonDocument.Parse(injected).RootElement;
            if (value.GetProperty("id").GetString() == id) return value;
        }

        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "catalog", "modules.yaml")))
        {
            directory = directory.Parent;
        }

        if (directory is null) throw new InvalidOperationException("missing-repository-root");
        var path = Path.Combine(directory.FullName, "conformance", "hlp.ui.breadcrumb", "fixtures.yaml");
        foreach (var candidate in JsonDocument.Parse(File.ReadAllText(path)).RootElement.GetProperty("cases").EnumerateArray())
        {
            if (candidate.GetProperty("id").GetString() == id) return candidate.Clone();
        }

        throw new InvalidOperationException($"missing-neutral-fixture: {id}");
    }

    // Cases that declare no `items`, or declare them as bare labels, keep the shared list; every
    // case that declares object items -- including the empty array -- drives the render from them.
    private static IReadOnlyList<HarborlineBreadcrumbItem> ItemsOf(JsonElement fixture)
    {
        if (!fixture.GetProperty("input").TryGetProperty("items", out var declared)) return Items;
        var items = new List<HarborlineBreadcrumbItem>();
        var index = 0;
        foreach (var item in declared.EnumerateArray())
        {
            if (item.ValueKind != JsonValueKind.Object) return Items;
            items.Add(new HarborlineBreadcrumbItem(
                item.TryGetProperty("id", out var id) ? id.GetString()! : $"item-{index}",
                item.GetProperty("label").GetString()!,
                item.TryGetProperty("href", out var href) ? href.GetString() : null,
                item.TryGetProperty("current", out var current) ? current.GetBoolean() : null));
            index++;
        }

        return items;
    }

    [Theory]
    [InlineData("/path")][InlineData("./path")][InlineData("../path")][InlineData("?q=1")][InlineData("#section")][InlineData("http://example.invalid/a")][InlineData("https://example.invalid/a")]
    public void AllowedBreadcrumbRemainsALink(string href)
    {
        var cut = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, [new("a", "Safe", href), new("b", "Current")]));
        Assert.Equal(href, cut.Find("a").GetAttribute("href"));
    }

    [Fact]
    public void OrderedTrailInfersCurrentAndPreservesHostAttributes()
    {
        var cut = Render<HarborlineBreadcrumb>(p => p
            .Add(x => x.Items, Items)
            .Add(x => x.AccessibleLabel, "Location")
            .Add(x => x.Class, "consumer")
            .AddUnmatched("dir", "rtl")
            .AddUnmatched("data-case", "shared"));
        Assert.Equal("Location", cut.Find("nav").GetAttribute("aria-label"));
        Assert.Equal(2, cut.FindAll("a").Count);
        Assert.Equal("page", cut.Find("[aria-current=page]").GetAttribute("aria-current"));
        Assert.Equal(2, cut.FindAll(".hl-breadcrumb__separator").Count);
        Assert.Contains("consumer", cut.Find("nav").ClassList);
        Assert.Equal("rtl", cut.Find("nav").GetAttribute("dir"));
    }

    // T-1317 parity with the React projection: no consumer style means no style attribute at all,
    // and the default divider icon is hidden and unfocusable as React draws it.
    [Fact]
    public void WithoutAConsumerStyleTheLandmarkCarriesNoStyleAttribute()
    {
        var cut = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, Items));
        Assert.False(cut.Find("nav").HasAttribute("style"));

        var styled = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, Items).Add(x => x.Style, "color: red"));
        Assert.Equal("color: red", styled.Find("nav").GetAttribute("style"));
    }

    [Fact]
    public void TheDefaultDividerIconIsHiddenAndUnfocusable()
    {
        var cut = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, Items));
        var icon = cut.Find(".hl-breadcrumb__separator-icon");
        Assert.Equal("true", icon.GetAttribute("aria-hidden"));
        Assert.Equal("false", icon.GetAttribute("focusable"));
    }

    // Ticket 124: an empty trail is a refusal to render, so there is no landmark, no list and no
    // text -- not an empty <nav> for assistive technology to announce.
    [Fact]
    public void EmptyTrailRendersNothingAtAll()
    {
        var fixture = Case("breadcrumb.empty");
        Assert.False(fixture.GetProperty("expected").GetProperty("rendered").GetBoolean());

        var cut = Render<HarborlineBreadcrumb>(p => p
            .Add(x => x.Items, ItemsOf(fixture))
            .Add(x => x.AccessibleLabel, "Location")
            .Add(x => x.Class, "consumer"));
        Assert.Empty(cut.Markup.Trim());
        Assert.Empty(cut.FindAll("nav"));
        Assert.Empty(cut.FindAll("ol"));
    }

    [Fact]
    public void ABlankAccessibleLabelFallsBackToBreadcrumb()
    {
        var cut = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, Items).Add(x => x.AccessibleLabel, "   "));
        Assert.Equal("Breadcrumb", cut.Find("nav").GetAttribute("aria-label"));
        var trimmed = Render<HarborlineBreadcrumb>(p => p.Add(x => x.Items, Items).Add(x => x.AccessibleLabel, "  Location  "));
        Assert.Equal("Location", trimmed.Find("nav").GetAttribute("aria-label"));
    }

    [Fact]
    public void EmptyTrailRendersNothingEvenWithALeadingSlot()
    {
        var cut = Render<HarborlineBreadcrumb>(p => p
            .Add(x => x.Items, Array.Empty<HarborlineBreadcrumbItem>())
            .Add(x => x.Leading, (RenderFragment)(b => b.AddContent(0, "Acme"))));
        Assert.Empty(cut.Markup.Trim());
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.breadcrumb")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.breadcrumb", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current;
            if (string.IsNullOrWhiteSpace(raw)) return;

            var fixture = JsonDocument.Parse(raw).RootElement;
            var id = fixture.GetProperty("id").GetString();
            Assert.StartsWith("breadcrumb.", id);

            var expected = fixture.GetProperty("expected");
            var leading = fixture.GetProperty("input").TryGetProperty("leading", out var declaredLeading) ? declaredLeading.GetString() : null;
            var cut = Render<HarborlineBreadcrumb>(p => p
                .Add(x => x.Items, ItemsOf(fixture))
                .Add(x => x.Leading, leading is null ? null : (RenderFragment)(b => { b.OpenElement(0, "b"); b.AddContent(1, leading); b.CloseElement(); })));

            if (expected.TryGetProperty("rendered", out var rendered) && !rendered.GetBoolean())
            {
                Assert.Empty(cut.Markup.Trim());
                return;
            }

            Assert.NotEmpty(cut.FindAll("nav"));
            if (expected.TryGetProperty("separators", out var separators))
            {
                Assert.Equal(separators.GetInt32(), cut.FindAll(".hl-breadcrumb__separator").Count);
            }

            Assert.Equal("page", cut.Find("[aria-current=page]").GetAttribute("aria-current"));

            if (id == "breadcrumb.leading")
            {
                var slot = cut.Find($".{expected.GetProperty("leadingClass").GetString()}");
                Assert.Equal(expected.GetProperty("leadingText").GetString(), slot.TextContent);
                Assert.Contains(expected.GetProperty("rootClass").GetString()!, cut.Find("nav").ClassList);
                Assert.Equal("OL", slot.NextElementSibling?.TagName);
                Assert.Null(slot.Closest("li"));
                Assert.Equal(expected.GetProperty("listItems").GetInt32(), cut.FindAll("li").Count);
                Assert.Equal(expected.GetProperty("current").GetString(), cut.Find("[aria-current=page]").TextContent);
                return;
            }
            if (id == "breadcrumb.leading-absent")
            {
                Assert.Equal(expected.GetProperty("leadingElements").GetInt32(), cut.FindAll(".hl-breadcrumb__leading").Count);
                Assert.Equal(expected.GetProperty("rootHasLeadingClass").GetBoolean(), cut.Find("nav").ClassList.Contains(expected.GetProperty("rootClass").GetString()!));
                return;
            }

            if (id != "breadcrumb.current-class") return;
            Assert.Equal(Classes(expected, "currentClasses"), cut.Find("[aria-current=page]").ClassList);

            // The parity this case exists to prove needs both kinds of text span in one trail: the
            // current one carries the modifier, every other one carries the base class alone.
            var plain = cut.FindAll(".hl-breadcrumb__text:not([aria-current])");
            Assert.NotEmpty(plain);
            foreach (var span in plain) Assert.Equal(Classes(expected, "textClasses"), span.ClassList);
        });
    }

    private static string[] Classes(System.Text.Json.JsonElement expected, string property) =>
        expected.GetProperty(property).EnumerateArray().Select(value => value.GetString()!).ToArray();
}
