using Microsoft.Extensions.DependencyInjection;
using System.Text.Json;
using AngleSharp.Dom;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Web;
using Microsoft.JSInterop;
using Harborline.UIAdapters.Blazor.Components.Navigation;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.tabs/fixtures.yaml),
// which the component never reads.
public sealed class TabsTests : BunitContext
{
    private const string ModulePath = "./_content/Harborline.UIAdapters.Blazor/tabs.js";
    private readonly BunitJSModuleInterop module;

    public TabsTests()
    {
        JSInterop.Mode = JSRuntimeMode.Loose;
        module = JSInterop.SetupModule(ModulePath);
    }

    [Fact]
    public async Task CancellationDuringDisconnectStillDisposesTheConnection()
    {
        var connecting = new PendingReference("connect");
        module.AddInvocationHandler(connecting);
        var cancelled = new CancelledDisposalReference();
        connecting.SetResult(cancelled);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        await cut.Instance.DisposeAsync();
        Assert.True(cancelled.Disposed);
    }

    [Fact]
    public async Task DisposingDuringConnectReleasesTheLateConnectionAndModuleOnce()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        var imported = new AwaitingRegistration("connect");
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("connect"); i++) await Task.Delay(10);
        Assert.Contains("connect", imported.Calls);
        await cut.Instance.DisposeAsync();
        var late = new RecordingReference();
        imported.Pending.SetResult(late);
        await late.SettleAsync(2);
        Assert.Equal(["dispose", "DisposeAsync"], late.Calls);
        Assert.Equal(1, imported.Calls.Count(call => call == "DisposeAsync"));
    }

    [Fact]
    public async Task RepeatedDisposalDisposesImportedModuleOnce()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        var imported = new RecordingReference();
        importing.SetResult(imported);
        await imported.SettleAsync(1);
        await cut.Instance.DisposeAsync();
        await cut.Instance.DisposeAsync();
        Assert.Equal(1, imported.Calls.Count(call => call == "DisposeAsync"));
    }

    [Fact]
    public async Task RepeatedDisposalReleasesEachInteropReferenceOnce()
    {
        var connection = new RecordingReference();
        var connecting = new PendingReference("connect");
        module.AddInvocationHandler(connecting);
        connecting.SetResult(connection);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        await cut.Instance.DisposeAsync();
        await cut.Instance.DisposeAsync();
        Assert.Equal(["dispose", "DisposeAsync"], connection.Calls);
    }

    [Fact]
    public void MalformedUtf16IdsAreDistinctAndLabelThePanel()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("\ud800", "A", false), ("\ud801", "B", false))).Add(x => x.Label, "Open tabs"));
        var tabs = cut.FindAll("[role=tab]");
        Assert.NotEqual(tabs[0].Id, tabs[1].Id);
        Assert.Equal(tabs[0].Id, cut.Find("[role=tabpanel]").GetAttribute("aria-labelledby"));
    }

    [Fact]
    public void SelectedTabBecomesTabStopWhenFocusLeaves()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs").Add(x => x.Activation, TabsActivation.Manual));
        Tab(cut, "Tasks").KeyDown(new KeyboardEventArgs { Key = "ArrowRight" });
        Tab(cut, "Pilot").Blur();
        Assert.Equal("0", Tab(cut, "Tasks").GetAttribute("tabindex"));
        Assert.Equal("-1", Tab(cut, "Pilot").GetAttribute("tabindex"));
    }

    [Fact]
    public void RovingTabStopFollowsFocusInRtlManualActivation()
    {
        module.Setup<bool>("isRtl", _ => true).SetResult(true);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs").Add(x => x.Activation, TabsActivation.Manual));
        Tab(cut, "Tasks").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft" });
        Assert.Equal("-1", Tab(cut, "Tasks").GetAttribute("tabindex"));
        Assert.Equal("0", Tab(cut, "Pilot").GetAttribute("tabindex"));
        Assert.Equal("Tasks", SelectedName(cut));
    }

    [Fact]
    public async Task DirectionLookupAfterCircuitDisconnectDoesNotThrowOrSelect()
    {
        module.Setup<bool>("isRtl", _ => true).SetException(new JSDisconnectedException("disconnected"));
        var changes = new List<string>();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs")
            .Add(x => x.ValueChanged, (string id) => changes.Add(id)));
        await Tab(cut, "Tasks").KeyDownAsync(new KeyboardEventArgs { Key = "ArrowRight" });
        Assert.Empty(changes);
    }

    [Fact]
    public async Task FocusAfterCircuitDisconnectDoesNotThrowOrSelect()
    {
        JSInterop.SetupVoid("Blazor._internal.domWrapper.focus", _ => true).SetException(new JSDisconnectedException("disconnected"));
        var changes = new List<string>();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs")
            .Add(x => x.ValueChanged, (string id) => changes.Add(id)));
        await Tab(cut, "Tasks").KeyDownAsync(new KeyboardEventArgs { Key = "End" });
        Assert.Empty(changes);
    }

    [Fact]
    public void EachClosableTabHasOneCloseControlWhenSelected()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("pilot", "Pilot", true), ("meeting", "Meeting", true))).Add(x => x.Label, "Open tabs"));
        Assert.Single(cut.FindAll("button[aria-label='Close Pilot']"));
        Assert.Single(cut.FindAll("button"), button => button.GetAttribute("aria-label") == "Close Pilot" || button.TextContent.Trim() == "Close Pilot");
        Assert.Single(cut.FindAll("button[aria-label='Close Meeting']"));
    }

    [Fact]
    public void TabsAreDirectChildrenAndPanelHasOneValidLabelReference()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("a b", "A", false), ("a%20b", "B", false))).Add(x => x.Label, "Open tabs"));
        var tabs = cut.FindAll("[role=tab]");
        Assert.All(tabs, tab => Assert.Equal("tablist", tab.ParentElement!.GetAttribute("role")));
        Assert.DoesNotContain(" ", tabs[0].Id);
        Assert.NotEqual(tabs[0].Id, tabs[1].Id);
        Assert.Equal(tabs[0].Id, cut.Find("[role=tabpanel]").GetAttribute("aria-labelledby"));
    }

    [Fact]
    public void TheTabsModuleWithholdsTheDefaultOnlyForHandledKeys()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("a", "A", false), ("b", "B", true))).Add(x => x.Label, "Open tabs"));
        Assert.Equal(["ArrowLeft ArrowRight Home End", "ArrowLeft ArrowRight Home End Delete Backspace"], cut.FindAll("[role=tab]").Select(tab => tab.GetAttribute("data-handled-keys")!).ToArray());
        var connect = Assert.Single(module.Invocations["connect"]);
        Assert.Equal(cut.Find("[role=tablist]").GetAttribute("blazor:elementreference"), Assert.IsType<ElementReference>(connect.Arguments[0]).Id);
    }

    [Fact]
    public void ACallerCloseLabelNamesTheCloseMark()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("pilot", "Pilot", true))).Add(x => x.Label, "Onglets").Add(x => x.CloseLabel, label => $"Fermer {label}"));
        Assert.Equal("Fermer Pilot", cut.Find(".hl-tabs__close").GetAttribute("aria-label"));
        Assert.Equal("Fermer Pilot", cut.Find(".hl-tabs__close").GetAttribute("title"));
    }

    [Fact]
    public void DuplicateIdsAreRefused()
    {
        var error = Assert.Throws<InvalidOperationException>(() => Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("a", "A", false), ("a", "B", false))).Add(x => x.Label, "Open tabs")));
        Assert.Equal("duplicate-tab-id", error.Message);
    }

    [Fact]
    public void AKeyPressedWithAltCtrlOrMetaIsLeftToTheBrowser()
    {
        var changes = new List<string>();
        var closed = new List<string>();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", true))).Add(x => x.Label, "Open tabs").Add(x => x.DefaultValue, "pilot")
            .Add(x => x.ValueChanged, (string next) => changes.Add(next)).Add(x => x.OnClose, (string gone) => closed.Add(gone)));
        Tab(cut, "Pilot").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft", AltKey = true });
        Tab(cut, "Pilot").KeyDown(new KeyboardEventArgs { Key = "ArrowLeft", MetaKey = true });
        Tab(cut, "Pilot").KeyDown(new KeyboardEventArgs { Key = "Home", CtrlKey = true });
        Tab(cut, "Pilot").KeyDown(new KeyboardEventArgs { Key = "Backspace", CtrlKey = true });
        Assert.Empty(changes);
        Assert.Empty(closed);
        Assert.Null(LastFocused());
        Assert.Equal("Pilot", SelectedName(cut));
    }

    [Fact]
    public void FocusMovesBeforeASlowSelectionCallbackCompletes()
    {
        var pending = new TaskCompletionSource();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs").Add(x => x.Value, "tasks")
            .Add(x => x.ValueChanged, (string _) => pending.Task));
        var refs = References(cut);
        var keyed = Tab(cut, "Tasks").KeyDownAsync(new KeyboardEventArgs { Key = "ArrowRight" });
        Assert.Equal(refs["Pilot"], LastFocused());
        pending.SetResult();
    }

    [Fact]
    public void TheInitialUncontrolledSelectionSurvivesAReorder()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))).Add(x => x.Label, "Open tabs"));
        cut.Render(p => p.Add(x => x.Items, Items(("pilot", "Pilot", false), ("tasks", "Tasks", false))));
        Assert.Equal("Tasks", SelectedName(cut));
    }

    [Fact]
    public async Task AConnectionArrivingAfterDisposalIsReleased()
    {
        var connecting = new PendingReference("connect");
        module.AddInvocationHandler(connecting);
        Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        await DisposeComponentsAsync();
        var late = new RecordingReference();
        connecting.SetResult(late);
        await late.SettleAsync(2);
        Assert.Equal(["dispose", "DisposeAsync"], late.Calls);
    }

    [Fact]
    public async Task ARenderDuringAPendingImportImportsAndConnectsOnce()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        cut.Render(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", false))));
        var late = new RecordingReference();
        importing.SetResult(late);
        await late.SettleAsync(2);
        await Task.Delay(50);
        Assert.Single(JSInterop.Invocations, call => call.Identifier == "import");
        Assert.Equal(["connect"], late.Calls);
    }

    [Fact]
    public async Task TabsEmptiedDuringAPendingImportAreNeverConnected()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false))).Add(x => x.Label, "Open tabs"));
        cut.Render(p => p.Add(x => x.Items, Array.Empty<HarborlineTabItem>()));
        var late = new RecordingReference();
        importing.SetResult(late);
        await Task.Delay(100);
        Assert.Empty(late.Calls);
    }

    [Fact]
    public void EachCloseButtonIsKeyboardReachableAndDoesNotActivateItsTab()
    {
        var closed = new List<string>();
        var changes = new List<string>();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", true))).Add(x => x.Label, "Open tabs")
            .Add(x => x.OnClose, (string id) => closed.Add(id)).Add(x => x.ValueChanged, (string id) => changes.Add(id)));
        var button = cut.Find(".hl-tabs__close");
        Assert.Equal("Close Pilot", button.GetAttribute("aria-label"));
        Assert.Null(button.GetAttribute("aria-hidden"));
        Assert.NotEqual("-1", button.GetAttribute("tabindex"));
        button.Click();
        Assert.Equal(["pilot"], closed);
        Assert.Empty(changes);
    }

    [Fact]
    public void TheHiddenCloseMarkNeverTakesFocusAndItsClickFocusesTheTabThenSelected()
    {
        var closed = new List<string>();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", true), ("meeting", "Meeting", true))).Add(x => x.Label, "Open tabs").Add(x => x.Value, "pilot")
            .Add(x => x.OnClose, (string gone) => closed.Add(gone)));
        var refs = References(cut);
        Assert.All(cut.FindAll(".hl-tabs__close"), mark => Assert.True(mark.HasAttribute("blazor:onmousedown:preventdefault"), mark.OuterHtml));
        cut.FindAll(".hl-tabs__close")[0].Click();
        Assert.Equal(["pilot"], closed);
        Assert.Equal(refs["Meeting"], LastFocused());
        cut.FindAll(".hl-tabs__close")[1].Click();
        Assert.Equal(["pilot", "meeting"], closed);
        Assert.Equal(refs["Pilot"], LastFocused());
    }

    [Fact]
    public void ClosingMovesFocusBeforeASlowSelectionCallbackCompletes()
    {
        var pending = new TaskCompletionSource();
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", true))).Add(x => x.Label, "Open tabs").Add(x => x.Value, "pilot")
            .Add(x => x.ValueChanged, (string _) => pending.Task));
        var refs = References(cut);
        var keyed = Tab(cut, "Pilot").KeyDownAsync(new KeyboardEventArgs { Key = "Delete" });
        Assert.Equal(refs["Tasks"], LastFocused());
        pending.SetResult();
    }

    // Interface and spec stylesheet define semantics and class hooks; the prototype supplies strip content.
    [Fact]
    public void MatchesSharedLiteralStripMarkup()
    {
        var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("tasks", "Tasks", false), ("pilot", "Pilot", true)))
            .Add(x => x.Label, "Open tabs").Add(x => x.Leading, Button("+")).Add(x => x.Trailing, Button("×"))
            .Add(x => x.ChildContent, Text("Body")));
        var root = cut.Find(".hl-tabs");
        var panel = cut.Find("[role=tabpanel]");
        var tabs = cut.FindAll("[role=tab]");
        var panelId = Assert.IsType<string>(panel.Id);
        Assert.EndsWith("-panel", panelId, StringComparison.Ordinal);
        Assert.True(panelId.Length > "-panel".Length);
        var firstId = Assert.IsType<string>(tabs[0].Id);
        var secondId = Assert.IsType<string>(tabs[1].Id);
        Assert.False(string.IsNullOrEmpty(firstId));
        Assert.False(string.IsNullOrEmpty(secondId));
        Assert.Equal(3, new[] { panelId, firstId, secondId }.Distinct(StringComparer.Ordinal).Count());
        Assert.All(tabs, tab => Assert.Equal(panelId, tab.GetAttribute("aria-controls")));
        Assert.Equal(firstId, panel.GetAttribute("aria-labelledby"));
        var ids = new Dictionary<string, string>(StringComparer.Ordinal) { [panelId] = "PANEL", [firstId] = "TAB-1", [secondId] = "TAB-2" };
        foreach (var element in root.QuerySelectorAll("*").Prepend(root).ToArray())
        {
            var geometry = element.ClassList.Contains("hl-tabs__closes") ? new[] { "left", "top", "width", "height" }
                : element.ClassList.Contains("hl-tabs__close") ? new[] { "left", "top" } : Array.Empty<string>();
            foreach (var attribute in element.Attributes.ToArray())
            {
                if (attribute.Name.StartsWith("blazor:", StringComparison.Ordinal) || attribute.Name is "data-handled-keys" or "data-tab-index" or "title") element.RemoveAttribute(attribute.Name);
                else if (attribute.Name == "style" && geometry.Length > 0)
                {
                    var remaining = WithoutGeometry(attribute.Value, geometry);
                    if (remaining.Length == 0) element.RemoveAttribute("style"); else element.SetAttribute("style", remaining);
                }
                else if (attribute.Name is "id" or "aria-controls" or "aria-labelledby" && ids.TryGetValue(attribute.Value, out var id)) element.SetAttribute(attribute.Name, id);
            }
            if (element.ClassList.Contains("hl-tabs__close")) element.InnerHtml = string.Empty;
        }
        Assert.Equal("color: red", WithoutGeometry("left: 1px; color: red; top: 2px", ["left", "top"]));
        var expected = File.ReadAllText(Repo("specs/modules/ui/hlp.ui.tabs/strip-markup.html"));
        root.OuterHtml.MarkupMatches(expected);
    }

    private static string WithoutGeometry(string style, string[] geometry)
    {
        // Split only on declaration delimiters outside strings and parentheses.
        var parts = new List<string>();
        var start = 0; var depth = 0; var quote = '\0'; var escaped = false;
        for (var i = 0; i < style.Length; i++)
        {
            var c = style[i];
            if (escaped) { escaped = false; continue; }
            if (c == '\\') { escaped = true; continue; }
            if (quote != '\0') { if (c == quote) quote = '\0'; continue; }
            if (c is '\'' or '"') { quote = c; continue; }
            if (c == '(') depth++; else if (c == ')' && depth > 0) depth--;
            else if (c == ';' && depth == 0) { parts.Add(style[start..i]); start = i + 1; }
        }
        parts.Add(style[start..]);
        return string.Join("; ", parts.Select(part => part.Trim()).Where(part => part.Length > 0 &&
            !geometry.Contains(part.Split(':', 2)[0].Trim(), StringComparer.OrdinalIgnoreCase)));
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.tabs")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.tabs", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () =>
        {
            var raw = SharedFixtureBatch.Current;
            var fixtures = string.IsNullOrWhiteSpace(raw) ? AllCases() : [JsonDocument.Parse(raw).RootElement];
            foreach (var fixture in fixtures) Conform(fixture);
        });
    }

    private void Conform(JsonElement fixture)
    {
        var id = fixture.GetProperty("id").GetString()!;
        var input = fixture.GetProperty("input");
        var expected = fixture.GetProperty("expected");
        switch (id)
        {
            case "tabs.roles":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, input.GetProperty("label").GetString()!).Add(x => x.DefaultValue, input.GetProperty("value").GetString()).Add(x => x.ChildContent, Text("Body")));
                var list = cut.Find("[role=tablist]");
                Assert.Equal(expected.GetProperty("tablistName").GetString(), list.GetAttribute("aria-label"));
                var tabs = list.QuerySelectorAll("[role=tab]");
                Assert.Equal(Strings(expected.GetProperty("tabs")), tabs.Select(tab => tab.TextContent).ToArray());
                Assert.Equal(expected.GetProperty("selected").GetString(), SelectedName(cut));
                Assert.Equal(expected.GetProperty("tabIndexes").EnumerateArray().Select(value => value.GetInt32().ToString(System.Globalization.CultureInfo.InvariantCulture)).ToArray(), tabs.Select(tab => tab.GetAttribute("tabindex")!).ToArray());
                var panel = cut.Find("[role=tabpanel]");
                Assert.All(tabs, tab => Assert.Equal(panel.Id, tab.GetAttribute("aria-controls")));
                Assert.Equal(expected.GetProperty("panelLabelledBySelected").GetBoolean(), panel.GetAttribute("aria-labelledby") == Tab(cut, expected.GetProperty("selected").GetString()!).Id);
                Assert.Equal(expected.GetProperty("panelTabIndex").GetInt32().ToString(System.Globalization.CultureInfo.InvariantCulture), panel.GetAttribute("tabindex"));
                return;
            }
            case "tabs.keyboard-automatic":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.DefaultValue, input.GetProperty("value").GetString()));
                var refs = References(cut);
                var focused = Strings(expected.GetProperty("focused"));
                var selected = Strings(expected.GetProperty("selected"));
                var current = "Tasks";
                var keys = Strings(input.GetProperty("keys"));
                for (var index = 0; index < keys.Length; index++)
                {
                    Tab(cut, current).KeyDown(new KeyboardEventArgs { Key = keys[index] });
                    Assert.Equal(refs[focused[index]], LastFocused());
                    Assert.Equal(selected[index], SelectedName(cut));
                    current = focused[index];
                }
                return;
            }
            case "tabs.keyboard-manual":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.DefaultValue, input.GetProperty("value").GetString()).Add(x => x.Activation, TabsActivation.Manual));
                var refs = References(cut);
                var focused = Strings(expected.GetProperty("focused"));
                var current = "Tasks";
                var keys = Strings(input.GetProperty("keys"));
                for (var index = 0; index < keys.Length; index++)
                {
                    Tab(cut, current).KeyDown(new KeyboardEventArgs { Key = keys[index] });
                    Assert.Equal(refs[focused[index]], LastFocused());
                    Assert.Equal(expected.GetProperty("selectedWhileMoving").GetString(), SelectedName(cut));
                    current = focused[index];
                }
                if (input.GetProperty("thenActivate").GetBoolean()) Tab(cut, current).Click();
                Assert.Equal(expected.GetProperty("selectedAfterActivate").GetString(), SelectedName(cut));
                return;
            }
            case "tabs.close":
            {
                var closed = new List<string>();
                var items = ItemsOf(input).ToList();
                var value = input.GetProperty("value").GetString();
                IRenderedComponent<HarborlineTabs>? cut = null;
                void Apply() => cut!.Render(p => p.Add(x => x.Items, items.ToArray()).Add(x => x.Value, value));
                cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, items.ToArray()).Add(x => x.Label, "Open tabs").Add(x => x.Value, value)
                    .Add(x => x.ValueChanged, (string next) => value = next)
                    .Add(x => x.OnClose, (string gone) => { closed.Add(gone); items.RemoveAll(item => item.Id == gone); }));
                var marks = cut.FindAll(".hl-tabs__close");
                Assert.Equal(expected.GetProperty("marks").GetInt32(), marks.Count);
                Assert.Equal(expected.GetProperty("marksHidden").GetBoolean(), marks.All(mark => mark.GetAttribute("aria-hidden") == "true"));
                Assert.Equal(expected.GetProperty("marksNamed").GetBoolean(), marks.Any(mark => mark.HasAttribute("aria-label")));
                Assert.Equal(["Close Pilot", "Close Meeting"], marks.Select(mark => mark.GetAttribute("aria-label")!).ToArray());
                Assert.All(marks, mark => Assert.Null(mark.Closest("[role=tablist]")));
                var button = cut.Find(".hl-tabs__close");
                Assert.Equal(expected.GetProperty("closeButtonName").GetString(), button.GetAttribute("aria-label"));
                Assert.Equal("BUTTON", button.TagName);
                Assert.Equal(expected.GetProperty("closeButtonInsideTablist").GetBoolean(), button.Closest("[role=tablist]") is not null);
                Assert.Equal(expected.GetProperty("closeButtonTabIndex").GetInt32().ToString(System.Globalization.CultureInfo.InvariantCulture), (button.GetAttribute("tabindex") ?? "0"));
                Assert.Equal(expected.GetProperty("keyshortcuts").GetString(), Tab(cut, "Meeting").GetAttribute("aria-keyshortcuts"));
                Assert.Null(Tab(cut, "Tasks").GetAttribute("aria-keyshortcuts"));
                var selected = new List<string?>();
                foreach (var step in input.GetProperty("steps").EnumerateArray())
                {
                    if (step.TryGetProperty("closeButton", out _)) cut.Find(".hl-tabs__close").Click();
                    else Tab(cut, step.GetProperty("on").GetString()!).KeyDown(new KeyboardEventArgs { Key = step.GetProperty("key").GetString()! });
                    Apply();
                    selected.Add(SelectedName(cut));
                }
                Assert.Equal(Strings(expected.GetProperty("closed")), closed.ToArray());
                Assert.Equal(Strings(expected.GetProperty("selectedAfter")), selected.ToArray());
                return;
            }
            case "tabs.close-selected":
            {
                var changes = new List<string>();
                var closed = new List<string>();
                var items = ItemsOf(input).ToList();
                var value = input.GetProperty("value").GetString();
                IRenderedComponent<HarborlineTabs>? cut = null;
                void Apply() => cut!.Render(p => p.Add(x => x.Items, items.ToArray()).Add(x => x.Value, value));
                cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, items.ToArray()).Add(x => x.Label, "Open tabs").Add(x => x.Value, value).Add(x => x.Activation, TabsActivation.Manual)
                    .Add(x => x.ValueChanged, (string next) => { changes.Add(next); value = next; })
                    .Add(x => x.OnClose, (string gone) => { closed.Add(gone); items.RemoveAll(item => item.Id == gone); }));
                var refs = References(cut);
                var selected = new List<string?>();
                var focused = new List<string?>();
                foreach (var step in input.GetProperty("steps").EnumerateArray())
                {
                    Tab(cut, step.GetProperty("on").GetString()!).KeyDown(new KeyboardEventArgs { Key = step.GetProperty("key").GetString()! });
                    Apply();
                    selected.Add(SelectedName(cut));
                    focused.Add(refs.Single(pair => pair.Value == LastFocused()).Key);
                }
                Assert.Equal(Strings(expected.GetProperty("selected")), selected.ToArray());
                Assert.Equal(Strings(expected.GetProperty("focused")), focused.ToArray());
                Assert.Equal(Strings(expected.GetProperty("valueChanges")), changes.ToArray());
                Assert.Equal(Strings(expected.GetProperty("closed")), closed.ToArray());
                return;
            }
            case "tabs.slots":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs")
                    .Add(x => x.Leading, Button(input.GetProperty("leading").GetString()!)).Add(x => x.Trailing, Button(input.GetProperty("trailing").GetString()!)));
                var order = cut.Find(".hl-tabs__strip").Children.Select(child => child.ClassList.Contains("hl-tabs__leading") ? "leading" : child.ClassList.Contains("hl-tabs__closes") ? "closes" : child.ClassList.Contains("hl-tabs__trailing") ? "trailing" : child.GetAttribute("role")).ToArray();
                Assert.Equal(Strings(expected.GetProperty("order")), order);
                Assert.Equal(expected.GetProperty("slotsInsideTablist").GetInt32(), cut.Find("[role=tablist]").QuerySelectorAll("button:not([role=tab]):not(.hl-tabs__close)").Length);
                return;
            }
            case "tabs.controlled":
            {
                var emitted = new List<string>();
                var click = input.GetProperty("click").GetString()!;
                var items = ItemsOf(input);
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, items).Add(x => x.Label, "Open tabs").Add(x => x.Value, input.GetProperty("value").GetString()).Add(x => x.ValueChanged, (string next) => emitted.Add(next)));
                Tab(cut, items.Single(item => item.Id == click).Label).Click();
                Assert.Equal(Strings(expected.GetProperty("emitted")), emitted.ToArray());
                Assert.Equal(expected.GetProperty("selected").GetString(), SelectedName(cut));
                return;
            }
            case "tabs.empty":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.Leading, Button(input.GetProperty("leading").GetString()!)).Add(x => x.ChildContent, Text("Body")));
                Assert.Equal(expected.GetProperty("tablists").GetInt32(), cut.FindAll("[role=tablist]").Count);
                Assert.Equal(expected.GetProperty("tabpanels").GetInt32(), cut.FindAll("[role=tabpanel]").Count);
                Assert.Equal(expected.GetProperty("leading").GetInt32(), cut.FindAll(".hl-tabs__leading").Count);
                return;
            }
            case "tabs.focus-controlled":
            {
                var emitted = new List<string>();
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.Value, input.GetProperty("value").GetString()).Add(x => x.ValueChanged, (string next) => emitted.Add(next)));
                var refs = References(cut);
                var current = "Tasks";
                var focused = Strings(expected.GetProperty("focused"));
                var keys = Strings(input.GetProperty("keys"));
                for (var index = 0; index < keys.Length; index++)
                {
                    Tab(cut, current).KeyDown(new KeyboardEventArgs { Key = keys[index] });
                    Assert.Equal(refs[focused[index]], LastFocused());
                    current = focused[index];
                }
                Assert.Equal(expected.GetProperty("selected").GetString(), SelectedName(cut));
                Assert.Equal(Strings(expected.GetProperty("emitted")), emitted.ToArray());
                return;
            }
            case "tabs.single-tab":
            {
                var emitted = new List<string>();
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.ValueChanged, (string next) => emitted.Add(next)));
                var refs = References(cut);
                var only = expected.GetProperty("focused").GetString()!;
                foreach (var key in Strings(input.GetProperty("keys")))
                {
                    Tab(cut, only).KeyDown(new KeyboardEventArgs { Key = key });
                    Assert.Equal(refs[only], LastFocused());
                }
                Assert.Equal(Strings(expected.GetProperty("emitted")), emitted.ToArray());
                Assert.Equal(expected.GetProperty("closeButtonName").GetString(), cut.Find(".hl-tabs__close").GetAttribute("aria-label"));
                return;
            }
            case "tabs.trailing-icon":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.DefaultValue, input.GetProperty("value").GetString()));
                foreach (var part in expected.GetProperty("parts").EnumerateObject())
                    Assert.Equal(Strings(part.Value), Tab(cut, part.Name).Children.Select(child => child.ClassName!).ToArray());
                Assert.Equal(expected.GetProperty("iconsHidden").GetBoolean(), cut.FindAll(".hl-tabs__icon").All(icon => icon.GetAttribute("aria-hidden") == "true"));
                Assert.Equal(Strings(expected.GetProperty("names")), cut.FindAll("[role=tab]").Select(tab => tab.TextContent).ToArray());
                Assert.Equal(expected.GetProperty("closeButtonName").GetString(), cut.Find(".hl-tabs__close").GetAttribute("aria-label"));
                return;
            }
            case "tabs.shrink":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs"));
                Assert.Equal(Strings(expected.GetProperty("names")), cut.FindAll("[role=tab]").Select(tab => tab.TextContent).ToArray());
                Assert.Equal(expected.GetProperty("titles").GetInt32(), cut.FindAll(".hl-tabs__tab [title]:not(.hl-tabs__close), [role=tab][title]").Count);
                AssertRules(expected.GetProperty("rules"));
                return;
            }
            case "tabs.overflow":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs")
                    .Add(x => x.Leading, Button(input.GetProperty("leading").GetString()!)).Add(x => x.Trailing, Button(input.GetProperty("trailing").GetString()!)));
                var list = cut.Find("[role=tablist]");
                Assert.Equal(expected.GetProperty("slotsInsideScroller").GetInt32(), list.QuerySelectorAll(".hl-tabs__leading, .hl-tabs__trailing").Length);
                // tabs.js marks the overflowing sides and reveals the selected or focused tab; it runs in
                // conformance/hlp.ui.tabs/tabs-keys.test.mjs against the same samples, because bUnit cannot execute it.
                Assert.Equal(list.GetAttribute("blazor:elementreference"), Assert.IsType<ElementReference>(module.Invocations["connect"].Last().Arguments[0]).Id);
                AssertRules(expected.GetProperty("rules"));
                return;
            }
            case "tabs.vertical":
            {
                var horizontal = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs"));
                Assert.Equal(expected.GetProperty("horizontalAriaOrientation").ValueKind == JsonValueKind.Null ? null : expected.GetProperty("horizontalAriaOrientation").GetString(), horizontal.Find("[role=tablist]").GetAttribute("aria-orientation"));
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, ItemsOf(input)).Add(x => x.Label, "Open tabs").Add(x => x.DefaultValue, input.GetProperty("value").GetString())
                    .Add(x => x.Orientation, TabsOrientation.Vertical)
                    .Add(x => x.Leading, Button(input.GetProperty("leading").GetString()!)).Add(x => x.Trailing, Button(input.GetProperty("trailing").GetString()!)));
                Assert.Equal(expected.GetProperty("ariaOrientation").GetString(), cut.Find("[role=tablist]").GetAttribute("aria-orientation"));
                Assert.Equal(expected.GetProperty("dataOrientation").GetString(), cut.Find(".hl-tabs").GetAttribute("data-orientation"));
                Assert.Equal(Strings(expected.GetProperty("handledKeys")), cut.FindAll("[role=tab]").Select(tab => tab.GetAttribute("data-handled-keys")!).ToArray());
                var order = cut.Find(".hl-tabs__strip").Children.Select(child => child.ClassList.Contains("hl-tabs__leading") ? "leading" : child.ClassList.Contains("hl-tabs__closes") ? "closes" : child.ClassList.Contains("hl-tabs__trailing") ? "trailing" : child.GetAttribute("role")).ToArray();
                Assert.Equal(Strings(expected.GetProperty("order")), order);
                var refs = References(cut);
                var focused = new List<string>();
                var selected = new List<string?>();
                var current = "Tasks";
                foreach (var key in Strings(input.GetProperty("keys")))
                {
                    Tab(cut, current).KeyDown(new KeyboardEventArgs { Key = key });
                    current = refs.SingleOrDefault(pair => pair.Value == LastFocused()).Key ?? current;
                    focused.Add(current);
                    selected.Add(SelectedName(cut));
                }
                Assert.Equal(Strings(expected.GetProperty("focused")), focused.ToArray());
                Assert.Equal(Strings(expected.GetProperty("selected")), selected.ToArray());
                AssertRules(expected.GetProperty("rules"));
                return;
            }
            case "tabs.projection-equivalence":
            {
                var cut = Render<HarborlineTabs>(p => p.Add(x => x.Items, Items(("a", "A", false))).Add(x => x.Label, "Open tabs").Add(x => x.Class, "consumer").AddUnmatched("data-test", "x").Add(x => x.ChildContent, Text("Body")));
                var root = cut.Find(".hl-tabs");
                Assert.Contains("consumer", root.ClassList);
                Assert.Equal("x", root.GetAttribute("data-test"));
                Assert.Equal("Body", cut.Find("[role=tabpanel]").TextContent);
                return;
            }
            default:
                throw new InvalidOperationException($"unhandled tabs case {id}");
        }
    }

    // bUnit writes an element reference id into the markup of the render that creates the element only,
    // so the ids are read once, straight after the first render; @key keeps each tab's element.
    private static Dictionary<string, string> References(IRenderedComponent<HarborlineTabs> cut) => cut.FindAll("[role=tab]").ToDictionary(tab => tab.TextContent, tab => tab.GetAttribute("blazor:elementreference")!);
    private string? LastFocused() => JSInterop.Invocations.Where(call => call.Identifier == "Blazor._internal.domWrapper.focus").Select(call => Assert.IsType<ElementReference>(call.Arguments[0]).Id).LastOrDefault();
    private static IElement Tab(IRenderedComponent<HarborlineTabs> cut, string name) => cut.FindAll("[role=tab]").Single(tab => tab.TextContent == name);
    private static string? SelectedName(IRenderedComponent<HarborlineTabs> cut) => cut.FindAll("[role=tab]").SingleOrDefault(tab => tab.GetAttribute("aria-selected") == "true")?.TextContent;
    private static HarborlineTabItem[] Items(params (string Id, string Label, bool Closable)[] items) => items.Select(item => new HarborlineTabItem(item.Id, item.Label, Closable: item.Closable)).ToArray();
    private static HarborlineTabItem[] ItemsOf(JsonElement input) => input.GetProperty("items").EnumerateArray().Select(item => new HarborlineTabItem(item.GetProperty("id").GetString()!, item.GetProperty("label").GetString()!,
        Icon: Icon(item, "icon"), Closable: item.TryGetProperty("closable", out var closable) && closable.GetBoolean(), TrailingIcon: Icon(item, "trailingIcon"))).ToArray();
    private static RenderFragment? Icon(JsonElement item, string property) => item.TryGetProperty(property, out var name)
        ? builder => { builder.OpenElement(0, "svg"); builder.AddAttribute(1, "data-icon", name.GetString()); builder.CloseElement(); }
        : null;
    // The declarations of a top-level rule, read from the Blazor stylesheet as written.
    private static void AssertRules(JsonElement rules)
    {
        var css = File.ReadAllText(Repo("projections/blazor/ui/hlp.ui.tabs/wwwroot/tabs.css")).ReplaceLineEndings("\n");
        foreach (var rule in rules.EnumerateObject())
        {
            var match = System.Text.RegularExpressions.Regex.Match(css, $@"(?:^|\n){System.Text.RegularExpressions.Regex.Escape(rule.Name)} \{{([^}}]*)\}}");
            Assert.True(match.Success, $"missing rule {rule.Name}");
            foreach (var line in Strings(rule.Value)) Assert.Contains(line, match.Groups[1].Value, StringComparison.Ordinal);
        }
    }
    private static string[] Strings(JsonElement array) => array.EnumerateArray().Select(value => value.GetString()!).ToArray();
    private static RenderFragment Text(string value) => builder => builder.AddContent(0, value);
    private static RenderFragment Button(string text) => builder => { builder.OpenElement(0, "button"); builder.AddAttribute(1, "type", "button"); builder.AddContent(2, text); builder.CloseElement(); };
    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);
    private static JsonElement[] AllCases() => JsonDocument.Parse(File.ReadAllText(Repo("conformance/hlp.ui.tabs/fixtures.yaml"))).RootElement.GetProperty("cases").EnumerateArray().Select(value => value.Clone()).ToArray();
}
