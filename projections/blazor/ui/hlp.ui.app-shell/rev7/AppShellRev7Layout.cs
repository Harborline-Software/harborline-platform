using System.Globalization;
using System.Text.RegularExpressions;

namespace Harborline.UIAdapters.Blazor.Components.Layout;

/// <summary>The rail layout a rev7 shell takes when the host gives no class of its own.</summary>
public enum AppShellRev7RailMode
{
    /// <summary>The Navigation rail beside Main.</summary>
    Rail,
    /// <summary>No Navigation rail.</summary>
    NoRail,
    /// <summary>The settings sidebar in the Navigation pane.</summary>
    Settings,
    /// <summary>The Workshop sidebar in the Navigation pane.</summary>
    Workshop,
}

/// <summary>Whether the End sidebar sits beside Main or opens as a popover.</summary>
public enum AppShellRev7EndSidebarMode
{
    /// <summary>Beside Main, in its own lane.</summary>
    Inline,
    /// <summary>Over Main, when the lane does not fit.</summary>
    Popover,
}

/// <summary>The panes a rev7 frame draws a resize handle for.</summary>
public enum AppShellRev7ResizablePane
{
    /// <summary>The Navigation rail (<c>rail</c>), on its inline-end edge.</summary>
    Rail,
    /// <summary>The Start sidebar (<c>start-sidebar</c>), on its inline-end edge.</summary>
    StartSidebar,
    /// <summary>The docked End panel (<c>end-panel</c>), on its inline-start edge.</summary>
    EndPanel,
    /// <summary>The Bottom panel (<c>bottom-panel</c>), on its block-start edge.</summary>
    BottomPanel,
}

/// <summary>A resize handle's report: the pane and its new size in pixels (a height for the Bottom panel).</summary>
public readonly record struct AppShellRev7PaneResize(AppShellRev7ResizablePane Pane, double Size);

/// <summary>What a resize changes: the pane's new size, and for the rail whether it shows labels. Null means unchanged.</summary>
public sealed record AppShellRev7PaneSizeChange(double? Size = null, bool? RailLabels = null);

/// <summary>What the rev7 pane geometry is resolved from. A zero width falls back to its default, as in the shared module.</summary>
public sealed record AppShellRev7GeometryInput(
    double HostWidth,
    bool RailVisible = true,
    bool RailLabels = true,
    bool PanelOpen = false,
    double RailWidth = AppShellRev7Layout.ExpandedRailWidthPx,
    double NavWidth = AppShellRev7Layout.DefaultNavWidthPx,
    double PanelWidth = AppShellRev7Layout.DockedPanelDefaultWidthPx,
    double BottomWidth = 0,
    double DetailsWidth = 280,
    double DetailsGap = 12,
    double DetailsClear = 24,
    double DetailsLane = 520);

/// <summary>The resolved rev7 pane geometry.</summary>
public sealed record AppShellRev7Geometry(
    bool IsPhone,
    double EffectiveRailWidth,
    bool PanelDocked,
    double BodyWidth,
    AppShellRev7EndSidebarMode EndSidebarMode,
    IReadOnlyDictionary<string, string> CssVars);

/// <summary>
/// The C# port of projections/shared/ui/hlp.ui.app-shell/rev7/shell-layout-state.mjs. Geometry is resolved during render,
/// so it is ported rather than called through JS interop; conformance/hlp.ui.app-shell/rev7/geometry-cases.json holds both to the same answers.
/// </summary>
public static partial class AppShellRev7Layout
{
    /// <summary>Create shows at most this many actions before the rest fold into its menu.</summary>
    public const int PrimaryCreateVisibleActions = 4;
    /// <summary>The default most pinned rail items.</summary>
    public const int PinnedRailItemsDefaultMax = 8;
    /// <summary>The End panel docks when the host, less the rail, is at least this wide.</summary>
    public const double PanelDockMinMainPlusPanelWidthPx = 944;
    /// <summary>The docked End panel's default width.</summary>
    public const double DockedPanelDefaultWidthPx = 480;
    /// <summary>The rail's width with labels.</summary>
    public const double ExpandedRailWidthPx = 236;
    /// <summary>The rail's width as icons only.</summary>
    public const double CompactRailWidthPx = 64;
    /// <summary>A host this wide or narrower is a phone.</summary>
    public const double PhoneBreakpointMaxPx = 640;
    /// <summary>The Start sidebar's default width.</summary>
    public const double DefaultNavWidthPx = 260;
    /// <summary>The approximate first download, in gigabytes, that the Qwen 2B activation asks the person to confirm.</summary>
    public const double Qwen2bFirstDownloadApproxGb = 1.1;

