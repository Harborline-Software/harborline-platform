using Microsoft.Extensions.DependencyInjection;
using Bunit;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;
using Harborline.UIAdapters.Blazor.Components.Feedback;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class TooltipTests : BunitContext
{
    private const string ModulePath = "./_content/Harborline.UIAdapters.Blazor/tooltip.js";
    private readonly BunitJSModuleInterop module;
    private readonly RecordingReference connection = new();

    public TooltipTests()
    {
        module = JSInterop.SetupModule(ModulePath);
        var connecting = new PendingReference("connect");
        module.AddInvocationHandler(connecting);
        connecting.SetResult(connection);
    }

    [Fact]
    public async Task CancellationDuringDisconnectStillDisposesTheConnection()
    {
        var connecting = new PendingReference("connect");
        module.AddInvocationHandler(connecting);
        var cancelled = new CancelledDisposalReference();
        connecting.SetResult(cancelled);
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
        await cut.Instance.DisposeAsync();
        Assert.True(cancelled.Disposed);
    }

    [Fact]
    public async Task DisposingDuringConnectReleasesTheLateConnectionAndModuleOnce()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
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
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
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
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
        await cut.Instance.DisposeAsync();
        await cut.Instance.DisposeAsync();
        Assert.Equal(["dispose", "DisposeAsync"], connection.Calls);
    }

    [Fact]
    public void TriggerUsesDefaultStylingAndPreservesCallerClass()
    {
        var plain = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger()));
        Assert.Equal("hl-tooltip__button", plain.Find("button").GetAttribute("class"));

        var styled = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger("hl-icon-button")));
        Assert.Equal("hl-icon-button", styled.Find("button").GetAttribute("class"));

        var unstyled = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger("")));
        Assert.DoesNotContain("hl-tooltip__button", unstyled.Find("button").GetAttribute("class") ?? "");
    }

    [Fact]
    public void AnOpenBubbleIsHandedToTheModuleToStayInsideTheViewport()
    {
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
        var call = module.VerifyInvoke("connect");
        Assert.Equal(cut.Find("[role=tooltip]").GetAttribute("blazor:elementreference"), Assert.IsType<ElementReference>(call.Arguments[0]).Id);
        Assert.IsType<DotNetObjectReference<HarborlineTooltip>>(call.Arguments[1]);
    }

    [Fact]
    public void TheBubbleCarriesOnlyItsContentClassAndTheWrapperTakesTriggerClass()
    {
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.Side, TooltipSide.Right)
            .Add(x => x.Class, "content-consumer").Add(x => x.TriggerClass, "trigger-consumer").Add(x => x.ChildContent, Trigger()));
        Assert.Equal("hl-tooltip__content content-consumer", cut.Find("[role=tooltip]").GetAttribute("class"));
        Assert.Equal("hl-tooltip__trigger trigger-consumer", cut.Find(".hl-tooltip__trigger").GetAttribute("class"));
    }

    [Fact]
    public void AnOpenBubbleIsContainedAgainWhenItsSideOrContentChanges()
    {
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
        cut.Render(p => p.Add(x => x.Side, TooltipSide.Bottom));
        cut.Render(p => p.Add(x => x.Content, "A longer hint"));
        cut.Render(p => p.Add(x => x.Content, "A longer hint"));
        Assert.Single(module.Invocations["connect"]);
        Assert.Equal(["contain", "contain"], connection.Calls);
    }

    [Fact]
    public void ClosingReleasesTheConnectionAndReopeningConnectsAgain()
    {
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
        cut.Render(p => p.Add(x => x.Open, false));
        Assert.Equal(["dispose", "DisposeAsync"], connection.Calls);
        cut.Render(p => p.Add(x => x.Open, true));
        Assert.Equal(2, module.Invocations["connect"].Count);
    }

    [Fact]
    public async Task ReopeningDuringConnectBindsTheNewBubble()
    {
        var pending = new PendingReference("connect");
        module.AddInvocationHandler(pending);
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
        var first = Assert.IsType<ElementReference>(module.VerifyInvoke("connect").Arguments[0]).Id;
        cut.Render(p => p.Add(x => x.Open, false));
        cut.Render(p => p.Add(x => x.Open, true));
        var current = cut.Find("[role=tooltip]").GetAttribute("blazor:elementreference");
        Assert.NotEqual(first, current);
        var old = new RecordingReference();
        pending.SetResult(old);
        await Task.Delay(100);
        Assert.Equal(["dispose", "DisposeAsync"], old.Calls);
        Assert.Equal(2, module.Invocations["connect"].Count);
        Assert.Equal(current, Assert.IsType<ElementReference>(module.Invocations["connect"][1].Arguments[0]).Id);
    }

    [Fact]
    public async Task ARenderDuringAPendingImportImportsAndConnectsOnce()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
        cut.Render(p => p.Add(x => x.Content, "A longer hint"));
        var late = new RecordingReference();
        importing.SetResult(late);
        await late.SettleAsync(2);
        await Task.Delay(50);
        Assert.Single(JSInterop.Invocations, call => call.Identifier == "import");
        Assert.Equal(["connect"], late.Calls);
        // The single connect measured the bubble as it then was, so nothing is left to contain again.
        Assert.Empty(late.Returned.Single().Calls);
    }

    [Fact]
    public async Task ATooltipClosedDuringThePendingImportIsNeverConnected()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
        cut.Render(p => p.Add(x => x.Open, false));
        var late = new RecordingReference();
        importing.SetResult(late);
        await Task.Delay(100);
        Assert.Empty(late.Calls);
    }

    [Fact]
    public async Task AModuleArrivingAfterDisposalIsReleased()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, true).Add(x => x.ChildContent, Trigger()));
        await DisposeComponentsAsync();
        var late = new RecordingReference();
        importing.SetResult(late);
        await late.SettleAsync(1);
        Assert.Equal(["DisposeAsync"], late.Calls);
    }

    [Fact]
    public async Task DisposingCancelsAPendingOpen()
    {
        var states = new List<bool>();
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DelayDuration, 50).Add(x => x.OpenChanged, value => states.Add(value)).Add(x => x.ChildContent, Trigger()));
        cut.Find("button").MouseEnter();
        await DisposeComponentsAsync();
        await Task.Delay(200);
        Assert.Empty(states);
    }

    [Fact]
    public void AClosedTooltipNeverCallsTheModule()
    {
        Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger()));
        module.VerifyNotInvoke("connect");
    }
    [Fact]
    public void ActualTriggerOwnsDescriptionAndCombinedHoverFocusOwnership()
    {
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "More details").Add(x => x.DelayDuration, 0).Add(x => x.ChildContent, Trigger()));
        var trigger = cut.Find("button");
        Assert.False(trigger.HasAttribute("aria-describedby"));
        trigger.MouseEnter();
        cut.WaitForAssertion(() => Assert.Equal("tooltip", cut.Find("[role=tooltip]").GetAttribute("role")));
        trigger = cut.Find("button"); trigger.Focus(); trigger.MouseLeave();
        Assert.Single(cut.FindAll("[role=tooltip]"));
        trigger.Blur();
        Assert.Empty(cut.FindAll("[role=tooltip]"));
    }

    [Fact]
    public void ControlledTriggerEmitsWithoutMutatingVisibility()
    {
        var states = new List<bool>();
        var cut = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DelayDuration, 0).Add(x => x.Open, false)
            .Add(x => x.OpenChanged, value => states.Add(value)).Add(x => x.ChildContent, Trigger()));
        cut.Find("button").MouseEnter();
        cut.WaitForAssertion(() => Assert.Equal([true], states));
        Assert.Empty(cut.FindAll("[role=tooltip]"));
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.tooltip")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.tooltip", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current; if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = System.Text.Json.JsonDocument.Parse(raw); Assert.StartsWith("tooltip.", fixture.RootElement.GetProperty("id").GetString());
            var input = fixture.RootElement.GetProperty("input");
            var expected = fixture.RootElement.GetProperty("expected");
            switch (caseId)
            {
                case "tooltip.content-width":
                    var bubble = System.Text.RegularExpressions.Regex.Match(File.ReadAllText(Repo("projections/blazor/ui/hlp.ui.tooltip/wwwroot/tooltip.css")), @"\.hl-tooltip__content \{([^}]*)\}").Groups[1].Value;
                    Assert.Matches($@"(^|\s)inline-size: {expected.GetProperty("inlineSize").GetString()};", bubble);
                    Assert.Contains($"max-inline-size: {expected.GetProperty("maxInlineSize").GetString()};", bubble, StringComparison.Ordinal);
                    Assert.Equal(expected.GetProperty("wrapsPerCharacter").GetBoolean(), bubble.Contains("overflow-wrap: anywhere", StringComparison.Ordinal));
                    return;
                case "tooltip.viewport-contained":
                    var open = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.Open, true).Add(x => x.ChildContent, Trigger()));
                    Assert.Equal(open.Find("[role=tooltip]").GetAttribute("blazor:elementreference"), Assert.IsType<ElementReference>(module.VerifyInvoke("connect").Arguments[0]).Id);
                    return;
                case "tooltip.escape":
                {
                    // tooltip.js reports the Escape (from the trigger, where it stops propagation, or from anywhere on the
                    // page); conformance/hlp.ui.tooltip/tooltip-contain.test.mjs runs that half, since bUnit cannot execute it.
                    var states = new List<bool>();
                    var escaped = Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.DefaultOpen, input.GetProperty("open").GetBoolean())
                        .Add(x => x.OpenChanged, value => states.Add(value)).Add(x => x.ChildContent, Trigger()));
                    Assert.Equal("Escape", input.GetProperty("key").GetString());
                    var owner = Assert.IsType<DotNetObjectReference<HarborlineTooltip>>(module.VerifyInvoke("connect").Arguments[1]);
                    escaped.InvokeAsync(() => owner.Value.OnEscapeKey());
                    Assert.Equal(expected.GetProperty("visible").GetBoolean(), escaped.FindAll("[role=tooltip]").Count > 0);
                    Assert.Equal(expected.GetProperty("callbacks").GetInt32(), states.Count);
                    return;
                }
                case "tooltip.trigger-untouched":
                    Assert.Equal(expected.GetProperty("triggerClass").GetString(), Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger(input.GetProperty("callerClass").GetString()))).Find("button").GetAttribute("class"));
                    Assert.Equal(expected.GetProperty("defaultTriggerClass").GetString(), Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger())).Find("button").GetAttribute("class"));
                    return;
            }
            Assert.Empty(Render<HarborlineTooltip>(p => p.Add(x => x.Content, "Hint").Add(x => x.ChildContent, Trigger())).FindAll("[role=tooltip]"));
        });
    }

    private static string Repo(string relative) => Path.Combine(
        Environment.GetEnvironmentVariable("HARBORLINE_REPO_ROOT") ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../../")),
        relative);

    private static RenderFragment Trigger(string? cssClass = null) => builder =>
    {
        builder.OpenComponent<HarborlineTooltipTrigger>(0);
        builder.AddAttribute(1, nameof(HarborlineTooltipTrigger.ChildContent), (RenderFragment)(b => b.AddContent(0, "Help")));
        if (cssClass is not null) builder.AddAttribute(2, nameof(HarborlineTooltipTrigger.Class), cssClass);
        builder.CloseComponent();
    };
}
