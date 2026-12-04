using Bunit;
using Microsoft.AspNetCore.Components.Web;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed class ChipTests:BunitContext
{
 [Fact] public void DefaultsAndControlledSelectionMatch(){var requested=new List<bool>();var cut=Render<HarborlineChip>(p=>p.Add(x=>x.Text,"Priority").Add(x=>x.Selected,false).Add(x=>x.SelectedChanged,v=>requested.Add(v)));Assert.Equal("false",cut.Find(".hl-chip").GetAttribute("data-selected"));cut.Find(".hl-chip__body").Click();Assert.Equal([true],requested);Assert.Equal("false",cut.Find(".hl-chip").GetAttribute("data-selected"));}
 [Fact] public async Task RemovalIsSiblingAndDoesNotToggle(){var remove=0;var select=0;var cut=Render<HarborlineChip>(p=>p.Add(x=>x.Text,"Priority").Add(x=>x.Removable,true).Add(x=>x.OnRemove,()=>remove++).Add(x=>x.SelectedChanged,_=>select++));Assert.Equal(2,cut.FindAll("button").Count);await cut.Find(".hl-chip__remove").KeyDownAsync(new KeyboardEventArgs{Key="Delete"});Assert.Equal(1,remove);Assert.Equal(0,select);}
 [Theory,Trait("ModuleConformance","hlp.ui.chip")] [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.chip", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw=SharedFixtureBatch.Current;if(string.IsNullOrWhiteSpace(raw))return;using var fixture=System.Text.Json.JsonDocument.Parse(raw);var root=fixture.RootElement;Assert.StartsWith("chip.",root.GetProperty("id").GetString());
            if(caseId is "chip.count-number" or "chip.count-zero" or "chip.count-string" or "chip.count-max-safe-integer" or "chip.count-exact-quoted-digits") {
                var input=root.GetProperty("input"); var value=input.GetProperty("count"); object count=value.ValueKind==System.Text.Json.JsonValueKind.String ? value.GetString()! : value.GetDouble();
                var cut=Render<HarborlineChip>(p=>p.Add(x=>x.Text,input.GetProperty("text").GetString()).Add(x=>x.Count,count));
                var body=cut.Find(".hl-chip__body"); Assert.Equal(root.GetProperty("expected").GetProperty("accessibleName").GetString(),body.GetAttribute("aria-label")); Assert.Equal(root.GetProperty("expected").GetProperty("text").GetString(),cut.Find(".hl-chip__count").TextContent); return;
            }
            if(caseId=="chip.invalid-count") { foreach(var value in root.GetProperty("input").GetProperty("values").EnumerateArray()) {object count=value.ValueKind==System.Text.Json.JsonValueKind.String?value.GetString()!:value.GetDouble(); var error=Assert.Throws<InvalidOperationException>(()=>Render<HarborlineChip>(p=>p.Add(x=>x.Text,"Open").Add(x=>x.Count,count)));Assert.Contains(root.GetProperty("expected").GetProperty("error").GetString()!,error.Message);} return; }
            Assert.NotNull(Render<HarborlineChip>(p=>p.Add(x=>x.Text,"Chip")));
        });
    }
}
