using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed class ChipCountTests : BunitContext
{
 [Theory]
 [InlineData(null)] [InlineData("")] [InlineData("   ")]
 public void BlankAccessibleLabelUsesVisibleText(string? label)
 {
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, 12).Add(x => x.AriaLabel, label));
  Assert.Equal("Open 12", cut.Find(".hl-chip__body").GetAttribute("aria-label"));
 }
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
 [Fact]
 public void LargeIntegerCountKeepsItsExactDigits()
 {
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, 9007199254740993L));
  Assert.Equal("Open 9007199254740993", cut.Find(".hl-chip__body").GetAttribute("aria-label"));
  Assert.Equal("9007199254740993", cut.Find(".hl-chip__count").TextContent);
 }
 [Fact]
 public void UnsignedAndDecimalCountsKeepTheirExactDigits()
 {
  var unsigned = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, ulong.MaxValue));
  Assert.Equal("Open 18446744073709551615", unsigned.Find(".hl-chip__body").GetAttribute("aria-label"));
  var exact = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, 9007199254740993.00m));
  Assert.Equal("Open 9007199254740993", exact.Find(".hl-chip__body").GetAttribute("aria-label"));
 }
 [Fact]
 public void FractionalDecimalCountIsRejectedWithoutRounding()
 {
  var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, 1.0000000000000000000000000001m)));
  Assert.Contains("invalid-count", error.Message);
 }
 [Theory]
 [InlineData(-1)] [InlineData(1.5)] [InlineData("")] [InlineData("   ")]
 public void InvalidCountThrows(object count)
 {
  var error = Assert.Throws<InvalidOperationException>(() => Render<DynamicComponent>(p => p.Add(x => x.Type, typeof(HarborlineChip)).Add(x => x.Parameters, new Dictionary<string, object> { ["Text"] = "Open", ["Count"] = count })));
  Assert.Contains("invalid-count", error.Message);
 }
 [Theory]
 [InlineData(false)] [InlineData(true)]
 public void NonSelectableCountHasTextWithoutProhibitedLabel(bool removable)
 {
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Visible").Add(x => x.AriaLabel, "Open").Add(x => x.Count, 12).Add(x => x.Selectable, false).Add(x => x.Removable, removable));
  var body = cut.Find(".hl-chip__body");
  Assert.Null(body.GetAttribute("aria-label"));
  Assert.Equal("true", body.QuerySelector(".hl-chip__text")!.GetAttribute("aria-hidden"));
  Assert.Equal("Open", body.QuerySelector(".hl-chip__sr-only")!.TextContent);
  Assert.Equal("12", body.QuerySelector(".hl-chip__count")!.TextContent);
 }
 [Fact]
 public void WhitespaceLabelWithoutCountUsesText()
 {
  var cut = Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.AriaLabel, "   "));
  Assert.Null(cut.Find(".hl-chip__body").GetAttribute("aria-label"));
  Assert.Equal("Open", cut.Find(".hl-chip__body").TextContent);
 }
 [Theory]
 [InlineData(9007199254740992f)]
 [InlineData(1e21f)]
 public void UnsafeSinglePrecisionCountIsRejected(float count)
 {
  var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, count)));
  Assert.Contains("invalid-count", error.Message);
 }
 [Theory]
 [InlineData(double.NaN)] [InlineData(double.PositiveInfinity)] [InlineData(double.NegativeInfinity)]
 public void NonFiniteCountIsRejected(double count)
 {
  var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineChip>(p => p.Add(x => x.Text, "Open").Add(x => x.Count, count)));
  Assert.Contains("invalid-count", error.Message);
 }
}
