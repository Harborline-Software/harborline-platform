using System.Text.Json;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.DataDisplay;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.avatar/fixtures.yaml),
// which the component never reads; its colours and pixel sizes are the DES-0008 prototype's.
public sealed class AvatarTests : BunitContext
{
    [Fact]
    public void NonePresenceOmitsPresenceLabel()
    {
        var root = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Presence, AvatarPresence.None).Add(x => x.PresenceLabel, "Away")).Find(".hl-avatar");
        Assert.Equal("Ada Lovelace", root.GetAttribute("aria-label"));
    }
    [Fact]
    public void SharedImageUrlPolicy()
    {
        using var cases = JsonDocument.Parse(File.ReadAllText(Repo("conformance/hlp.ui.safe-url/fixtures.json")));
        foreach (var item in cases.RootElement.EnumerateArray())
        {
            var url = item.GetProperty("url").GetString()!;
            var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Src, url));
            Assert.Equal(item.GetProperty("allowed").GetBoolean(), cut.FindAll("img").Count == 1);
        }
    }

    [Theory]
    [InlineData("//example.invalid/a.png")][InlineData("javascript:void(0)")][InlineData("http://example.invalid/a.png")][InlineData(" /a.png")][InlineData("/\\evil")]
    public void UnsafePhotoFallsBackBeforeImageExists(string src)
    {
        var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Src, src));
        Assert.Empty(cut.FindAll("img"));
        Assert.Equal("AL", cut.Find(".hl-avatar__initials").TextContent);
    }

    [Theory]
    [InlineData("/photo.png")][InlineData("./photo.png")][InlineData("../photo.png")][InlineData("?photo=1")][InlineData("#photo")][InlineData("https://example.invalid/a.png")]
    public void AllowedPhotoRendersAnImage(string src)
    {
        var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Src, src));
        Assert.Equal(src, cut.Find("img").GetAttribute("src"));
    }

    [Fact]
    public void ANewPhotoSourceIsTriedAgainAfterAnEarlierOneFailed()
    {
        var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Src, "/a.png"));
        cut.Find("img").TriggerEvent("onerror", new Microsoft.AspNetCore.Components.Web.ErrorEventArgs());
        Assert.Empty(cut.FindAll("img"));
        cut.Render(p => p.Add(x => x.Src, "/b.png"));
        Assert.Equal("/b.png", cut.Find("img").GetAttribute("src"));
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.avatar")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.avatar", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            var fixtures = string.IsNullOrWhiteSpace(raw) ? AllCases() : [JsonDocument.Parse(raw).RootElement];
            foreach (var fixture in fixtures) Conform(fixture);
        });
    }

    private void Conform(JsonElement fixture)
    {
        var id = fixture.GetProperty("id").GetString()!;
        var input = fixture.GetProperty("input");
        var expected = fixture.GetProperty("expected");
        switch (id)
        {
            case "avatar.image":
            {
                var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Src, input.GetProperty("src").GetString()));
                Assert.Equal(expected.GetProperty("image").GetBoolean(), cut.FindAll(".hl-avatar img").Count == 1);
                Assert.Equal(expected.GetProperty("alt").GetString(), cut.Find(".hl-avatar img").GetAttribute("alt"));
                Assert.Equal(expected.GetProperty("initials").GetBoolean(), cut.FindAll(".hl-avatar__initials").Count == 1);
                var blank = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Src, input.GetProperty("blankSrc").GetString()));
                Assert.Equal(expected.GetProperty("blankSrcImage").GetBoolean(), blank.FindAll("img").Count == 1);
                return;
            }
            case "avatar.initials":
            {
                var names = Strings(input.GetProperty("names"));
                Assert.Equal(Strings(expected.GetProperty("initials")), names.Select(HarborlineAvatar.Initials).ToArray());
                Assert.Equal(Strings(expected.GetProperty("initials")), names.Select(name => Render<HarborlineAvatar>(p => p.Add(x => x.Name, name)).Find(".hl-avatar__initials").TextContent).ToArray());
                return;
            }
            case "avatar.image-error":
            {
                var cut = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Src, input.GetProperty("src").GetString()));
                cut.Find("img").TriggerEvent("onerror", new Microsoft.AspNetCore.Components.Web.ErrorEventArgs());
                Assert.Equal(expected.GetProperty("imageAfterError").GetBoolean(), cut.FindAll("img").Count == 1);
                Assert.Equal(expected.GetProperty("initials").GetString(), cut.Find(".hl-avatar__initials").TextContent);
                foreach (var src in Strings(input.GetProperty("retrySrc"))) cut.Render(p => p.Add(x => x.Src, src));
                Assert.Equal(expected.GetProperty("retried").GetString(), cut.Find("img").GetAttribute("src"));
                return;
            }
            case "avatar.presence":
            {
                var presences = Strings(input.GetProperty("presences"));
                var dots = expected.GetProperty("dots").EnumerateArray().Select(value => value.GetInt32()).ToArray();
                var tokens = expected.GetProperty("dataPresence").EnumerateArray().Select(value => value.ValueKind == JsonValueKind.Null ? null : value.GetString()).ToArray();
                for (var index = 0; index < presences.Length; index++)
                {
                    var presence = Enum.Parse<AvatarPresence>(presences[index], ignoreCase: true);
                    var root = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Presence, presence)).Find(".hl-avatar");
                    Assert.Equal(dots[index], root.QuerySelectorAll(".hl-avatar__presence").Length);
                    Assert.Equal(tokens[index], root.GetAttribute("data-presence"));
                }
                var css = Stylesheet();
                foreach (var colour in expected.GetProperty("colours").EnumerateObject())
                {
                    Assert.Contains($"--hl-avatar-{colour.Name}: {colour.Value.GetString()};", css, StringComparison.Ordinal);
                    Assert.Contains($"--hl-avatar-presence: var(--hl-avatar-{colour.Name});", Rule($".hl-avatar[data-presence='{colour.Name}']"), StringComparison.Ordinal);
                }
                return;
            }
            case "avatar.sizes":
            {
                Assert.Equal(expected.GetProperty("default").GetString(), Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace")).Find(".hl-avatar").GetAttribute("data-size"));
                foreach (var size in Strings(input.GetProperty("sizes")))
                {
                    var value = Enum.Parse<AvatarSize>(size, ignoreCase: true);
                    Assert.Equal(size, Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Size, value)).Find(".hl-avatar").GetAttribute("data-size"));
                    Assert.Contains($"--hl-avatar-size: {expected.GetProperty("pixels").GetProperty(size).GetInt32()}px;", Rule($".hl-avatar[data-size='{size}']"), StringComparison.Ordinal);
                }
                return;
            }
            case "avatar.accessible-name":
            {
                var presence = Enum.Parse<AvatarPresence>(input.GetProperty("presence").GetString()!, ignoreCase: true);
                var labelled = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Presence, presence).Add(x => x.PresenceLabel, input.GetProperty("presenceLabel").GetString())).Find(".hl-avatar");
                Assert.Equal(expected.GetProperty("role").GetString(), labelled.GetAttribute("role"));
                Assert.Equal(expected.GetProperty("name").GetString(), labelled.GetAttribute("aria-label"));
                var plain = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Presence, presence)).Find(".hl-avatar");
                Assert.Equal(expected.GetProperty("nameWithoutLabel").GetString(), plain.GetAttribute("aria-label"));
                return;
            }
            case "avatar.decorative":
            {
                var root = Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!).Add(x => x.Decorative, input.GetProperty("decorative").GetBoolean())).Find(".hl-avatar");
                Assert.Equal(expected.GetProperty("ariaHidden").GetString(), root.GetAttribute("aria-hidden"));
                Assert.Null(root.GetAttribute("role"));
                Assert.Null(root.GetAttribute("aria-label"));
                return;
            }
            case "avatar.xl-ring":
            {
                var selector = expected.GetProperty("ringSelector").GetString()!;
                var ring = Rule(selector);
                Assert.Contains("conic-gradient(", ring, StringComparison.Ordinal);
                Assert.Contains("var(--hl-avatar-presence", ring, StringComparison.Ordinal);
                var css = Stylesheet();
                var reduced = css[css.IndexOf("@media (prefers-reduced-motion: reduce)", StringComparison.Ordinal)..];
                Assert.Equal(expected.GetProperty("reducedMotionStill").GetBoolean(), reduced.Contains($"{selector} {{ animation: none; }}", StringComparison.Ordinal));
                return;
            }
            case "avatar.invalid-input":
            {
                var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineAvatar>(p => p.Add(x => x.Name, input.GetProperty("name").GetString()!)));
                Assert.Equal(expected.GetProperty("error").GetString(), error.Message);
                return;
            }
            case "avatar.projection-equivalence":
            {
                var root = Render<HarborlineAvatar>(p => p.Add(x => x.Name, "Ada Lovelace").Add(x => x.Presence, AvatarPresence.Online).Add(x => x.Size, AvatarSize.Lg).Add(x => x.Class, "consumer").AddUnmatched("data-test", "x")).Find(".hl-avatar");
                Assert.Contains("consumer", root.ClassList);
                Assert.Equal("x", root.GetAttribute("data-test"));
                Assert.Equal(["hl-avatar__initials", "hl-avatar__presence"], root.Children.Select(child => child.ClassName ?? string.Empty).ToArray());
                return;
            }
            default:
                throw new InvalidOperationException($"unhandled avatar case {id}");
        }
    }

    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(value => value.GetString()!).ToArray();
    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);
    private static string Stylesheet() => File.ReadAllText(Repo("projections/blazor/ui/hlp.ui.avatar/wwwroot/avatar.css"));
    private static string Rule(string selector)
    {
        var match = System.Text.RegularExpressions.Regex.Match(Stylesheet(), System.Text.RegularExpressions.Regex.Escape(selector) + @" \{([^}]*)\}");
        return match.Success ? match.Groups[1].Value : string.Empty;
    }
    private static JsonElement[] AllCases() => JsonDocument.Parse(File.ReadAllText(Repo("conformance/hlp.ui.avatar/fixtures.yaml"))).RootElement.GetProperty("cases").EnumerateArray().Select(value => value.Clone()).ToArray();
}
