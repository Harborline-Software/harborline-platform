using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class PageTests : BunitContext
{
    [Fact] public void DefaultsOwnHeaderButNeverMain(){var cut=Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Health").AddChildContent("Body"));Assert.Single(cut.FindAll("header"));Assert.Empty(cut.FindAll("main"));Assert.Equal("Health",cut.Find("h1").TextContent);Assert.Equal("0",cut.Find("section").GetAttribute("tabindex"));Assert.Equal("true",cut.Find("header").GetAttribute("data-hl-sticky"));}
    [Fact] public void HeadingAndPaddingAreClosed(){var cut=Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Health").Add(x=>x.HeadingLevel,PageHeadingLevel.H3).Add(x=>x.BodyPadding,PageBodyPadding.Lg));Assert.Equal("Health",cut.Find("h3").TextContent);Assert.Equal("lg",cut.Find("section").GetAttribute("data-hl-padding"));}
    [Fact] public void RootAndBodyClassesStaySeparated(){var cut=Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Health").Add(x=>x.Class,"root-owner").Add(x=>x.BodyClass,"body-owner"));Assert.Contains("root-owner",cut.Find(".hl-page").ClassList);Assert.DoesNotContain("body-owner",cut.Find(".hl-page").ClassList);Assert.Contains("body-owner",cut.Find("section").ClassList);}
    // T-1317 page-card-projection-parity: the React lane (Page.parity.test.tsx) asserts these same literals.
    [Fact] public void MarkupMatchesTheSharedLiteral(){var cut=Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Campus tasks").Add(x=>x.Subtitle,(RenderFragment)(b=>b.AddContent(0,"Open work at this place"))).Add(x=>x.Actions,(RenderFragment)(b=>b.AddMarkupContent(0,"<button type=\"button\">New task</button>"))).Add(x=>x.ChildContent,(RenderFragment)(b=>b.AddMarkupContent(0,"<p>Body</p>"))));cut.MarkupMatches("<div class=\"hl-page\"><header class=\"hl-page__header\" data-hl-sticky=\"true\"><div class=\"hl-page__heading-copy\"><h1 class=\"hl-page__title\">Campus tasks</h1><div class=\"hl-page__subtitle\">Open work at this place</div></div><div class=\"hl-page__actions\"><button type=\"button\">New task</button></div></header><section tabindex=\"0\" class=\"hl-page__body\" data-hl-padding=\"md\"><p>Body</p></section></div>");Assert.DoesNotContain("style=",cut.Markup);Assert.DoesNotContain("data-sticky",cut.Markup);}
    [Fact] public void OptionMarkupMatchesTheSharedLiteral(){var cut=Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Campus tasks").Add(x=>x.HeadingLevel,PageHeadingLevel.H2).Add(x=>x.Sticky,false).Add(x=>x.BodyPadding,PageBodyPadding.Lg).AddChildContent("Body"));cut.MarkupMatches("<div class=\"hl-page\"><header class=\"hl-page__header\"><div class=\"hl-page__heading-copy\"><h2 class=\"hl-page__title\">Campus tasks</h2></div></header><section tabindex=\"0\" class=\"hl-page__body\" data-hl-padding=\"lg\">Body</section></div>");}
    [Theory,Trait("ModuleConformance","hlp.ui.page")] [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.page", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            AssertFixturePrefix("page.");Assert.NotNull(Render<HarborlinePage>(p=>p.Add(x=>x.Title,"Page")));
        });
    }
    private static void AssertFixturePrefix(string prefix){var raw=SharedFixtureBatch.Current;if(string.IsNullOrWhiteSpace(raw))return;using var fixture=System.Text.Json.JsonDocument.Parse(raw);Assert.StartsWith(prefix,fixture.RootElement.GetProperty("id").GetString());}
}
