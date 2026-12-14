using Microsoft.AspNetCore.Components;

namespace Harborline.UIAdapters.Blazor.Components.Layout;

/// <summary>An open End panel and its declared minimum height in CSS pixels.</summary>
public sealed record AppShellRev7OpenPanel(string Id, double MinHeight);

/// <summary>Chrome and content for an admitted End panel.</summary>
public sealed record AppShellRev7EndPanelContent(
    string Id, string Title, double MinHeight, RenderFragment Body, RenderFragment? Toolbar = null, RenderFragment? Footer = null);

/// <summary>A default End dock pane, in opening order, with equal layout shares.</summary>
public sealed record AppShellRev7EndDockPane(IReadOnlyList<string> Panels, bool Scrolls);

public static partial class AppShellRev7Layout
{
    /// <summary>Compute the first pane width and add the remaining default panes and dividers.</summary>
    public static (double Primary, double Width, double Extra) ResolveEndDockWidth(int panelCount, double? primaryWidth)
    {
        var primary = primaryWidth is null or 0 ? DockedPanelDefaultWidthPx : primaryWidth.Value;
        var extra = Math.Max(0, Math.Ceiling(panelCount / 2d) - 1) * 301;
        return (primary, Math.Min(EndPanelMaxWidthPx, primary + extra), extra);
    }

    /// <summary>Derive the default dock without reordering or evicting an open panel.</summary>
    public static IReadOnlyList<AppShellRev7EndDockPane> ResolveEndDock(
        IReadOnlyList<AppShellRev7OpenPanel> openPanels, double availableHeight)
    {
        var panes = new List<AppShellRev7EndDockPane>();
        for (var i = 0; i < openPanels.Count; i += 2)
        {
            var first = openPanels[i];
            if (i + 1 == openPanels.Count)
            {
                panes.Add(new([first.Id], first.MinHeight > availableHeight));
                continue;
            }

            var second = openPanels[i + 1];
            panes.Add(new([first.Id, second.Id], first.MinHeight + second.MinHeight > availableHeight));
        }

        return panes;
    }
}
