using System.Reflection;
using System.Text.Json;
using AngleSharp.Dom;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// The rev7 pane resize handles, the Blazor mirror of AppShellRev7.resize.test.tsx. Expected values are literals from the
// DES-0008 Harness v7 prototype's SPLIT (harborline-control designs/DES-0008-chrome/supporting/harness-v7/app.js):
// rail { def 236, min 180, max 360, fold 150 }, nav { def 260, min 200, max 440 }, panel { def 480, min 320, max 900 },
// bottom { def 220, min 120, max 520 }; arrows step 16, Shift+arrows 64. Drag runs through bUnit pointer events; the
// browser-only parts (pointer capture and suppressing the default of handled keys) live in app-shell-rev7.js.
public sealed class AppShellRev7ResizeTests : BunitContext
{
    private readonly List<(string Pane, double Size)> resizes = [];
    private readonly List<bool> folds = [];

    public AppShellRev7ResizeTests() => JSInterop.Mode = JSRuntimeMode.Loose;

    private static RenderFragment Text(string text) => builder => builder.AddContent(0, text);

    private IRenderedComponent<HarborlineAppShellRev7> Shell(Action<ComponentParameterCollectionBuilder<HarborlineAppShellRev7>>? extra = null) =>
        Render<HarborlineAppShellRev7>(p =>
        {
            p.Add(x => x.ShellId, "s")
                .Add(x => x.Navigation, Text("n"))
                .Add(x => x.StartSidebar, Text("s"))
                .Add(x => x.Main, Text("m"))
                .Add(x => x.EndPanel, Text("p"))
                .Add(x => x.BottomPanel, Text("t"))
                .Add(x => x.OnPaneResize, (AppShellRev7PaneResize r) => resizes.Add((AppShellRev7Layout.PaneName(r.Pane), r.Size)))
                .Add(x => x.RailLabelsChanged, (bool labels) => folds.Add(labels));
            extra?.Invoke(p);
        });

    private static IElement Split(IRenderedComponent<HarborlineAppShellRev7> cut, string pane) => cut.Find($"[data-split=\"{pane}\"]");

    private static void Drag(IRenderedComponent<HarborlineAppShellRev7> cut, string pane, double from, params double[] to)
    {
        var vertical = pane != "bottom-panel";
        Split(cut, pane).PointerDown(new PointerEventArgs { Button = 0, PointerId = 1, ClientX = vertical ? from : 0, ClientY = vertical ? 0 : from });
        foreach (var at in to)
            Split(cut, pane).PointerMove(new PointerEventArgs { PointerId = 1, ClientX = vertical ? at : 0, ClientY = vertical ? 0 : at });
        Split(cut, pane).PointerUp(new PointerEventArgs { PointerId = 1 });
    }

    [Fact]
    public void Each_present_pane_gets_a_separator_with_the_prototype_aria_and_tooltip()
    {
        var cut = Shell(p => p.Add(x => x.RailWidth, 250).Add(x => x.NavWidth, 300).Add(x => x.PanelWidth, 500).Add(x => x.BottomWidth, 200));
        Assert.Equal(new[] { "rail", "start-sidebar", "end-panel", "bottom-panel" }, cut.FindAll("[role=separator]").Select(e => e.GetAttribute("data-split")));
        var expected = new[]
        {
            ("rail", "vertical", "Resize the rail", "180", "360", "250"),
            ("start-sidebar", "vertical", "Resize the start sidebar", "200", "440", "300"),
            ("end-panel", "vertical", "Resize the end panel", "320", "900", "500"),
            ("bottom-panel", "horizontal", "Resize the bottom panel", "120", "520", "200"),
        };
        foreach (var (pane, orientation, label, min, max, now) in expected)
        {
            var el = Split(cut, pane);
            Assert.Equal("hl-app-shell__split", el.GetAttribute("class"));
            Assert.Equal("0", el.GetAttribute("tabindex"));
            Assert.Equal(orientation, el.GetAttribute("aria-orientation"));
            Assert.Equal(label, el.GetAttribute("aria-label"));
            Assert.Equal(min, el.GetAttribute("aria-valuemin"));
            Assert.Equal(max, el.GetAttribute("aria-valuemax"));
            Assert.Equal(now, el.GetAttribute("aria-valuenow"));
            Assert.Equal("Drag to resize · double-click to reset", el.GetAttribute("title"));
        }
    }

