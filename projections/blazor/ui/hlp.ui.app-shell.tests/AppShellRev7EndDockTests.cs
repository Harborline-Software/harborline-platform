using System.Reflection;
using System.Text.Json;
using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class AppShellRev7EndDockTests
{
    [Fact]
    public void Default_dock_matches_the_shared_literal_cases()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var document = JsonDocument.Parse(stream);
        var endDock = document.RootElement.GetProperty("endDock");
        var definitions = endDock.GetProperty("declaredPanels").EnumerateArray().ToDictionary(
            panel => panel.GetProperty("id").GetString()!,
            panel => panel.GetProperty("minHeight").GetDouble());

        foreach (var scenario in endDock.GetProperty("cases").EnumerateArray())
        {
            var panels = scenario.GetProperty("openedInOrder").EnumerateArray()
                .Select(id => id.GetString()!)
                .Select(id => new AppShellRev7OpenPanel(id, definitions[id])).ToArray();
            var actual = AppShellRev7Layout.ResolveEndDock(panels, scenario.GetProperty("availableHeight").GetDouble());
            var expected = scenario.GetProperty("expectedPanes").EnumerateArray().ToArray();
            Assert.Equal(expected.Length, actual.Count);
            for (var i = 0; i < actual.Count; i++)
            {
                Assert.Equal(expected[i].GetProperty("panels").EnumerateArray().Select(id => id.GetString()!).ToArray(), actual[i].Panels.ToArray());
                Assert.Equal(expected[i].GetProperty("scrolls").GetBoolean(), actual[i].Scrolls);
            }
        }
    }

    [Fact]
    public void Default_dock_width_matches_the_shared_literal_cases()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var document = JsonDocument.Parse(stream);
        foreach (var row in document.RootElement.GetProperty("endDock").GetProperty("widthCases").EnumerateArray())
        {
            var actual = AppShellRev7Layout.ResolveEndDockWidth(row.GetProperty("openPanelCount").GetInt32(),
                row.TryGetProperty("primaryPreference", out var preference) ? preference.GetDouble() : null);
            Assert.Equal(row.GetProperty("width").GetDouble(), actual.Width);
            Assert.Equal(row.GetProperty("primary").GetDouble(), actual.Primary);
            Assert.Equal(row.GetProperty("extra").GetDouble(), actual.Extra);
        }
    }

    [Fact]
    public void Mounts_the_admitted_panels_and_reports_native_close_once()
    {
        using var context = new BunitContext();
        context.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app-shell-rev7-geometry-cases.json")!;
        using var document = JsonDocument.Parse(stream);
        var panels = document.RootElement.GetProperty("endDock").GetProperty("declaredPanels").EnumerateArray()
            .Select(definition =>
            {
                var id = definition.GetProperty("id").GetString()!;
                return new AppShellRev7EndPanelContent(id, $"Panel {id}", definition.GetProperty("minHeight").GetDouble(),
                    builder => builder.AddContent(0, $"Body {id}"), builder => builder.AddContent(0, $"Tool {id}"),
                    builder => builder.AddContent(0, $"Footer {id}"));
            }).ToArray();
        var closed = new List<string>();
        var cut = context.Render<HarborlineAppShellRev7>(parameters => parameters
            .Add(shell => shell.ShellId, "dock-test")
            .Add(shell => shell.OpenEndPanels, panels[..1])
            .Add(shell => shell.OnCloseEndPanel, id => closed.Add(id)));

        string[][] StackIds() => cut.FindAll("[data-end-dock-panel]")
            .GroupBy(panel => panel.GetAttribute("data-end-dock-column"))
            .Select(column => column.Select(panel => panel.GetAttribute("data-end-dock-panel")!).ToArray()).ToArray();
        Assert.Equal<string[][]>([[panels[0].Id]], StackIds());
        cut.Render(parameters => parameters.Add(shell => shell.OpenEndPanels, panels[..2]));
        Assert.Equal<string[][]>([[panels[0].Id, panels[1].Id]], StackIds());
        cut.Render(parameters => parameters.Add(shell => shell.OpenEndPanels, panels));
        Assert.Equal<string[][]>([[panels[0].Id, panels[1].Id], [panels[2].Id]], StackIds());
        var last = cut.Find($"section[aria-label='Panel {panels[2].Id}']");
        Assert.Equal($"Panel {panels[2].Id}", last.QuerySelector("h2")!.TextContent);
        Assert.Contains($"Tool {panels[2].Id}", last.QuerySelector("header")!.TextContent, StringComparison.Ordinal);
        Assert.Equal($"Footer {panels[2].Id}", last.QuerySelector("footer")!.TextContent);
        last.QuerySelector($"button[aria-label='Close Panel {panels[2].Id}']")!.Click();
        Assert.Equal(panels[2].Id, Assert.Single(closed));
        cut.Render(parameters => parameters.Add(shell => shell.OpenEndPanels, []));
        Assert.Empty(cut.FindAll("[data-pane='end-panel']"));
    }

    // Probe lifetime independently of DOM wrappers. A still-open panel owns its body state;
    // removing its neighbor or reordering the list must not dispose and recreate that body.
    public sealed class PanelBody : ComponentBase, IDisposable
    {
        [Parameter] public string PanelId { get; set; } = "";
        public bool Disposed { get; private set; }
        public void Dispose() => Disposed = true;
    }

    [Fact]
    public void Removing_a_preceding_panel_and_reordering_keep_the_surviving_body_instances()
    {
        using var context = new BunitContext();
        context.SetRendererInfo(new RendererInfo("Server", isInteractive: true));
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        var panels = new[] { "a", "b", "c" }.Select(id =>
            new AppShellRev7EndPanelContent(id, id, 100, body =>
            {
                body.OpenComponent<PanelBody>(0);
                body.AddComponentParameter(1, nameof(PanelBody.PanelId), id);
                body.CloseComponent();
            })).ToArray();
        var cut = context.Render<HarborlineAppShellRev7>(p => p.Add(shell => shell.ShellId, "dock-state")
            .Add(shell => shell.OpenEndPanels, panels));
        var original = cut.FindComponents<PanelBody>().ToDictionary(body => body.Instance.PanelId, body => body.Instance);
        foreach (var next in new[] { panels[1..], new[] { panels[2], panels[1] } })
        {
            cut.Render(p => p.Add(shell => shell.OpenEndPanels, next));
            Assert.Equal(next.Select(panel => panel.Id), cut.FindAll("[data-end-dock-panel]").Select(panel => panel.GetAttribute("data-end-dock-panel")));
            foreach (var body in cut.FindComponents<PanelBody>())
            {
                Assert.Same(original[body.Instance.PanelId], body.Instance);
                Assert.False(body.Instance.Disposed);
            }
        }
        Assert.True(original["a"].Disposed);
    }

    [Fact]
    public async Task Browser_shortcuts_dispatch_only_currently_supplied_commands()
    {
        using var context = new BunitContext();
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        var toggles = 0;
        var selected = new List<string>();
        var cut = context.Render<HarborlineAppShellRev7>(p => p.Add(shell => shell.ShellId, "shortcuts-test")
            .Add(shell => shell.OnToggleEndDock, () => { toggles++; })
            .Add(shell => shell.NavigationZones, new AppShellRev7NavigationZones { Workspaces = [new("work", "Work"), new("people", "People")] })
            .Add(shell => shell.OnSelectWorkspace, id => selected.Add(id)));
        var root = cut.Find("[data-shell-id='shortcuts-test']");
        var pendingId = root.GetAttribute("data-workspace-shortcut-2");
        Assert.Equal("people", pendingId);
        Assert.False(root.HasAttribute("data-workspace-shortcut-3"));
        Assert.Equal("true", root.GetAttribute("data-end-dock-shortcut"));
        await cut.Instance.RouteShellShortcut(null);
        cut.Render(p => p.Add(shell => shell.NavigationZones, new AppShellRev7NavigationZones
            { Workspaces = [new("people", "People"), new("work", "Work")] }));
        Assert.Equal("work", cut.Find("[data-shell-id]").GetAttribute("data-workspace-shortcut-2"));
        await cut.Instance.RouteShellShortcut(pendingId);
        cut.Render(p => p.Add(shell => shell.NavigationZones, new AppShellRev7NavigationZones
            { Workspaces = [new("work", "Work")] }));
        await cut.Instance.RouteShellShortcut(pendingId);
        Assert.Equal(1, toggles);
        Assert.Equal("people", Assert.Single(selected));
    }

    [Fact]
    public void Renders_only_supplied_navigation_zones_in_the_canonical_order()
    {
        using var context = new BunitContext();
        context.JSInterop.Mode = JSRuntimeMode.Loose;
        var cut = context.Render<HarborlineAppShellRev7>(p => p.Add(shell => shell.ShellId, "zones"));
        Assert.Empty(cut.FindAll("[data-pane='navigation']"));
        var selected = new List<string>();
        static RenderFragment Text(string value) => builder => builder.AddContent(0, value);
        cut.Render(p => p.Add(shell => shell.NavigationZones, new AppShellRev7NavigationZones
        {
            Workspaces = [new("work", "Work"), new("people", "People")],
            ActiveWorkspaceId = "work",
            Suggested = Text("Suggestion"),
            Recent = Text("Recent record"),
            ModeSwitch = Text("Mode"),
            CreateGuidance = Text("Not available in past view"),
        }).Add(shell => shell.OnSelectWorkspace, selected.Add));
        Assert.Equal(["mode-switch", "create", "workspaces", "recent", "suggested"], cut.FindAll("[data-navigation-zone]")
            .Select(element => element.GetAttribute("data-navigation-zone")!).ToArray());
        var create = cut.Find("[data-navigation-zone='create']");
        Assert.Null(create.QuerySelector("button"));
        Assert.Equal("Not available in past view", create.TextContent.Trim());
        Assert.Equal("Work", cut.Find("nav button[aria-current='page']").TextContent);
        cut.FindAll("nav button")[1].Click();
        Assert.Equal("people", Assert.Single(selected));
    }
}
