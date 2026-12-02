using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class CardTests : BunitContext
{
    [Fact]
    public void SurfaceRegionsLogicalSeparatorsAndHeadingRemainComposable()
    {
        var cut = Render<HarborlineCard>(p => p.Add(x => x.Orientation, CardOrientation.Horizontal).Add(x => x.Separators, true).Add(x => x.Class, "consumer").AddChildContent<HarborlineCardHeader>(h => h.AddChildContent<HarborlineCardTitle>(t => t.Add(x => x.Level, 2).AddChildContent("Title"))).AddChildContent<HarborlineCardContent>(c => c.AddChildContent("Body")));
        Assert.Equal("horizontal", cut.Find(".hl-card").GetAttribute("data-hl-orientation"));
        Assert.Equal("true", cut.Find(".hl-card").GetAttribute("data-hl-separators"));
        Assert.Equal("Title", cut.Find("h2").TextContent);
        Assert.Equal("Body", cut.Find(".hl-card__content").TextContent);
        Assert.Null(cut.Find(".hl-card").GetAttribute("role"));
    }

    // T-1317 page-card-projection-parity and T-1316: the React lane (Card.parity.test.tsx) asserts these same literals.
    [Fact]
    public void MarkupMatchesTheSharedLiteral()
    {
        var cut = Render<HarborlineCard>(p => p.AddChildContent<HarborlineCardHeader>(h => h.AddChildContent<HarborlineCardTitle>(t => t.AddChildContent("Inspection summary"))).AddChildContent<HarborlineCardContent>(c => c.AddChildContent("Three rooms remain ready for review.")));
        cut.MarkupMatches("<div class=\"hl-card\" data-hl-variant=\"outlined\" data-hl-padding=\"md\" data-hl-orientation=\"vertical\" data-hl-separators=\"false\"><div class=\"hl-card__header\" data-hl-padding=\"md\"><h3 class=\"hl-card__title\">Inspection summary</h3></div><div class=\"hl-card__content\" data-hl-flex=\"false\" data-hl-padding=\"md\">Three rooms remain ready for review.</div></div>");
        Assert.DoesNotContain("style", cut.Markup);
    }

    [Fact]
    public void RegionsOutsideACardDefaultToMediumPadding()
    {
        Render<HarborlineCardHeader>(p => p.AddChildContent("Header")).MarkupMatches("<div class=\"hl-card__header\" data-hl-padding=\"md\">Header</div>");
        Render<HarborlineCardContent>(p => p.AddChildContent("Body")).MarkupMatches("<div class=\"hl-card__content\" data-hl-flex=\"false\" data-hl-padding=\"md\">Body</div>");
    }

    [Fact]
    public void HostPaddingAttributeDoesNotOverrideTheCardContext()
    {
        var cut = Render<HarborlineCard>(p => p.Add(x => x.Padding, CardPadding.Large).AddChildContent<HarborlineCardHeader>(h => h.AddUnmatched("data-hl-padding", "none").AddChildContent("Header")).AddChildContent<HarborlineCardContent>(c => c.AddUnmatched("data-hl-padding", "none").AddUnmatched("data-hl-flex", "true").AddChildContent("Body")));
        Assert.Equal("lg", cut.Find(".hl-card__header").GetAttribute("data-hl-padding"));
        Assert.Equal("lg", cut.Find(".hl-card__content").GetAttribute("data-hl-padding"));
        Assert.Equal("false", cut.Find(".hl-card__content").GetAttribute("data-hl-flex"));
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.card")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.card", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current; if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = System.Text.Json.JsonDocument.Parse(raw); Assert.StartsWith("card.", fixture.RootElement.GetProperty("id").GetString());
            Assert.Equal("outlined", Render<HarborlineCard>().Find(".hl-card").GetAttribute("data-hl-variant"));
        });
    }
}