    // Pane resize limits, from the DES-0008 Harness v7 prototype's SPLIT (app.js). The rail's default is
    // ExpandedRailWidthPx, the Start sidebar's DefaultNavWidthPx and the End panel's DockedPanelDefaultWidthPx.
    /// <summary>The narrowest a labelled rail drags to.</summary>
    public const double RailResizeMinWidthPx = 180;
    /// <summary>The widest the rail drags to.</summary>
    public const double RailResizeMaxWidthPx = 360;
    /// <summary>A labelled rail dragged narrower than this folds to icons only.</summary>
    public const double RailFoldBelowWidthPx = 150;
    /// <summary>The narrowest Start sidebar.</summary>
    public const double StartSidebarMinWidthPx = 200;
    /// <summary>The widest Start sidebar.</summary>
    public const double StartSidebarMaxWidthPx = 440;
    /// <summary>The narrowest docked End panel.</summary>
    public const double EndPanelMinWidthPx = 320;
    /// <summary>The widest docked End panel.</summary>
    public const double EndPanelMaxWidthPx = 900;
    /// <summary>The Bottom panel's default height.</summary>
    public const double BottomPanelDefaultHeightPx = 220;
    /// <summary>The lowest Bottom panel.</summary>
    public const double BottomPanelMinHeightPx = 120;
    /// <summary>The tallest Bottom panel.</summary>
    public const double BottomPanelMaxHeightPx = 520;
    /// <summary>An arrow key's resize step.</summary>
    public const double PaneResizeStepPx = 16;
    /// <summary>A Shift+arrow resize step.</summary>
    public const double PaneResizeLargeStepPx = 64;

    /// <summary>The eight panes (ADR-0200) in semantic DOM and focus order.</summary>
    public static IReadOnlyList<string> PaneOrder { get; } =
        ["navigation", "banner", "infobar", "start-sidebar", "main", "end-sidebar", "end-panel", "bottom-panel"];

    // \A and \z, not ^ and $: .NET's $ also matches before a trailing newline, which JavaScript's does not.
    [GeneratedRegex(@"\A[a-z0-9-]+\z")]
    private static partial Regex ShellIdPattern();

    /// <summary>Refuses a shell id that is not lowercase letters, digits and hyphens.</summary>
    /// <exception cref="ArgumentException">With the message <c>app-shell-id-required</c>.</exception>
    public static void ValidateShellId(string? shellId)
    {
        if (shellId is null || !ShellIdPattern().IsMatch(shellId))
            throw new ArgumentException("app-shell-id-required");
    }

    /// <summary>Whether a host this wide is a phone.</summary>
    public static bool IsPhoneWidth(double hostWidth) => double.IsFinite(hostWidth) && hostWidth <= PhoneBreakpointMaxPx;

    /// <summary>Resolves which panes dock, how wide Main is, and the width variables.</summary>
    public static AppShellRev7Geometry Resolve(AppShellRev7GeometryInput input)
    {
        var host = double.IsFinite(input.HostWidth) ? Math.Max(0, input.HostWidth) : 1280;
        var isPhone = IsPhoneWidth(host);
        var showRail = input.RailVisible && !isPhone;
        var dockCheckRail = !showRail ? 0 : input.RailLabels ? ExpandedRailWidthPx : CompactRailWidthPx;
        var panelDocked = !isPhone && host - dockCheckRail >= PanelDockMinMainPlusPanelWidthPx;
        var rail = !showRail ? 0 : input.RailLabels ? Or(input.RailWidth, ExpandedRailWidthPx) : CompactRailWidthPx;
        var panel = Or(input.PanelWidth, DockedPanelDefaultWidthPx);
        var body = Math.Max(0, host - rail - (input.PanelOpen && panelDocked ? panel : 0));
        var lane = body - input.DetailsWidth - input.DetailsGap - input.DetailsClear;
        var endSidebar = !isPhone && lane >= input.DetailsLane ? AppShellRev7EndSidebarMode.Inline : AppShellRev7EndSidebarMode.Popover;
        return new AppShellRev7Geometry(isPhone, rail, panelDocked, body, endSidebar,
            CssVars(input.RailWidth, input.NavWidth, input.PanelWidth, input.BottomWidth));
    }

    /// <summary>The width variables the shell's styles read, in the order the shared module writes them. A zero width falls back to its default.</summary>
    public static IReadOnlyDictionary<string, string> CssVars(double railWidth, double navWidth, double panelWidth, double bottomWidth)
    {
        var vars = new Dictionary<string, string>
        {
            ["--hl-app-shell-rail-size-labeled"] = Px(Or(railWidth, ExpandedRailWidthPx)),
            ["--hl-app-shell-sidebar-size"] = Px(Or(navWidth, DefaultNavWidthPx)),
            ["--hl-app-shell-panel-size"] = Px(Or(panelWidth, DockedPanelDefaultWidthPx)),
        };
        if (bottomWidth > 0) vars["--hl-app-shell-bottom-size"] = Px(bottomWidth);
        return vars;
    }

    // JavaScript's `width || fallback`: zero and NaN fall back.
    private static double Or(double width, double fallback) => width == 0 || double.IsNaN(width) ? fallback : width;

    private static string Px(double value) => value.ToString(CultureInfo.InvariantCulture) + "px";