    [Fact]
    public void Default_sizes_when_the_host_gives_none_and_a_folded_rail_reads_64()
    {
        var cut = Shell(p => p.Add(x => x.RailLabels, false));
        Assert.Equal("64", Split(cut, "rail").GetAttribute("aria-valuenow"));
        Assert.Equal("64", Split(cut, "rail").GetAttribute("aria-valuemin"));
        Assert.Equal("260", Split(cut, "start-sidebar").GetAttribute("aria-valuenow"));
        Assert.Equal("480", Split(cut, "end-panel").GetAttribute("aria-valuenow"));
        Assert.Equal("220", Split(cut, "bottom-panel").GetAttribute("aria-valuenow"));
    }

    [Fact]
    public void Each_handle_sits_on_its_pane_edge()
    {
        var cut = Shell();
        Assert.Equal("navigation", Split(cut, "rail").PreviousElementSibling!.GetAttribute("data-pane"));
        Assert.Equal("start-sidebar", Split(cut, "start-sidebar").PreviousElementSibling!.GetAttribute("data-pane"));
        Assert.Equal("end-panel", Split(cut, "end-panel").NextElementSibling!.GetAttribute("data-pane"));
        Assert.Equal("bottom-panel", Split(cut, "bottom-panel").NextElementSibling!.GetAttribute("data-pane"));
    }

