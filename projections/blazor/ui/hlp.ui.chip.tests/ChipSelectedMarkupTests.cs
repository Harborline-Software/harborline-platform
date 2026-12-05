using Bunit;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed class ChipSelectedMarkupTests : BunitContext
{
 // T-1303 acceptance 1: the selected surface applies in every fill and chip shape.
 [Theory]
 [InlineData(true, false, true)] [InlineData(true, false, false)]
 [InlineData(true, true, true)] [InlineData(true, true, false)]
 [InlineData(false, true, true)] [InlineData(false, true, false)]
 [InlineData(false, false, true)] [InlineData(false, false, false)]
 public void SelectedMarkerAndClasses(bool removable, bool selectable, bool selected)
 {
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, 12).Add(x => x.Removable, removable).Add(x => x.Selectable, selectable).Add(x => x.Selected, selected));
  var root = cut.Find(".hl-chip");
  Assert.Contains("hl-chip", root.ClassList);
  var body = cut.Find(".hl-chip__body");
  Assert.Contains("hl-chip__body", body.ClassList);
  Assert.Equal(selected ? "true" : null, root.GetAttribute("data-hl-selected"));
  Assert.Equal(selected ? "true" : null, body.GetAttribute("data-hl-selected"));
  if (!removable) Assert.Contains("hl-chip", body.ClassList);
 }
 [Fact]
 public void RemoveStopsClickPropagation()
 {
  // T-1303 retains the original chip.remove-no-toggle conformance invariant.
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Removable, true));
  Assert.Contains("blazor:onclick:stopPropagation", cut.Markup, StringComparison.Ordinal);
 }
}
