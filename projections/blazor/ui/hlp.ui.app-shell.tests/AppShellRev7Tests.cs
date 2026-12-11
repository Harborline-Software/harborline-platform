using System.Reflection;
using System.Text.Json;
using Bunit;
using AngleSharp.Dom;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// The Blazor projection of hlp.ui.app-shell rev7, held to the same contract as the React AppShellRev7.test.tsx. The
// class and attribute literals are selectors of the rev7 authority stylesheet (specs/modules/ui/hlp.ui.app-shell/rev7/style.css).
public sealed class AppShellRev7Tests : BunitContext
{
    public AppShellRev7Tests() => JSInterop.Mode = JSRuntimeMode.Loose;

    private static RenderFragment Button(string label) => builder =>
    {
        builder.OpenElement(0, "button");
        builder.AddAttribute(1, "type", "button");
        builder.AddContent(2, label);
        builder.CloseElement();
    };

    private static RenderFragment Text(string text) => builder => builder.AddContent(0, text);

    private static IElement[] SemanticMains(IEnumerable<IElement> elements) => elements.Where(element =>
    {
        var role = element.GetAttribute("role")?.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        return role is null ? element.LocalName == "main" : role == "main";
    }).ToArray();

    [Fact]
    public async Task Only_shell_created_buttons_are_registered_and_disappearing_controls_are_removed()
    {
        SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        var module = JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/app-shell-rev7.js");
        var observer = module.SetupModule("observeShell", _ => true);
        observer.Mode = JSRuntimeMode.Loose;
        RenderFragment spoof = builder => builder.AddMarkupContent(0, "<button data-v7-shell-shortcut-control>Host content</button>");
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "owned")
            .Add(x => x.NavigationZones, new AppShellRev7NavigationZones { Workspaces = [new("one", "One")] })
            .Add(x => x.OnSelectWorkspace, _ => { })
            .Add(x => x.StartSidebar, spoof).Add(x => x.EndSidebar, spoof).Add(x => x.Main, spoof)
            .Add(x => x.OpenEndPanels, [new AppShellRev7EndPanelContent("tools", "Tools", 110, spoof, spoof)])
            .Add(x => x.OnCloseEndPanel, _ => { }));
        var initial = Assert.IsType<ElementReference[]>(Assert.Single(module.Invocations["observeShell"]).Arguments[2]);
        Assert.Collection(initial,
            control => control.ShouldBeElementReferenceTo(cut.Find("[data-navigation-zone=workspaces] button")),
            control => control.ShouldBeElementReferenceTo(cut.Find("[data-end-dock-close]")));

        await cut.Instance.SetFrameWidth(600, null);
        var phone = Assert.IsType<ElementReference[]>(Assert.Single(observer.Invocations["setControls"]).Arguments[0]);
        Assert.Collection(phone,
            control => Assert.Equal(initial[0], control),
            control => Assert.Equal(initial[1], control),
            control => control.ShouldBeElementReferenceTo(cut.Find("[aria-controls=owned-start-sidebar]")),
            control => control.ShouldBeElementReferenceTo(cut.Find("[data-pane=start-sidebar] .hl-app-shell__details-close")),
            control => control.ShouldBeElementReferenceTo(cut.Find("[aria-controls=owned-end-sidebar]")),
            control => control.ShouldBeElementReferenceTo(cut.Find("[data-pane=end-sidebar] .hl-app-shell__details-close")));

        cut.Render(p => p.Add(x => x.OpenEndPanels, Array.Empty<AppShellRev7EndPanelContent>()));
        await cut.Instance.SetFrameWidth(2000, null);
        var desktop = Assert.IsType<ElementReference[]>(observer.Invocations["setControls"].Last().Arguments[0]);
        Assert.Equal(initial[0], Assert.Single(desktop));
    }

    [Fact]
    public void The_frame_owns_the_only_main_landmark_with_and_without_page_content()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var doc = JsonDocument.Parse(stream);
        var content = doc.RootElement.GetProperty("mainContent").GetString()!;
        RenderFragment page = builder => builder.AddMarkupContent(0, content);
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s")
            .Add(x => x.Navigation, Text("Navigation")).Add(x => x.Banner, Text("Banner"))
            .Add(x => x.Infobar, Text("Infobar")).Add(x => x.StartSidebar, Text("Start"))
            .Add(x => x.Main, page).Add(x => x.EndSidebar, Text("End sidebar"))
            .Add(x => x.EndPanel, Text("End panel")).Add(x => x.BottomPanel, Text("Bottom")));
        var mains = SemanticMains(cut.FindAll("main, [role]"));
        Assert.Single(mains);
        Assert.Equal("Work orders", mains[0].QuerySelector("article h1")!.TextContent);
        cut.Render(p => p.Add(x => x.Main, (RenderFragment?)null));
        Assert.Single(SemanticMains(cut.FindAll("main, [role]")));
        Assert.Empty(cut.FindAll("article"));
    }

    [Fact]
    public void Empty_role_on_main_counts_and_only_the_first_role_token_counts()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s")
            .Add(x => x.Navigation, builder => builder.AddMarkupContent(0, "<main role=\"\"></main><div role=\"region main\"></div><div role=\"main region\"></div>")));
        Assert.Equal(3, SemanticMains(cut.FindAll("main, [role]")).Length);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Invalid_Id")]
    [InlineData("BAD")]
    [InlineData("harness-v7\n")]
    public void An_invalid_shell_id_is_refused(string shellId)
    {
        var error = Assert.Throws<ArgumentException>(() => AppShellRev7Layout.ValidateShellId(shellId));
        Assert.Equal("app-shell-id-required", error.Message);
        Assert.Throws<ArgumentException>(() => Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, shellId)));
    }

    [Fact]
    public void A_valid_shell_id_is_accepted() => AppShellRev7Layout.ValidateShellId("harness-v7");

    [Fact]
    public void All_eight_panes_render_in_canonical_order()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p
            .Add(x => x.ShellId, "harness-v7")
            .Add(x => x.Navigation, Button("Nav btn"))
            .Add(x => x.Banner, Button("Banner btn"))
            .Add(x => x.Infobar, Button("Infobar btn"))
            .Add(x => x.StartSidebar, Button("Start btn"))
            .Add(x => x.Main, Button("Main btn"))
            .Add(x => x.EndSidebar, Button("End sidebar btn"))
            .Add(x => x.EndPanel, Button("End panel btn"))
            .Add(x => x.BottomPanel, Button("Bottom btn")));

        var root = cut.Find("[data-shell-id=\"harness-v7\"]");
        Assert.Equal("7", root.GetAttribute("data-revision"));
        Assert.Equal("app-shell-rev7", root.GetAttribute("data-hl-ui"));
        Assert.Equal(new[] { "Nav btn", "Banner btn", "Infobar btn", "Start btn", "Main btn", "End sidebar btn", "End panel btn", "Bottom btn" },
            cut.FindAll("button").Select(b => b.TextContent));
        Assert.Equal(new[] { "navigation", "banner", "infobar", "start-sidebar", "main", "end-sidebar", "end-panel", "bottom-panel" },
            AppShellRev7Layout.PaneOrder);
        Assert.Equal("Start sidebar", cut.Find(".hl-app-shell__start-sidebar nav").GetAttribute("aria-label"));
        Assert.Equal("v7-body", cut.Find("main").Id);
        Assert.Equal("-1", cut.Find("main").GetAttribute("tabindex"));
    }

    [Fact]
    public void Emits_the_authority_stylesheet_structure()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p
            .Add(x => x.ShellId, "s")
            .Add(x => x.Class, "host")
            .Add(x => x.RailMode, AppShellRev7RailMode.Settings)
            .Add(x => x.RailLabels, false)
            .Add(x => x.EndPanelOverlay, true)
            .Add(x => x.BottomWidth, 320)
            .Add(x => x.Navigation, Text("n"))
            .Add(x => x.Banner, Text("b"))
            .Add(x => x.Infobar, Text("i"))
            .Add(x => x.StartSidebar, Text("s"))
            .Add(x => x.Main, Text("m"))
            .Add(x => x.EndSidebar, Text("e"))
            .Add(x => x.EndPanel, Text("p"))
            .Add(x => x.BottomPanel, Text("t"))
            .Add(x => x.LiveAnnouncement, "Saved"));

        var root = cut.Find("[data-shell-id]");
        Assert.Equal("hl-app-shell host", root.GetAttribute("class"));
        Assert.Equal("settings", root.GetAttribute("data-rail-mode"));
        Assert.Equal("false", root.GetAttribute("data-rail-labels"));
        Assert.Equal(new[]
        {
            ("navigation", "hl-app-shell__rail"), ("banner", "hl-app-shell__banner"), ("infobar", "hl-app-shell__infobar"),
            ("start-sidebar", "hl-app-shell__start-sidebar"), ("main", "hl-app-shell__body"), ("end-sidebar", "hl-app-shell__end-sidebar"),
            ("end-panel", "hl-app-shell__end-panel"), ("bottom-panel", "hl-app-shell__bottom-panel"),
        }, cut.FindAll("[data-pane]").Select(e => (e.GetAttribute("data-pane")!, e.GetAttribute("class")!)));
        Assert.Equal("true", cut.Find(".hl-app-shell__end-panel").GetAttribute("data-overlay"));
        Assert.Equal("hl-app-shell__live", cut.Find("[role=status]").GetAttribute("class"));
    }

    [Theory]
    [InlineData(AppShellRev7RailMode.Rail, "rail")]
    [InlineData(AppShellRev7RailMode.Settings, "settings")]
    [InlineData(AppShellRev7RailMode.Workshop, "workshop")]
    [InlineData(AppShellRev7RailMode.NoRail, "no-rail")]
    public void The_rail_mode_is_a_root_attribute(AppShellRev7RailMode mode, string expected)
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.RailMode, mode).Add(x => x.Navigation, Text("n")));
        Assert.Equal(expected, cut.Find("[data-shell-id]").GetAttribute("data-rail-mode"));
        Assert.Equal(mode == AppShellRev7RailMode.NoRail ? 0 : 1, cut.FindAll(".hl-app-shell__rail").Count);
    }

    [Fact]
    public void Width_tokens_become_css_variables_before_the_host_style()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.BottomWidth, 320).Add(x => x.Style, "color: red"));
        Assert.Equal("--hl-app-shell-rail-size-labeled: 236px; --hl-app-shell-sidebar-size: 260px; --hl-app-shell-panel-size: 480px; --hl-app-shell-bottom-size: 320px; color: red",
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
            .Add(x => x.Main, Text("Historical view"))
            .Add(x => x.LiveAnnouncement, "Switched to historical snapshot")
            .Add(x => x.OnEscape, (KeyboardEventArgs _) => escapes++));

        var root = cut.Find("[data-shell-id=\"tm-shell\"]");
        Assert.Equal("rtl", root.GetAttribute("dir"));
        Assert.Equal("true", root.GetAttribute("data-past"));
        Assert.Equal(3, cut.FindAll(".hl-app-shell__ghost").Count);
        Assert.Equal("Switched to historical snapshot", cut.Find("[role=status]").TextContent);
        Assert.Equal("hl-shell-rev7-live", cut.Find("[role=status]").Id);

        root.KeyDown(new KeyboardEventArgs { Key = "Enter" });
        Assert.Equal(0, escapes);
        root.KeyDown(new KeyboardEventArgs { Key = "Escape" });
        Assert.Equal(1, escapes);
    }

    // React binds onKeyDown only when onEscape is given; with no delegate the Blazor root has no handler to dispatch to.
    [Fact]
    public void Without_an_escape_callback_the_root_binds_no_key_handler()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s"));
        Assert.Throws<MissingEventHandlerException>(() => cut.Find("[data-shell-id]").KeyDown(new KeyboardEventArgs { Key = "Escape" }));
    }

    [Fact]
    public void Present_time_leaves_out_ghosts_past_marker_live_region_and_empty_panes()
    {
        var cut = Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.Main, Text("m")));
        Assert.False(cut.Find("[data-shell-id]").HasAttribute("data-past"));
        Assert.Empty(cut.FindAll(".hl-app-shell__ghost"));
        Assert.Empty(cut.FindAll("[role=status]"));
        Assert.Empty(cut.FindAll("[data-overlay]"));
        Assert.Equal(new[] { "main" }, cut.FindAll("[data-pane]").Select(e => e.GetAttribute("data-pane")));
    }

    [Fact]
    public void The_qwen_download_budget_matches_the_interface() => Assert.Equal(1.1, AppShellRev7Layout.Qwen2bFirstDownloadApproxGb);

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