    /// <summary>The pane's name in markup and in the shared module: <c>rail</c>, <c>start-sidebar</c>, <c>end-panel</c> or <c>bottom-panel</c>.</summary>
    public static string PaneName(AppShellRev7ResizablePane pane) => pane switch
    {
        AppShellRev7ResizablePane.StartSidebar => "start-sidebar",
        AppShellRev7ResizablePane.EndPanel => "end-panel",
        AppShellRev7ResizablePane.BottomPanel => "bottom-panel",
        _ => "rail",
    };

    /// <summary>The pane a markup name names.</summary>
    /// <exception cref="ArgumentException">For a name that is not a resizable pane.</exception>
    public static AppShellRev7ResizablePane ParsePane(string name) => name switch
    {
        "rail" => AppShellRev7ResizablePane.Rail,
        "start-sidebar" => AppShellRev7ResizablePane.StartSidebar,
        "end-panel" => AppShellRev7ResizablePane.EndPanel,
        "bottom-panel" => AppShellRev7ResizablePane.BottomPanel,
        _ => throw new ArgumentException("Not a resizable pane: " + name, nameof(name)),
    };

    /// <summary>A pane's default, min and max size; the rail also folds below <see cref="RailFoldBelowWidthPx"/>.</summary>
    public static (double Default, double Min, double Max) PaneResizeLimits(AppShellRev7ResizablePane pane) => pane switch
    {
        AppShellRev7ResizablePane.StartSidebar => (DefaultNavWidthPx, StartSidebarMinWidthPx, StartSidebarMaxWidthPx),
        AppShellRev7ResizablePane.EndPanel => (DockedPanelDefaultWidthPx, EndPanelMinWidthPx, EndPanelMaxWidthPx),
        AppShellRev7ResizablePane.BottomPanel => (BottomPanelDefaultHeightPx, BottomPanelMinHeightPx, BottomPanelMaxHeightPx),
        _ => (ExpandedRailWidthPx, RailResizeMinWidthPx, RailResizeMaxWidthPx),
    };

    /// <summary>
    /// The prototype's splitSet: a drag to <paramref name="size"/>. Clamps to the pane's min and max; a labelled rail
    /// dragged below its fold width folds to icons (its labelled width is kept), and a folded rail dragged past it
    /// unfolds at its min. Null when nothing changes.
    /// </summary>
    public static AppShellRev7PaneSizeChange? SetPaneSize(AppShellRev7ResizablePane pane, double size, bool railLabels = true)
    {
        var (_, min, max) = PaneResizeLimits(pane);
        if (pane == AppShellRev7ResizablePane.Rail)
        {
            if (railLabels && size < RailFoldBelowWidthPx) return new(RailLabels: false);
            if (!railLabels) return size > RailFoldBelowWidthPx ? new(min, true) : null;
        }
        // Math.Floor(x + 0.5) is JavaScript's Math.round; Math.Round rounds halves to even.
        return new(Math.Floor(Math.Clamp(size, min, max) + 0.5));
    }

    /// <summary>The double-click (and Enter) reset: the pane's default size, and a folded rail unfolds.</summary>
    public static AppShellRev7PaneSizeChange ResetPaneSize(AppShellRev7ResizablePane pane) =>
        pane == AppShellRev7ResizablePane.Rail ? new(ExpandedRailWidthPx, true) : new(PaneResizeLimits(pane).Default);

    /// <summary>
    /// The prototype's onSplitKey: a key on a pane's handle. Arrows along the handle's axis step 16px (64px with Shift,
    /// not for the Bottom panel), Home goes to the min (the rail folds), End to the max (a folded rail unfolds
    /// there), Enter resets. Null for any other key.
    /// </summary>
    public static AppShellRev7PaneSizeChange? KeyPaneSize(AppShellRev7ResizablePane pane, double size, bool railLabels, string key, bool shiftKey = false, bool rtl = false)
    {
        var (_, min, max) = PaneResizeLimits(pane);
        var rail = pane == AppShellRev7ResizablePane.Rail;
        var cur = rail && !railLabels ? CompactRailWidthPx : size;
        if (pane == AppShellRev7ResizablePane.BottomPanel)
        {
            if (key is "ArrowUp" or "ArrowDown") return SetPaneSize(pane, cur + (key == "ArrowUp" ? 1 : -1) * PaneResizeStepPx);
        }
        else if (key is "ArrowRight" or "ArrowLeft")
        {
            var grow = (pane == AppShellRev7ResizablePane.EndPanel ? -1 : 1) * (rtl ? -1 : 1);
            var step = shiftKey ? PaneResizeLargeStepPx : PaneResizeStepPx;
            return SetPaneSize(pane, cur + (key == "ArrowRight" ? 1 : -1) * step * grow, railLabels);
        }
        return key switch
        {
            "Home" => SetPaneSize(pane, rail ? 0 : min, railLabels),
            // End is the max on a folded rail too, so it unfolds there rather than at the min a drag past the fold gives.
            "End" => rail && !railLabels ? new(max, true) : SetPaneSize(pane, max, railLabels),
            "Enter" => ResetPaneSize(pane),
            _ => null,
        };
    }
}
