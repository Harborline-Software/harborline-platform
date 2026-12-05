using Microsoft.AspNetCore.Components;

namespace Harborline.UIAdapters.Blazor.Components.Navigation;

/// <summary>One tab: a stable id, a caller-localized label, optional decorative icons before and after the label, and whether it can be closed.</summary>
public sealed record HarborlineTabItem(string Id, string Label, RenderFragment? Icon = null, bool Closable = false, RenderFragment? TrailingIcon = null);

/// <summary>Which way the tabs run: a horizontal strip (Left and Right move) or a vertical stack (Up and Down move).</summary>
public enum TabsOrientation
{
    /// <summary>Tabs run along the inline axis; the strip sits above the panel.</summary>
    Horizontal,
    /// <summary>Tabs stack along the block axis; the strip sits beside the panel.</summary>
    Vertical
}

/// <summary>How keyboard focus and selection relate in a tab list.</summary>
public enum TabsActivation
{
    /// <summary>Arrow keys move focus and select the tab they reach.</summary>
    Automatic,
    /// <summary>Arrow keys move focus only; a click, Enter or Space selects.</summary>
    Manual
}
