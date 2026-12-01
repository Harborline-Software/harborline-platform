using System.Reflection;
using System.Text.Json;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// The Blazor projection of hlp.ui.app-shell rev7, held to the same contract as the React AppShellRev7.test.tsx.
public sealed class AppShellRev7Tests : BunitContext
{
    private static RenderFragment Button(string label) => builder =>
    {
        builder.OpenElement(0, "button");
        builder.AddAttribute(1, "type", "button");
        builder.AddContent(2, label);
        builder.CloseElement();
    };

    [Theory]
    [InlineData("")]
    [InlineData("Invalid_Id")]
    [InlineData("BAD")]
    public void An_invalid_shell_id_is_refused(string shellId)
    {
        var error = Assert.Throws<ArgumentException>(() => AppShellRev7Layout.ValidateShellId(shellId));
        Assert.Equal("app-shell-id-required", error.Message);
        Assert.Throws<ArgumentException>(() => Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, shellId)));
    }

    [Fact]
    public void A_valid_shell_id_is_accepted() => AppShellRev7Layout.ValidateShellId("harness-v7");

    [Fact]
    public void All_seven_panes_render_in_canonical_order()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p
            .Add(x => x.ShellId, "harness-v7")
            .Add(x => x.Navigation, Button("Nav btn"))
            .Add(x => x.Banner, Button("Banner btn"))
            .Add(x => x.StartSidebar, Button("Start btn"))
            .Add(x => x.Main, Button("Main btn"))
            .Add(x => x.EndSidebar, Button("End sidebar btn"))
            .Add(x => x.EndPanel, Button("End panel btn"))
            .Add(x => x.BottomPanel, Button("Bottom btn")));

        var root = cut.Find("[data-shell-id=\"harness-v7\"]");
        Assert.Equal("7", root.GetAttribute("data-revision"));
        Assert.Equal("app-shell-rev7", root.GetAttribute("data-hl-ui"));
        Assert.Equal("v7 has-rail", root.GetAttribute("class"));
        Assert.Equal(new[] { "Nav btn", "Banner btn", "Start btn", "Main btn", "End sidebar btn", "End panel btn", "Bottom btn" },
            cut.FindAll("button").Select(b => b.TextContent));
        Assert.Equal(new[] { "navigation", "banner", "start-sidebar", "main", "end-sidebar", "end-panel", "bottom-panel" },
            AppShellRev7Layout.PaneOrder);
        Assert.Equal("Start sidebar", cut.Find("nav.v7-nav").GetAttribute("aria-label"));
        Assert.Equal("v7-body", cut.Find("main").Id);
        Assert.Equal("-1", cut.Find("main").GetAttribute("tabindex"));
    }

    [Theory]
    [InlineData(AppShellRev7RailMode.Rail, "v7 has-rail")]
    [InlineData(AppShellRev7RailMode.Settings, "v7 has-rail is-set")]
    [InlineData(AppShellRev7RailMode.Workshop, "v7 has-rail is-ws")]
    [InlineData(AppShellRev7RailMode.NoRail, "v7 no-rail")]
    public void The_rail_mode_sets_the_root_class(AppShellRev7RailMode mode, string expected)
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.RailMode, mode));
        Assert.Equal(expected, cut.Find("[data-shell-id]").GetAttribute("class"));
    }

    [Fact]
    public void Width_tokens_become_css_variables_before_the_host_style()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.BottomWidth, 320).Add(x => x.Style, "color: red"));
        Assert.Equal("--rail-w: 236px; --nav-w: 260px; --panel-w: 480px; --bottom-w: 320px; color: red",
            cut.Find("[data-shell-id]").GetAttribute("style"));
    }

    [Fact]
    public void Time_machine_rtl_live_region_and_escape()
    {
        var escapes = 0;
        var cut = Render<HarborlineAppShellRev7>(p => p
            .Add(x => x.ShellId, "tm-shell")
            .Add(x => x.Dir, "rtl")
            .Add(x => x.Past, true)
            .Add(x => x.Main, (RenderFragment)(b => b.AddContent(0, "Historical view")))
            .Add(x => x.LiveAnnouncement, "Switched to historical snapshot")
            .Add(x => x.OnEscape, (KeyboardEventArgs _) => escapes++));

        var root = cut.Find("[data-shell-id=\"tm-shell\"]");
        Assert.Equal("rtl", root.GetAttribute("dir"));
        Assert.True(root.HasAttribute("data-past"));
        Assert.Equal(3, cut.FindAll(".v7-ghost").Count);
        Assert.Equal("Switched to historical snapshot", cut.Find("[role=status]").TextContent);
        Assert.Equal("hl-shell-rev7-live", cut.Find("[role=status]").Id);

        root.KeyDown(new KeyboardEventArgs { Key = "Enter" });
        Assert.Equal(0, escapes);
        root.KeyDown(new KeyboardEventArgs { Key = "Escape" });
        Assert.Equal(1, escapes);
    }

    [Fact]
    public void Present_time_has_no_ghosts_past_marker_live_region_or_start_sidebar()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s"));
        Assert.False(cut.Find("[data-shell-id]").HasAttribute("data-past"));
        Assert.Empty(cut.FindAll(".v7-ghost"));
        Assert.Empty(cut.FindAll("[role=status]"));
        Assert.Empty(cut.FindAll("nav.v7-nav"));
    }

    public static IEnumerable<object[]> GeometryCases()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var doc = JsonDocument.Parse(stream);
        foreach (var c in doc.RootElement.GetProperty("cases").EnumerateArray())
            yield return new object[] { c.GetProperty("id").GetString()!, c.GetProperty("input").GetRawText(), c.GetProperty("expected").GetRawText() };
    }

    // Oracle: the shared case table conformance/hlp.ui.app-shell/rev7/geometry-cases.json, worked by hand from the rev7 budgets;
    // the shared module and the React projection pass the same table.
    [Theory]
    [MemberData(nameof(GeometryCases))]
    public void Geometry_matches_the_shared_case_table(string id, string input, string expected)
    {
        var actual = AppShellRev7Layout.Resolve(JsonSerializer.Deserialize<AppShellRev7GeometryInput>(input, new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!);
        var e = JsonDocument.Parse(expected).RootElement;
        Assert.True(e.GetProperty("isPhone").GetBoolean() == actual.IsPhone, id + ": isPhone");
        Assert.Equal(e.GetProperty("effectiveRailWidth").GetDouble(), actual.EffectiveRailWidth);
        Assert.True(e.GetProperty("panelDocked").GetBoolean() == actual.PanelDocked, id + ": panelDocked");
        Assert.Equal(e.GetProperty("bodyWidth").GetDouble(), actual.BodyWidth);
        Assert.Equal(e.GetProperty("endSidebarMode").GetString(), actual.EndSidebarMode == AppShellRev7EndSidebarMode.Inline ? "inline" : "popover");
        Assert.Equal(e.GetProperty("cssVars").EnumerateObject().ToDictionary(v => v.Name, v => v.Value.GetString()!), actual.CssVars);
    }
}
