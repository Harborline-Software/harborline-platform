using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed class ChipCountTests : BunitContext
{
 // T-1303 acceptance 2 and 3: ticket literals are the oracle.
 [Theory]
 [InlineData(12, "Open 12")]
 [InlineData(0, "Open 0")]
 [InlineData("many", "Open many")]
 public void CountAppearsInNameAndText(object count, string expected)
 {
  var cut = Render<DynamicComponent>(p => p.Add(x => x.Type, typeof(HarborlineChip)).Add(x => x.Parameters, new Dictionary<string, object> { ["Text"] = "Open", ["Count"] = count }));
  var body = cut.Find(".hl-chip__body");
  Assert.Equal(expected, body.GetAttribute("aria-label"));
  Assert.Contains(count.ToString()!, body.TextContent);
 }
 [Theory]
 [InlineData(-1)] [InlineData(1.5)] [InlineData("")] [InlineData("   ")]
 public void InvalidCountThrows(object count)
 {
  var error = Assert.Throws<InvalidOperationException>(() => Render<DynamicComponent>(p => p.Add(x => x.Type, typeof(HarborlineChip)).Add(x => x.Parameters, new Dictionary<string, object> { ["Text"] = "Open", ["Count"] = count })));
  Assert.Contains("invalid-count", error.Message);
 }
}
