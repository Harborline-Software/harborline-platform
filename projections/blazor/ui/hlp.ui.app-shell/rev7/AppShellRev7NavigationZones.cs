using Microsoft.AspNetCore.Components;

namespace Harborline.UIAdapters.Blazor.Components.Layout;

/// <summary>A workspace already admitted by the host.</summary>
public sealed record AppShellRev7Workspace(string Id, string Label, RenderFragment? Icon = null);

/// <summary>Content supplied by the host after package and access checks. Missing zones have no placeholder.</summary>
public sealed record AppShellRev7NavigationZones
{
    /// <summary>The tenant identity at the start of Navigation.</summary>
    public RenderFragment? Head { get; init; }
    /// <summary>Pack-supplied mode controls, when admitted.</summary>
    public RenderFragment? ModeSwitch { get; init; }
    /// <summary>The admitted workspace Create action.</summary>
    public RenderFragment? Create { get; init; }
    /// <summary>Host-supplied guidance; may appear without an executable action.</summary>
    public RenderFragment? CreateGuidance { get; init; }
    /// <summary>Admitted workspaces, in rail and shortcut order.</summary>
    public IReadOnlyList<AppShellRev7Workspace>? Workspaces { get; init; }
    /// <summary>The currently active workspace id, if any.</summary>
    public string? ActiveWorkspaceId { get; init; }
    /// <summary>The host-supplied pin block, including its intentional empty state.</summary>
    public RenderFragment? Pinned { get; init; }
    /// <summary>Additional pack-supplied groups.</summary>
    public RenderFragment? Groups { get; init; }
    /// <summary>Links to recent surfaces when the host supplies them.</summary>
    public RenderFragment? Recent { get; init; }
    /// <summary>A suggested surface when the host supplies one.</summary>
    public RenderFragment? Suggested { get; init; }
    /// <summary>Identity or system surfaces at the end of Navigation.</summary>
    public RenderFragment? Footer { get; init; }
}
