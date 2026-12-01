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
}
