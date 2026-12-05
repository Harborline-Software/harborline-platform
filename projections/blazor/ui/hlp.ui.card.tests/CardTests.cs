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

    // T-1317: the React lane (Card.parity.test.tsx) asserts these same literals.
    [Fact]
    public void RootSettingsHeaderPartsTitleLinkAndFooterMatchTheSharedLiteral()
    {
        var cut = Render<HarborlineCard>(p => p.Add(x => x.Tone, CardTone.Success).Add(x => x.Accent, CardAccent.Top).Add(x => x.Interactive, true).Add(x => x.Selected, true)
            .AddChildContent<HarborlineCardHeader>(h => h
                .AddChildContent<HarborlineCardMedia>(m => m.AddChildContent("M"))
                .AddChildContent<HarborlineCardOverline>(o => o.AddChildContent("Grounds"))
                .AddChildContent<HarborlineCardTitle>(t => t.Add(x => x.Href, "#team").AddChildContent("Devon"))
                .AddChildContent<HarborlineCardDescription>(d => d.Add(x => x.Lines, 2).AddChildContent("Two lines"))
                .AddChildContent<HarborlineCardActions>(a => a.AddChildContent("A")))
            .AddChildContent<HarborlineCardContent>(c => c.AddChildContent("Body"))
            .AddChildContent<HarborlineCardFooter>(f => f.AddChildContent("Foot")));
        cut.MarkupMatches("<div class=\"hl-card\" data-hl-variant=\"outlined\" data-hl-padding=\"md\" data-hl-orientation=\"vertical\" data-hl-separators=\"false\" data-hl-tone=\"success\" data-hl-accent=\"top\" data-hl-interactive=\"true\" data-hl-selected=\"true\"><div class=\"hl-card__header\" data-hl-padding=\"md\"><div class=\"hl-card__media\">M</div><p class=\"hl-card__overline\">Grounds</p><h3 class=\"hl-card__title\"><a class=\"hl-card__link\" href=\"#team\" aria-current=\"true\">Devon</a></h3><p class=\"hl-card__description\" data-hl-clamp=\"2\">Two lines</p><div class=\"hl-card__actions\">A</div></div><div class=\"hl-card__content\" data-hl-flex=\"false\" data-hl-padding=\"md\">Body</div><div class=\"hl-card__footer\" data-hl-padding=\"md\">Foot</div></div>");
        Assert.DoesNotContain("style", cut.Markup);
        Render<HarborlineCardTitle>(p => p.Add(x => x.Href, "#person").AddChildContent("Ola")).MarkupMatches("<h3 class=\"hl-card__title\"><a class=\"hl-card__link\" href=\"#person\">Ola</a></h3>");
    }

    [Fact]
    public void SelectedLinkAndClampBoundaries()
    {
        var cut = Render<HarborlineCard>(p => p.Add(x => x.Selected, true)
            .AddChildContent<HarborlineCardTitle>(t => t.Add(x => x.Href, "#access").AddChildContent("Access"))
            .AddChildContent<HarborlineCardDescription>(d => d.Add(x => x.Lines, 1).AddChildContent("One"))
            .AddChildContent<HarborlineCardDescription>(d => d.Add(x => x.Lines, 3).AddChildContent("Three")));
        Assert.Equal("true", cut.Find("a").GetAttribute("aria-current"));
        Assert.Equal("1", cut.FindAll(".hl-card__description")[0].GetAttribute("data-hl-clamp"));
        Assert.Equal("3", cut.FindAll(".hl-card__description")[1].GetAttribute("data-hl-clamp"));
    }

    [Fact]
    public void PlainRegionsOmitOptionalAttributes()
    {
        Render<HarborlineCardMedia>(p => p.AddChildContent("M")).MarkupMatches("<div class=\"hl-card__media\">M</div>");
        Render<HarborlineCardDescription>(p => p.AddChildContent("D")).MarkupMatches("<p class=\"hl-card__description\">D</p>");
        Render<HarborlineCardFooter>(p => p.AddChildContent("F")).MarkupMatches("<div class=\"hl-card__footer\" data-hl-padding=\"md\">F</div>");
        Render<HarborlineCard>(p => p.AddChildContent("Body")).MarkupMatches("<div class=\"hl-card\" data-hl-variant=\"outlined\" data-hl-padding=\"md\" data-hl-orientation=\"vertical\" data-hl-separators=\"false\">Body</div>");
    }

    // T-1317 PR #614 review: the stylesheet clamps only 1 to 3 lines, so another value must fail rather than silently not clamp.
    [Theory]
    [InlineData(0)]
    [InlineData(4)]
    [InlineData(-1)]
    public void DescriptionRejectsUnsupportedLineCounts(int lines)
    {
        var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineCardDescription>(p => p.Add(x => x.Lines, lines).AddChildContent("D")));
        Assert.Equal("card-description-lines-invalid", error.Message);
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
