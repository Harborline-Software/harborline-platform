using AngleSharp.Dom;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class AppShellRev7ResponsiveTests : BunitContext
{
    public AppShellRev7ResponsiveTests() => JSInterop.Mode = JSRuntimeMode.Loose;

    private static RenderFragment Text(string label) => builder => builder.AddContent(0, label);

    private IRenderedComponent<HarborlineAppShellRev7> Shell(bool endPanel, Action<KeyboardEventArgs>? escape = null) =>
        Render<HarborlineAppShellRev7>(p =>
        {
            p.Add(x => x.ShellId, "responsive-shell")
                .Add(x => x.Navigation, Text("Package destinations"))
                .Add(x => x.StartSidebar, Text("Start contents"))
                .Add(x => x.Main, Text("Main contents"))
                .Add(x => x.EndSidebar, Text("End contents"));
            if (endPanel) p.Add(x => x.EndPanel, Text("End panel contents"));
            if (escape is not null) p.Add(x => x.OnEscape, escape);
        });

    private static Task At(IRenderedComponent<HarborlineAppShellRev7> cut, double width) =>
        cut.Instance.SetFrameWidth(width, null);

    [Theory]
    [InlineData(false, 1248)]
    [InlineData(true, 1728)]
    public async Task Sidebar_uses_harness_breakpoint_even_with_an_open_start_sidebar(bool panel, int threshold)
    {
        var cut = Shell(panel);
        await At(cut, threshold - 1);
        Assert.Equal("popover", cut.Find("[data-frame]").GetAttribute("data-end-sidebar-mode"));
        Assert.True(cut.Find("[data-pane=end-sidebar]").HasAttribute("hidden"));
        Assert.False(cut.Find("[data-pane=start-sidebar]").HasAttribute("hidden"));
        await At(cut, threshold);
        Assert.Equal("inline", cut.Find("[data-frame]").GetAttribute("data-end-sidebar-mode"));
        Assert.False(cut.Find("[data-pane=end-sidebar]").HasAttribute("hidden"));
    }

    [Fact]
    public async Task End_panel_docks_at_1180_and_reverts_on_shrink()
    {
        var cut = Shell(endPanel: true);
        await At(cut, 1179);
        Assert.Equal("true", cut.Find("[data-pane=end-panel]").GetAttribute("data-overlay"));
        await At(cut, 1180);
        Assert.False(cut.Find("[data-pane=end-panel]").HasAttribute("data-overlay"));
        await At(cut, 1179);
        Assert.Equal("true", cut.Find("[data-pane=end-panel]").GetAttribute("data-overlay"));
    }

    [Fact]
    public async Task Narrow_sidebar_disclosure_handles_escape_with_focus_return_before_host_escape()
    {
        var hostEscapes = 0;
        var cut = Shell(endPanel: false, _ => hostEscapes++);
        await At(cut, 1000);
        cut.Find("[aria-controls=responsive-shell-end-sidebar]").Click();
        Assert.False(cut.Find("[data-pane=end-sidebar]").HasAttribute("hidden"));
        Assert.Equal("true", cut.Find("[aria-controls=responsive-shell-end-sidebar]").GetAttribute("aria-expanded"));
        var root = cut.Find("[data-frame]");
        root.KeyDown(new KeyboardEventArgs { Key = "Escape" });
        Assert.True(cut.Find("[data-pane=end-sidebar]").HasAttribute("hidden"));
        Assert.Equal("false", cut.Find("[aria-controls=responsive-shell-end-sidebar]").GetAttribute("aria-expanded"));
        Assert.Equal(0, hostEscapes);
        Assert.Equal(2, JSInterop.Invocations.Count(invocation => invocation.Identifier == "Blazor._internal.domWrapper.focus"));
        root.KeyDown(new KeyboardEventArgs { Key = "Escape" });
        Assert.Equal(1, hostEscapes);
    }

    [Fact]
    public async Task Phone_state_follows_container_and_preserves_navigation_and_main()
    {
        var cut = Shell(endPanel: false);
        await At(cut, 640);
        Assert.Equal("phone", cut.Find("[data-frame]").GetAttribute("data-frame"));
        Assert.Equal("Package destinations", cut.Find("[data-pane=navigation]").TextContent);
        Assert.True(cut.Find("[data-pane=start-sidebar]").HasAttribute("hidden"));
        cut.Find("[aria-controls=responsive-shell-start-sidebar]").Click();
        Assert.False(cut.Find("[data-pane=start-sidebar]").HasAttribute("hidden"));
        await At(cut, 641);
        Assert.Equal("desktop", cut.Find("[data-frame]").GetAttribute("data-frame"));
        Assert.Equal("Package destinations", cut.Find("[data-pane=navigation]").TextContent);
        Assert.Equal("Main contents", cut.Find("main").TextContent);
        Assert.False(cut.Find("[data-pane=start-sidebar]").HasAttribute("hidden"));
        await At(cut, 640);
        Assert.True(cut.Find("[data-pane=start-sidebar]").HasAttribute("hidden"));
    }

    [Theory]
    [InlineData("start", 640)]
    [InlineData("end", 1247)]
    public async Task Resize_restores_focus_when_the_popover_close_button_disappears(string side, int narrow)
    {
        var cut = Shell(endPanel: false);
        await At(cut, narrow);
        cut.Find($"[aria-controls=responsive-shell-{side}-sidebar]").Click();
        var before = JSInterop.Invocations.Count(call => call.Identifier == "Blazor._internal.domWrapper.focus");

        // The observer identifies a disappearing close control separately from persistent pane content.
        await cut.Instance.SetFrameWidth(narrow + 1, $"{side}-close");

        Assert.Empty(cut.FindAll($"[data-pane={side}-sidebar] .hl-app-shell__details-close"));
        Assert.False(cut.Find($"[data-pane={side}-sidebar]").HasAttribute("hidden"));
        Assert.Equal(before + 1, JSInterop.Invocations.Count(call => call.Identifier == "Blazor._internal.domWrapper.focus"));
    }
}
