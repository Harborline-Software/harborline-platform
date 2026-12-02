using Microsoft.AspNetCore.Components;

namespace Harborline.UIAdapters.Blazor.Components.Navigation;

/// <summary>One tab: a stable id, a caller-localized label, optional decorative icons before and after the label, and whether it can be closed.</summary>
public sealed record HarborlineTabItem(string Id, string Label, RenderFragment? Icon = null, bool Closable = false, RenderFragment? TrailingIcon = null);

/// <summary>How keyboard focus and selection relate in a tab list.</summary>
public enum TabsActivation
{
    /// <summary>Arrow keys move focus and select the tab they reach.</summary>
    Automatic,
    /// <summary>Arrow keys move focus only; a click, Enter or Space selects.</summary>
    Manual
}