    [Fact]
    public void No_handle_for_an_absent_pane_an_overlay_end_panel_a_non_rail_navigation_pane_or_without_a_callback()
    {
        Assert.Empty(Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.Main, Text("m"))
            .Add(x => x.OnPaneResize, (AppShellRev7PaneResize _) => { })).FindAll("[data-split]"));
        Assert.Empty(Shell(p => p.Add(x => x.EndPanelOverlay, true)).FindAll("[data-split=\"end-panel\"]"));
        Assert.Empty(Shell(p => p.Add(x => x.RailMode, AppShellRev7RailMode.Settings)).FindAll("[data-split=\"rail\"]"));
        Assert.Empty(Shell(p => p.Add(x => x.RailMode, AppShellRev7RailMode.NoRail)).FindAll("[data-split=\"rail\"]"));
        Assert.Empty(Render<HarborlineAppShellRev7>(p => p.Add(x => x.ShellId, "s").Add(x => x.Navigation, Text("n")).Add(x => x.Main, Text("m"))).FindAll("[data-split]"));
    }

    [Fact]
    public async Task No_resize_handle_is_reachable_at_phone_width()
    {
        var cut = Shell();
        Assert.NotEmpty(cut.FindAll("[data-split]"));
        await cut.Instance.SetFrameWidth(640, null);
        Assert.Empty(cut.FindAll("[data-split]"));
        await cut.Instance.SetFrameWidth(641, null);
        Assert.NotEmpty(cut.FindAll("[data-split]"));
    }

    // The prototype fades only the bar's scrolling destinations (.v7-rmid), so the account at the bar's end stays clear; the rail's
    // content draws that fade, and a fade over the whole rail would wash out the account. Mirrors AppShellRev7.resize.test.tsx.
    [Fact]
    public void The_phone_rail_is_a_bar_without_a_fade_over_the_whole_rail()
    {
        var css = File.ReadAllText(Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../", "projections/blazor/ui/hlp.ui.app-shell/rev7/wwwroot/app-shell-rev7.css")));
        var bar = System.Text.RegularExpressions.Regex.Match(css,
            @"\.hl-app-shell\[data-revision=""7""\]\[data-frame=""phone""\](?:\[data-rail-mode\])? \.hl-app-shell__rail[^\{]*\{(?<rules>[^}]*)\}");
        Assert.True(bar.Success);
        Assert.Contains("flex-direction: row;", bar.Groups["rules"].Value, StringComparison.Ordinal);
        Assert.DoesNotContain("mask-image", bar.Groups["rules"].Value, StringComparison.Ordinal);
    }

    [Fact]
    public void Dragging_clamps_each_pane_to_its_min_and_max()
    {
        var cut = Shell();
        Drag(cut, "start-sidebar", 0, 40);
        Drag(cut, "start-sidebar", 0, -500);
        Drag(cut, "start-sidebar", 0, 500);
        Drag(cut, "end-panel", 0, -40);
        Drag(cut, "end-panel", 0, 500);
        Drag(cut, "end-panel", 0, -900);
        Drag(cut, "bottom-panel", 0, -30);
        Drag(cut, "bottom-panel", 0, 500);
        Drag(cut, "bottom-panel", 0, -900);
        Drag(cut, "rail", 0, 100);
        Drag(cut, "rail", 0, 300);
        Assert.Equal(new[]
        {
            ("start-sidebar", 300.0), ("start-sidebar", 200.0), ("start-sidebar", 440.0),
            ("end-panel", 520.0), ("end-panel", 320.0), ("end-panel", 900.0),
            ("bottom-panel", 250.0), ("bottom-panel", 120.0), ("bottom-panel", 520.0),
            ("rail", 336.0), ("rail", 360.0),
        }, resizes);
    }

    [Fact]
    public void Structured_end_panel_resizes_and_resets_the_primary_width_not_the_capped_dock()
    {
        SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        var panels = Enumerable.Range(1, 5).Select(id =>
            new AppShellRev7EndPanelContent($"p{id}", $"Panel {id}", 100, Text($"Body {id}"))).ToArray();
        var cut = Shell(p => p.Add(x => x.PanelWidth, 560).Add(x => x.OpenEndPanels, panels[..3]));
        Split(cut, "end-panel").KeyDown(new KeyboardEventArgs { Key = "Enter" });
        Split(cut, "end-panel").DoubleClick();
        Assert.Equal(new[] { ("end-panel", 480.0), ("end-panel", 480.0) }, resizes);

        cut.Render(p => p.Add(x => x.PanelWidth, 480).Add(x => x.OpenEndPanels, panels));
        resizes.Clear();
        Drag(cut, "end-panel", 50, 50, 40);
        Split(cut, "end-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft" });
        Assert.Equal(new[] { ("end-panel", 480.0), ("end-panel", 490.0), ("end-panel", 496.0) }, resizes);
        Assert.Equal("480", Split(cut, "end-panel").GetAttribute("aria-valuenow"));
    }

    [Fact]
    public void Inline_drags_mirror_in_right_to_left()
    {
        var cut = Shell(p => p.Add(x => x.Dir, "rtl"));
        Drag(cut, "start-sidebar", 0, -40);
        Drag(cut, "end-panel", 0, 40);
        Assert.Equal(new[] { ("start-sidebar", 300.0), ("end-panel", 520.0) }, resizes);
    }

    // What app-shell-rev7.js splitStart reads when a drag or key starts: [direction, rendered size], the direction -1 when the
    // computed direction is rtl.
    private BunitJSModuleInterop? module;

    private void SplitStart(string pane, double direction, double size) =>
        (module ??= JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/app-shell-rev7.js"))
            .Setup<double[]>("splitStart", i => (string?)i.Arguments[1] == pane).SetResult([direction, size]);

    [Fact]
    public void Drags_and_arrows_mirror_when_an_ancestor_sets_right_to_left_and_the_shell_passes_no_dir()
    {
        SplitStart("start-sidebar", -1, 0);
        SplitStart("end-panel", -1, 0);
        var cut = Shell();
        Drag(cut, "start-sidebar", 0, -40);
        Drag(cut, "end-panel", 0, 40);
        Split(cut, "start-sidebar").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
        Assert.Equal(new[] { ("start-sidebar", 300.0), ("end-panel", 520.0), ("start-sidebar", 244.0) }, resizes);
    }

    [Fact]
    public void A_handle_starts_from_the_rendered_size_when_the_host_passes_none_and_from_the_passed_size_when_it_does()
    {
        SplitStart("rail", 1, 300);
        SplitStart("start-sidebar", 1, 320);
        SplitStart("end-panel", 1, 600);
        SplitStart("bottom-panel", 1, 300);
        var cut = Shell(p => p.Add(x => x.Style, "--hl-app-shell-sidebar-size: 320px").Add(x => x.PanelWidth, 500));
        Split(cut, "rail").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
        Split(cut, "start-sidebar").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
        Split(cut, "end-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft" });
        Split(cut, "bottom-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
        Drag(cut, "start-sidebar", 0, 10);
        Assert.Equal(new[] { ("rail", 316.0), ("start-sidebar", 336.0), ("end-panel", 516.0), ("bottom-panel", 316.0), ("start-sidebar", 330.0) }, resizes);
    }

    [Fact]
    public async Task A_pointerup_before_splitStart_resolves_ends_the_drag()
    {
        var pending = (module ??= JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/app-shell-rev7.js"))
            .Setup<double[]>("splitStart", i => (string?)i.Arguments[1] == "start-sidebar");
        var cut = Shell();
        var down = Split(cut, "start-sidebar").PointerDownAsync(new PointerEventArgs { Button = 0, PointerId = 1, ClientX = 0 });
        await Split(cut, "start-sidebar").PointerUpAsync(new PointerEventArgs { PointerId = 1 });
        pending.SetResult([1, 0]);
        await down;
        await Split(cut, "start-sidebar").PointerMoveAsync(new PointerEventArgs { PointerId = 1, ClientX = 40 });
        Assert.Empty(resizes);
    }

    [Fact]
    public void Moves_from_another_pointer_or_after_release_are_ignored()
    {
        var el = Split(Shell(), "start-sidebar");
        el.PointerMove(new PointerEventArgs { PointerId = 1, ClientX = 40 });
        el.PointerDown(new PointerEventArgs { Button = 0, PointerId = 1, ClientX = 0 });
        el.PointerMove(new PointerEventArgs { PointerId = 2, ClientX = 40 });
        el.PointerUp(new PointerEventArgs { PointerId = 1 });
        el.PointerMove(new PointerEventArgs { PointerId = 1, ClientX = 40 });
        Assert.Empty(resizes);
    }

    [Fact]
    public void The_rail_folds_when_dragged_below_150_and_the_drag_ends()
    {
        var cut = Shell();
        Drag(cut, "rail", 0, -87, 0);
        Assert.Equal(new[] { false }, folds);
        Assert.Empty(resizes);
    }

    [Fact]
    public void The_rail_stays_labelled_at_exactly_150_and_clamps_to_180()
    {
        var cut = Shell();
        Drag(cut, "rail", 0, -86);
        Assert.Empty(folds);
        Assert.Equal(new[] { ("rail", 180.0) }, resizes);
    }

    [Fact]
    public void A_folded_rail_unfolds_at_180_when_dragged_past_150()
    {
        var cut = Shell(p => p.Add(x => x.RailLabels, false));
        Drag(cut, "rail", 0, 86);
        Assert.Empty(resizes);
        Drag(cut, "rail", 0, 87);
        Assert.Equal(new[] { ("rail", 180.0) }, resizes);
        Assert.Equal(new[] { true }, folds);
    }

    [Fact]
    public void Arrows_step_16_shift_64_and_home_and_end_go_to_min_and_max()
    {
        var cut = Shell(p => p.Add(x => x.NavWidth, 300).Add(x => x.PanelWidth, 500).Add(x => x.BottomWidth, 200));
        Split(cut, "start-sidebar").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
        Split(cut, "start-sidebar").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft", ShiftKey = true });
        Split(cut, "start-sidebar").KeyDown(new KeyboardEventArgs { Key = "Home" });
        Split(cut, "end-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft" });
        Split(cut, "end-panel").KeyDown(new KeyboardEventArgs { Key = "End" });
        Split(cut, "bottom-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
        Split(cut, "bottom-panel").KeyDown(new KeyboardEventArgs { Key = "ArrowDown" });
        Split(cut, "bottom-panel").KeyDown(new KeyboardEventArgs { Key = "End" });
        Split(cut, "rail").KeyDown(new KeyboardEventArgs { Key = "End" });
        Assert.Equal(new[]
        {
            ("start-sidebar", 316.0), ("start-sidebar", 236.0), ("start-sidebar", 200.0),
            ("end-panel", 516.0), ("end-panel", 900.0),
            ("bottom-panel", 216.0), ("bottom-panel", 184.0), ("bottom-panel", 520.0),
            ("rail", 360.0),
        }, resizes);
    }

    [Fact]
    public void Off_axis_keys_other_keys_and_mod_chords_change_nothing()
    {
        var el = Split(Shell(), "start-sidebar");
        el.KeyDown(new KeyboardEventArgs { Key = "Tab" });
        el.KeyDown(new KeyboardEventArgs { Key = "ArrowUp" });
        el.KeyDown(new KeyboardEventArgs { Key = "ArrowRight", CtrlKey = true });
        Assert.Empty(resizes);
    }

    [Fact]
    public void Home_folds_the_rail()
    {
        Split(Shell(), "rail").KeyDown(new KeyboardEventArgs { Key = "Home" });
        Assert.Equal(new[] { false }, folds);
        Assert.Empty(resizes);
    }

    [Fact]
    public void Double_click_resets_each_pane_and_unfolds_a_folded_rail()
    {
        var cut = Shell(p => p.Add(x => x.RailLabels, false).Add(x => x.RailWidth, 300).Add(x => x.NavWidth, 300).Add(x => x.PanelWidth, 700).Add(x => x.BottomWidth, 400));
        foreach (var pane in new[] { "rail", "start-sidebar", "end-panel", "bottom-panel" }) Split(cut, pane).DoubleClick();
        Assert.Equal(new[] { ("rail", 236.0), ("start-sidebar", 260.0), ("end-panel", 480.0), ("bottom-panel", 220.0) }, resizes);
        Assert.Equal(new[] { true }, folds);
    }

    [Fact]
    public void Enter_resets_without_reporting_an_unchanged_rail_fold()
    {
        Split(Shell(p => p.Add(x => x.RailWidth, 300)), "rail").KeyDown(new KeyboardEventArgs { Key = "Enter" });
        Assert.Equal(new[] { ("rail", 236.0) }, resizes);
        Assert.Empty(folds);
    }

    [Fact]
    public void Resize_limits_come_from_the_prototype_split()
    {
        Assert.Equal((236, 180, 360), AppShellRev7Layout.PaneResizeLimits(AppShellRev7ResizablePane.Rail));
        Assert.Equal(150, AppShellRev7Layout.RailFoldBelowWidthPx);
        Assert.Equal((260, 200, 440), AppShellRev7Layout.PaneResizeLimits(AppShellRev7ResizablePane.StartSidebar));
        Assert.Equal((480, 320, 900), AppShellRev7Layout.PaneResizeLimits(AppShellRev7ResizablePane.EndPanel));
        Assert.Equal((220, 120, 520), AppShellRev7Layout.PaneResizeLimits(AppShellRev7ResizablePane.BottomPanel));
    }

    public static IEnumerable<object[]> ResizeCases()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var doc = JsonDocument.Parse(stream);
        foreach (var c in doc.RootElement.GetProperty("resizeCases").EnumerateArray())
            yield return new object[] { c.GetProperty("id").GetString()!, c.GetRawText() };
    }

    // Oracle: resizeCases in conformance/hlp.ui.app-shell/rev7/geometry-cases.json, worked by hand from the prototype's
    // SPLIT; the shared module and the React projection pass the same table.
    [Theory]
    [MemberData(nameof(ResizeCases))]
    public void Resize_matches_the_shared_case_table(string id, string json)
    {
        var c = JsonDocument.Parse(json).RootElement;
        var input = c.GetProperty("input");
        bool Flag(string name, bool fallback) => input.TryGetProperty(name, out var v) ? v.GetBoolean() : fallback;
        var size = input.TryGetProperty("size", out var s) ? s.GetDouble() : 0;
        var labels = Flag("railLabels", true);
        var pane = AppShellRev7Layout.ParsePane(c.GetProperty("pane").GetString()!);
        var actual = c.GetProperty("op").GetString() switch
        {
            "set" => AppShellRev7Layout.SetPaneSize(pane, size, labels),
            "key" => AppShellRev7Layout.KeyPaneSize(pane, size, labels, input.GetProperty("key").GetString()!, Flag("shiftKey", false), Flag("rtl", false)),
            _ => AppShellRev7Layout.ResetPaneSize(pane),
        };
        var expected = c.GetProperty("expected");
        if (expected.ValueKind == JsonValueKind.Null) { Assert.True(actual is null, id); return; }
        Assert.NotNull(actual);
        Assert.Equal(expected.TryGetProperty("size", out var es) ? es.GetDouble() : (double?)null, actual!.Size);
        Assert.Equal(expected.TryGetProperty("railLabels", out var el) ? el.GetBoolean() : (bool?)null, actual.RailLabels);
    }
}
