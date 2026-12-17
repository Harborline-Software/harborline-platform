using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class AppShellPublicTests : BunitContext
{
    public AppShellPublicTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        SetRendererInfo(new RendererInfo("Server", isInteractive: true));
    }
    private static RenderFragment Text(string value) => builder => builder.AddContent(0, value);

    // ADR-0200 and T-1306: the canonical entry owns Main and all eight panes in order.
    [Fact]
    public void Canonical_entry_renders_V7_with_one_Main()
    {
        var cut = Render<HarborlineAppShell>(p => p.Add(x => x.ShellId, "public-shell")
            .Add(x => x.Navigation, Text("Navigation")).Add(x => x.Banner, Text("Banner"))
            .Add(x => x.Infobar, Text("Infobar")).Add(x => x.StartSidebar, Text("Start sidebar"))
            .Add(x => x.Main, Text("Work orders")).Add(x => x.EndSidebar, Text("End sidebar"))
            .Add(x => x.EndPanel, Text("End panel")).Add(x => x.BottomPanel, Text("Bottom panel")));
        Assert.Equal("7", cut.Find("[data-shell-id=public-shell]").GetAttribute("data-revision"));
        Assert.Equal("Work orders", Assert.Single(cut.FindAll("main, [role=main]")).TextContent);
        Assert.Equal(new[] { "navigation", "banner", "infobar", "start-sidebar", "main", "end-sidebar", "end-panel", "bottom-panel" },
            cut.FindAll("[data-pane]").Select(node => node.GetAttribute("data-pane")));
    }

    [Fact]
    public void Canonical_entry_reports_each_workspace_and_panel_callback_once()
    {
        var selections = new List<string>();
        var closes = new List<string>();
        var cut = Render<HarborlineAppShell>(p => p.Add(x => x.ShellId, "public-actions")
            .Add(x => x.NavigationZones, new AppShellRev7NavigationZones { Workspaces = [new("planning", "Planning")] })
            .Add(x => x.OnSelectWorkspace, id => selections.Add(id))
            .Add(x => x.OpenEndPanels, new[] { new AppShellRev7EndPanelContent("notes", "Notes", 110, Text("Notes body")) })
            .Add(x => x.OnCloseEndPanel, id => closes.Add(id)));
        cut.Find("[data-navigation-zone=workspaces] button").Click();
        cut.Find("[aria-label='Close Notes']").Click();
        Assert.Equal(new[] { "planning" }, selections);
        Assert.Equal(new[] { "notes" }, closes);
    }
    [Theory, Trait("ModuleConformance", "hlp.ui.app-shell")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.app-shell", MemberType = typeof(SharedFixtureBatch))]
    public Task Canonical_fixture_drives_the_public_frame(string caseId, string? rawFixture) =>
        SharedFixtureBatch.RunAsync(caseId, rawFixture, async () =>
        {
            switch (caseId)
            {
                case "(native)":
                case "app-shell.eight-pane-frame":
                    Canonical_entry_renders_V7_with_one_Main();
                    break;
                case "app-shell.navigation-callback":
                case "app-shell.end-dock-callback":
                    Canonical_entry_reports_each_workspace_and_panel_callback_once();
                    break;
                case "app-shell.pane-resize-handles":
                    var changes = new List<AppShellRev7PaneResize>();
                    var resize = Render<HarborlineAppShell>(p => p.Add(x => x.ShellId, "resize")
                        .Add(x => x.StartSidebar, Text("Start")).Add(x => x.NavWidth, 260)
                        .Add(x => x.OnPaneResize, value => changes.Add(value)));
                    resize.Find("[data-split=start-sidebar]").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
                    Assert.Equal(new[] { new AppShellRev7PaneResize(AppShellRev7ResizablePane.StartSidebar, 276) }, changes);
                    break;
                case "app-shell.responsive-frame":
                    var responsive = Render<HarborlineAppShell>(p => p.Add(x => x.ShellId, "responsive")
                        .Add(x => x.Main, Text("Work orders")).Add(x => x.StartSidebar, Text("Start")));
                    await responsive.InvokeAsync(() => responsive.Instance.SetFrameWidth(1200, null));
                    Assert.Equal("desktop", responsive.Find("[data-shell-id]").GetAttribute("data-frame"));
                    await responsive.InvokeAsync(() => responsive.Instance.SetFrameWidth(600, null));
                    Assert.Equal("phone", responsive.Find("[data-shell-id]").GetAttribute("data-frame"));
                    Assert.Single(responsive.FindAll("main, [role=main]"));
                    break;
                default:
                    Assert.Fail($"Unknown canonical shell case {caseId}");
                    break;
            }
        });

}
