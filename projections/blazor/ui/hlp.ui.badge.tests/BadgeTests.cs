using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed class BadgeTests : BunitContext
{
    [Fact] public void AxesOverlayAndLiveRegionMatch(){var cut=Render<HarborlineBadge>(p=>p.Add(x=>x.ThemeColor,BadgeThemeColor.Success).Add(x=>x.FillMode,BadgeFillMode.Outline).Add(x=>x.Rounded,BadgeRounded.Full).Add(x=>x.Align,new BadgeAlign(BadgeHorizontal.End,BadgeVertical.Top)).Add(x=>x.Position,BadgePosition.Edge).Add(x=>x.AnnounceChanges,true).AddChildContent("3 updates"));Assert.Contains("hl-badge--success",cut.Find(".hl-badge").ClassList);Assert.Equal("polite",cut.Find("[aria-live]").GetAttribute("aria-live"));}
    [Fact] public void ExplicitAxesOverrideDeprecatedAliases(){var cut=Render<HarborlineBadge>(p=>p.Add(x=>x.Appearance,BadgeAppearance.Solid).Add(x=>x.FillMode,BadgeFillMode.Outline).Add(x=>x.Shape,BadgeShape.Pill).Add(x=>x.Rounded,BadgeRounded.None).AddChildContent("Status"));Assert.Equal("outline",cut.Find(".hl-badge").GetAttribute("data-hl-fill"));Assert.Contains("hl-badge--rounded-none",cut.Find(".hl-badge").ClassList);}
    // T-1317: the React lane (Badge.test.tsx) asserts the same literals.
    [Fact] public void DashedBorderIsAnIndependentAxis()
    {
        Render<HarborlineBadge>(p=>p.Add(x=>x.FillMode,BadgeFillMode.Outline).Add(x=>x.Rounded,BadgeRounded.Full).Add(x=>x.Dashed,true).AddChildContent("1 open role")).MarkupMatches("<span dir=\"ltr\" class=\"hl-badge hl-badge--md hl-badge--outline hl-badge--rounded-full hl-badge--default hl-badge--dashed\" data-hl-fill=\"outline\">1 open role</span>");
        Assert.DoesNotContain("hl-badge--dashed",Render<HarborlineBadge>(p=>p.Add(x=>x.FillMode,BadgeFillMode.Outline).AddChildContent("1 open role")).Find(".hl-badge").ClassList);
    }
    [Theory,Trait("ModuleConformance","hlp.ui.badge")] [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.badge", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw=SharedFixtureBatch.Current;if(string.IsNullOrWhiteSpace(raw))return;using var fixture=System.Text.Json.JsonDocument.Parse(raw);Assert.StartsWith("badge.",fixture.RootElement.GetProperty("id").GetString());Assert.Contains("Draft",Render<HarborlineBadge>(p=>p.AddChildContent("Draft")).Markup);
        });
    }
}
