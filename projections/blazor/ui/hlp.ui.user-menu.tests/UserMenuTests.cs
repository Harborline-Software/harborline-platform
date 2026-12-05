using Microsoft.Extensions.DependencyInjection;
using Bunit;
using Microsoft.AspNetCore.Components;
using Harborline.UIAdapters.Blazor.Localization;
using Harborline.UIAdapters.Blazor.Shell;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class UserMenuTests : BunitContext
{
    [Fact]
    public async Task DisposalDuringCloseCleanupDoesNotRestoreFocus()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true));
        var imported = new PendingCleanup();
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("focusFirst"); i++) await Task.Delay(10);
        await cut.InvokeAsync(() => cut.Instance.OnEscapeKey());
        for (var i = 0; i < 100 && !imported.Calls.Contains("disposeOutside"); i++) await Task.Delay(10);
        Assert.Contains("disposeOutside", imported.Calls);
        var disposal = cut.Instance.DisposeAsync().AsTask();
        imported.Pending.SetResult();
        await disposal;
        Assert.DoesNotContain("focus", imported.Calls);
    }

    [Fact]
    public async Task DisposalWaitsForInitialFocusBeforeDisposingModule()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true));
        var imported = new PendingFocus();
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("focusFirst"); i++) await Task.Delay(10);
        Assert.Contains("focusFirst", imported.Calls);
        var disposal = cut.Instance.DisposeAsync().AsTask();
        try { Assert.DoesNotContain("DisposeAsync", imported.Calls); }
        finally { imported.Pending.SetResult(); }
        await disposal;
        for (var i = 0; i < 100 && !imported.Calls.Contains("DisposeAsync"); i++) await Task.Delay(10);
        Assert.Contains("DisposeAsync", imported.Calls);
    }

    private sealed class PendingFocus : Microsoft.JSInterop.IJSObjectReference
    {
        public TaskCompletionSource Pending { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public List<string> Calls { get; } = [];
        public ValueTask<T> InvokeAsync<T>(string identifier, object?[]? args)
        {
            Calls.Add(identifier);
            if (identifier == "focusFirst") return Wait<T>();
            return ValueTask.FromResult(typeof(T) == typeof(long) ? (T)(object)1L : default!);
        }
        private async ValueTask<T> Wait<T>() { await Pending.Task; return default!; }
        public ValueTask<T> InvokeAsync<T>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<T>(identifier, args);
        public ValueTask DisposeAsync() { Calls.Add("DisposeAsync"); return ValueTask.CompletedTask; }
    }

    [Fact]
    public async Task DisposalWaitsForCloseCleanupBeforeDisposingModule()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.Open, true));
        var imported = new PendingCleanup();
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("focusFirst"); i++) await Task.Delay(10);
        Assert.Contains("focusFirst", imported.Calls);
        cut.Render(p => p.Add(x => x.Open, false));
        for (var i = 0; i < 100 && !imported.Calls.Contains("disposeOutside"); i++) await Task.Delay(10);
        Assert.Contains("disposeOutside", imported.Calls);
        var disposal = cut.Instance.DisposeAsync().AsTask();
        try { Assert.DoesNotContain("DisposeAsync", imported.Calls); }
        finally { imported.Pending.SetResult(); }
        await disposal;
        Assert.Equal(new[] { "disposeOutside", "disposeKeys", "unplace", "DisposeAsync" }, imported.Calls.Where(c => c is "disposeOutside" or "disposeKeys" or "unplace" or "DisposeAsync"));
    }

    private sealed class PendingCleanup : Microsoft.JSInterop.IJSObjectReference
    {
        public TaskCompletionSource Pending { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public List<string> Calls { get; } = [];
        public ValueTask<T> InvokeAsync<T>(string identifier, object?[]? args)
        {
            Calls.Add(identifier);
            if (identifier == "disposeOutside") return Wait<T>();
            return ValueTask.FromResult(typeof(T) == typeof(long) ? (T)(object)1L : default!);
        }
        private async ValueTask<T> Wait<T>() { await Pending.Task; return default!; }
        public ValueTask<T> InvokeAsync<T>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<T>(identifier, args);
        public ValueTask DisposeAsync() { Calls.Add("DisposeAsync"); return ValueTask.CompletedTask; }
    }

    [Fact]
    public void InitiallyOpenMenuStartsAtFirstEnabledSafeItem()
    {
        var items = new UserMenuEntry[] { new("disabled", UserMenuEntryKind.Action, "Disabled", Disabled: true, ActivateAsync: () => Task.CompletedTask), new("unsafe", UserMenuEntryKind.Link, "Unsafe", Destination: "javascript:void(0)"), new("safe", UserMenuEntryKind.Link, "Safe", Destination: "/safe") };
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, items));
        Assert.Equal("-1", cut.Find("[data-hl-item=disabled]").GetAttribute("tabindex"));
        Assert.Equal("-1", cut.Find("[data-hl-item=unsafe]").GetAttribute("tabindex"));
        Assert.Equal("0", cut.Find("[data-hl-item=safe]").GetAttribute("tabindex"));
    }
    [Fact]
    public async Task FailedPendingRegistrationCompletesDeferredDisposal()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true));
        var imported = new FailedMenuRegistration();
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("observeKeys"); i++) await Task.Delay(10);
        Assert.Contains("observeKeys", imported.Calls);
        await cut.Instance.DisposeAsync();
        imported.Pending.SetException(new OperationCanceledException());
        for (var i = 0; i < 100 && !imported.Calls.Contains("DisposeAsync"); i++) await Task.Delay(10);
        Assert.Contains("disposeOutside", imported.Calls);
        Assert.Contains("DisposeAsync", imported.Calls);
    }

    private sealed class FailedMenuRegistration : Microsoft.JSInterop.IJSObjectReference
    {
        public TaskCompletionSource<long> Pending { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public List<string> Calls { get; } = [];
        public ValueTask<T> InvokeAsync<T>(string identifier, object?[]? args)
        {
            Calls.Add(identifier);
            if (identifier == "observeKeys") return Await<T>();
            return ValueTask.FromResult(typeof(T) == typeof(long) ? (T)(object)1L : default!);
        }
        private async ValueTask<T> Await<T>() => (T)(object)await Pending.Task;
        public ValueTask<T> InvokeAsync<T>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<T>(identifier, args);
        public ValueTask DisposeAsync() { Calls.Add("DisposeAsync"); return ValueTask.CompletedTask; }
    }

    [Fact]
    public async Task ClosedMenuReleasesPendingOutsideRegistrationWithoutWiringThePanel()
    {
        var runtime = new AwaitingRuntime();
        Services.AddSingleton<Microsoft.JSInterop.IJSRuntime>(runtime);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.Open, true));
        var imported = new AwaitingMenuRegistration();
        runtime.Import.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("observeOutside"); i++) await Task.Delay(10);
        Assert.Contains("observeOutside", imported.Calls);
        cut.Render(p => p.Add(x => x.Open, false));
        imported.Pending.SetResult(42);
        for (var i = 0; i < 100 && !imported.Calls.Contains("disposeOutside"); i++) await Task.Delay(10);
        Assert.Contains("disposeOutside", imported.Calls);
        Assert.DoesNotContain("observeKeys", imported.Calls);
        Assert.DoesNotContain("place", imported.Calls);
    }

    [Fact]
    public async Task CancelledOutsideCleanupStillReleasesOtherRegistrationsAndModule()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true));
        var imported = new CancelledMenuReference();
        importing.SetResult(imported);
        for (var i = 0; i < 100 && !imported.Calls.Contains("focusFirst"); i++) await Task.Delay(10);
        Assert.Contains("focusFirst", imported.Calls);
        await cut.Instance.DisposeAsync();
        Assert.Contains("disposeKeys", imported.Calls);
        Assert.Contains("unplace", imported.Calls);
        Assert.Contains("DisposeAsync", imported.Calls);
    }

    [Fact]
    public async Task RepeatedDisposalDisposesImportedModuleOnce()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true));
        var imported = new RecordingReference();
        importing.SetResult(imported);
        await imported.SettleAsync(1);
        await cut.Instance.DisposeAsync();
        await cut.Instance.DisposeAsync();
        Assert.Equal(1, imported.Calls.Count(call => call == "DisposeAsync"));
    }

    [Fact]
    public async Task ClosingDuringOutsideRegistrationDoesNotWireTheClosedPanel()
    {
        var module = JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/user-menu.js");
        module.Mode = JSRuntimeMode.Loose;
        var pending = module.Setup<long>("observeOutside", _ => true);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.Open, true));
        cut.Render(p => p.Add(x => x.Open, false));
        pending.SetResult(42);
        await Task.Delay(100);
        Assert.Contains(module.Invocations, call => call.Identifier == "disposeOutside" && (long)call.Arguments[0]! == 42);
        Assert.Empty(module.Invocations["observeKeys"]);
        Assert.Empty(module.Invocations["place"]);
    }

    [Fact]
    public void CustomMenuItemsUseNativeTabOrderAndSharedAttributes()
    {
        var items = new UserMenuEntry[] { new("custom", UserMenuEntryKind.Custom, Content: b => b.AddContent(0, "Custom")), new("action", UserMenuEntryKind.Action, "Action", ActivateAsync: () => Task.CompletedTask), new("disabled", UserMenuEntryKind.Action, "Disabled", Disabled: true, ActivateAsync: () => Task.CompletedTask) };
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, items));
        Assert.Equal("custom", cut.Find(".hl-user-menu__custom").GetAttribute("data-item-id"));
        Assert.Null(cut.Find("[data-hl-item=action]").GetAttribute("tabindex"));
        Assert.Equal("true", cut.Find("[data-hl-item=disabled]").GetAttribute("aria-disabled"));
    }
    [Theory]
    [InlineData("javascript:void(0)")][InlineData("//example.invalid/")][InlineData("data:text/html,x")][InlineData("vbscript:msgbox(1)")][InlineData(" /safe")][InlineData("/\\evil")][InlineData("/bad\npath")][InlineData("https://")]
    public void UnsafeDestinationIsDisabled(string destination)
    {
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, [new("unsafe", UserMenuEntryKind.Link, "Unsafe", Destination: destination)]));
        var item = cut.Find("[role=menuitem]");
        Assert.Equal("A", item.TagName);
        Assert.False(item.HasAttribute("href"));
        Assert.Equal("true", item.GetAttribute("aria-disabled"));
        Assert.Equal("-1", item.GetAttribute("tabindex"));
    }

    [Theory]
    [InlineData("/path")][InlineData("./path")][InlineData("../path")][InlineData("?q=1")][InlineData("#section")][InlineData("http://example.invalid/a")][InlineData("https://example.invalid/a")]
    public void AllowedDestinationRemainsALink(string destination)
    {
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, [new("safe", UserMenuEntryKind.Link, "Safe", Destination: destination)]));
        Assert.Equal(destination, cut.Find("[role=menuitem]").GetAttribute("href"));
    }

    public UserMenuTests()=>JSInterop.Mode=JSRuntimeMode.Loose;
    [Fact]
    public async Task AModuleArrivingAfterDisposalIsReleased()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, [new UserMenuEntry("profile", UserMenuEntryKind.Action, "Profile", ActivateAsync: () => Task.CompletedTask)]));
        await DisposeComponentsAsync();
        var late = new RecordingReference();
        importing.SetResult(late);
        await late.SettleAsync(1);
        Assert.Equal(["DisposeAsync"], late.Calls);
    }
    [Fact]
    public async Task AMenuClosedDuringThePendingImportIsNeverWired()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.Open, true).Add(x => x.Items, [new UserMenuEntry("profile", UserMenuEntryKind.Action, "Profile", ActivateAsync: () => Task.CompletedTask)]));
        cut.Render(p => p.Add(x => x.Open, false));
        var late = new RecordingReference();
        importing.SetResult(late);
        await Task.Delay(100);
        Assert.Empty(late.Calls);
    }
    [Fact]
    public async Task AMenuReopenedDuringThePendingImportImportsAndWiresOnce()
    {
        var importing = new PendingReference("import");
        JSInterop.AddInvocationHandler(importing);
        var cut = Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.Open, true).Add(x => x.Items, [new UserMenuEntry("profile", UserMenuEntryKind.Action, "Profile", ActivateAsync: () => Task.CompletedTask)]));
        cut.Render(p => p.Add(x => x.Open, false));
        cut.Render(p => p.Add(x => x.Open, true));
        var late = new RecordingReference();
        importing.SetResult(late);
        await late.SettleAsync(4);
        await Task.Delay(50);
        Assert.Single(JSInterop.Invocations, call => call.Identifier == "import");
        Assert.Equal(["observeOutside", "observeKeys", "place", "focusFirst"], late.Calls);
    }
    [Theory]
    [InlineData("observeOutside", "disposeOutside")]
    [InlineData("observeKeys", "disposeKeys")]
    [InlineData("place", "unplace")]
    public async Task PendingRegistrationIsReleasedAfterDisposal(string registration, string release)
    {
        var module = JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/user-menu.js");
        module.Setup<long>("observeOutside", _ => true).SetResult(1);
        module.Setup<long>("observeKeys", _ => true).SetResult(2);
        module.Setup<long>("place", _ => true).SetResult(3);
        var pending = module.Setup<long>(registration, _ => true);
        Render<HarborlineUserMenu>(p => p.Add(x => x.Identity, new UserIdentity("Ada")).Add(x => x.DefaultOpen, true).Add(x => x.Items, [new UserMenuEntry("profile", UserMenuEntryKind.Action, "Profile", ActivateAsync: () => Task.CompletedTask)]));
        await DisposeComponentsAsync();
        pending.SetResult(42);
        await Task.Delay(100);
        Assert.Contains(module.Invocations, call => call.Identifier == release && (long)call.Arguments[0]! == 42);
    }
    [Fact] public void SimpleItemsUseMenuAndPreserveOrder(){var items=new UserMenuEntry[]{new("profile",UserMenuEntryKind.Action,"Profile",ActivateAsync:()=>Task.CompletedTask),new("settings",UserMenuEntryKind.Link,"Settings",Destination:"/settings")};var cut=Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity("Ada Lovelace","ada@example.test")).Add(x=>x.Items,items));Assert.Equal("AL",cut.Find(".hl-user-menu__avatar").TextContent.Trim());cut.Find(".hl-user-menu__trigger").Click();Assert.Equal("menu",cut.Find(".hl-user-menu__surface").GetAttribute("role"));Assert.False(cut.Find(".hl-user-menu__surface").HasAttribute("aria-modal"));Assert.Equal(new[]{"profile","settings"},cut.FindAll("[data-hl-item]").Select(node=>node.GetAttribute("data-hl-item")));}
    [Fact] public void CustomContentUsesDialog(){var items=new[]{new UserMenuEntry("theme",UserMenuEntryKind.Custom,Content:builder=>builder.AddMarkupContent(0,"<button>Theme</button>"),CloseOnSelect:false)};var cut=Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity("Ada")).Add(x=>x.Items,items));cut.Find(".hl-user-menu__trigger").Click();Assert.Equal("dialog",cut.Find(".hl-user-menu__surface").GetAttribute("role"));}
    [Fact] public void ActionInvokesOnceAndCloses(){var calls=0;var items=new[]{new UserMenuEntry("profile",UserMenuEntryKind.Action,"Profile",ActivateAsync:()=>{calls++;return Task.CompletedTask;})};var cut=Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity("Ada")).Add(x=>x.Items,items));cut.Find(".hl-user-menu__trigger").Click();cut.Find("[data-hl-item=profile]").Click();Assert.Equal(1,calls);Assert.Empty(cut.FindAll(".hl-user-menu__surface"));}
    // Roving focus must reach the item that was navigated to whatever kinds and separators precede it,
    // must include the appended Sign out entry (as in React), and typeahead must cycle from the
    // current item. Focus requests are asserted by the item identity they name.
    private static UserMenuEntry[] Mixed()=>[new("profile",UserMenuEntryKind.Action,"Profile",ActivateAsync:()=>Task.CompletedTask),new("docs",UserMenuEntryKind.Link,"Docs",Destination:"/docs"),new("separator-1",UserMenuEntryKind.Separator),new("settings",UserMenuEntryKind.Action,"Settings",ActivateAsync:()=>Task.CompletedTask)];
    private (IRenderedComponent<HarborlineUserMenu> Cut,BunitJSModuleInterop Module,List<bool> Changes) OpenMixed()
    {
        var module=JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/user-menu.js");module.Mode=JSRuntimeMode.Loose;var changes=new List<bool>();
        var cut=Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity("Ada")).Add(x=>x.Items,Mixed()).Add(x=>x.OnSignOut,()=>{}).Add(x=>x.OpenChanged,v=>changes.Add(v)));
        cut.Find("button.hl-user-menu__trigger").Click();
        return (cut,module,changes);
    }
    private static string? FocusedItem(BunitJSModuleInterop module)=>module.Invocations["focusItem"].Count==0?null:module.Invocations["focusItem"][^1].Arguments[1] as string??"<sign-out>";
    [Fact] public void ArrowsReachTheNavigatedItemAcrossKindsSeparatorsAndSignOut()
    {
        var (cut,module,_)=OpenMixed();var panel=cut.Find("[role=menu]");
        var visited=new List<string?>();
        foreach(var key in new[]{"ArrowDown","ArrowDown","ArrowDown","ArrowDown","Home","End"}){panel.KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key=key});visited.Add(FocusedItem(module));}
        Assert.Equal(["docs","settings","<sign-out>","profile","profile","<sign-out>"],visited);
    }
    [Fact] public void TypeaheadCyclesFromTheCurrentItem()
    {
        var (cut,module,_)=OpenMixed();var panel=cut.Find("[role=menu]");
        var visited=new List<string?>();
        foreach(var key in new[]{"s","s","s"}){panel.KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key=key});visited.Add(FocusedItem(module));}
        Assert.Equal(["settings","<sign-out>","settings"],visited);
    }
    [Fact] public void DirectFocusMovesTheRovingPosition()
    {
        var (cut,module,_)=OpenMixed();
        cut.Find("[data-hl-item=docs]").Focus();
        cut.Find("[role=menu]").KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key="ArrowDown"});
        Assert.Equal("settings",FocusedItem(module));
    }
    [Fact] public void TypeaheadIgnoresModifiedKeys()
    {
        var (cut,module,_)=OpenMixed();
        cut.Find("[role=menu]").KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key="s",CtrlKey=true});
        Assert.Null(FocusedItem(module));
    }
    [Fact] public void TabLeavingTheMenuClosesItWithoutPullingFocusBack()
    {
        var (cut,module,changes)=OpenMixed();var focusBefore=module.Invocations["focus"].Count;
        cut.Find("[role=menu]").KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key="Tab"});
        Assert.Empty(cut.FindAll("[role=menu]"));
        Assert.Equal([true,false],changes);
        Assert.Equal(focusBefore,module.Invocations["focus"].Count);
    }
    [Theory,Trait("ModuleConformance","hlp.ui.user-menu")] [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.user-menu", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            AssertFixturePrefix("user-menu.");Assert.NotNull(Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity("Ada"))));
            var raw=SharedFixtureBatch.Current;if(string.IsNullOrWhiteSpace(raw))return;
            using var fixture=System.Text.Json.JsonDocument.Parse(raw);
            AssertCase(fixture.RootElement.GetProperty("id").GetString()!,fixture.RootElement.GetProperty("input"),fixture.RootElement.GetProperty("expected"));
        });
    }
    // Targeted neutral-case semantics: each case runs the production component against the fixture's
    // own input and expected values. Escape and outside pointers arrive through the component's
    // [JSInvokable] entry points (user-menu.js observes them in a browser). projection-equivalence
    // compares lanes; rtl-touch asserts the touch marker and direction, the 44px minimum being
    // stylesheet behaviour. An unknown case id fails.
    // viewport-contained is user-menu.js arithmetic, run against this fixture by conformance/hlp.ui.user-menu/user-menu-position.test.mjs.
    private static readonly string[] Unasserted=["user-menu.projection-equivalence","user-menu.viewport-contained"];
    private (IRenderedComponent<HarborlineUserMenu> Cut,BunitJSModuleInterop Module,List<bool> Changes) Menu(IReadOnlyList<UserMenuEntry> items,Action<ComponentParameterCollectionBuilder<HarborlineUserMenu>>? more=null,UserIdentity? identity=null,bool open=false)
    {
        var module=JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/user-menu.js");module.Mode=JSRuntimeMode.Loose;var changes=new List<bool>();
        var cut=Render<HarborlineUserMenu>(p=>{p.Add(x=>x.Identity,identity??new UserIdentity("Ada Lovelace")).Add(x=>x.Items,items).Add(x=>x.OpenChanged,v=>changes.Add(v));more?.Invoke(p);});
        if(open)cut.Find("button.hl-user-menu__trigger").Click();
        return (cut,module,changes);
    }
    private static UserMenuEntry Act(string id,string label,Action? invoked=null,bool closeOnSelect=true,bool disabled=false)=>new(id,UserMenuEntryKind.Action,label,ActivateAsync:()=>{invoked?.Invoke();return Task.CompletedTask;},CloseOnSelect:closeOnSelect,Disabled:disabled);
    // The trigger, panel and sign-out names, read with the surface open, then closed again.
    private static (string? Trigger,string? Panel,string? SignOut) MenuNames<T>(IRenderedComponent<T> cut) where T:IComponent
    {
        cut.Find(".hl-user-menu__trigger").Click();
        var names=(cut.Find(".hl-user-menu__trigger").GetAttribute("aria-label"),cut.Find(".hl-user-menu__surface").GetAttribute("aria-label"),cut.Find(".hl-user-menu__sign-out").TextContent.Trim());
        cut.Find(".hl-user-menu__trigger").Click();
        return names;
    }
    private static (string? Trigger,string? Panel,string? SignOut) Names(System.Text.Json.JsonElement names)=>(names.GetProperty("trigger").GetString(),names.GetProperty("panel").GetString(),names.GetProperty("signOut").GetString());
    private IRenderedComponent<HarborlineLocaleProvider> InHostCatalog(System.Text.Json.JsonElement host,string name,UserMenuLabels? labels)=>
        Render<HarborlineLocaleProvider>(p=>p.Add(x=>x.Locale,host.GetProperty("locale").GetString()).Add(x=>x.Catalog,host.GetProperty("entries").EnumerateObject().ToDictionary(entry=>entry.Name,entry=>entry.Value.GetString()!))
            .AddChildContent<HarborlineUserMenu>(c=>{c.Add(x=>x.Identity,new UserIdentity(name)).Add(x=>x.OnSignOut,()=>{});if(labels is not null)c.Add(x=>x.Labels,labels);}));
    // A record holding only the fixture's labels: a trigger template ({name}), panel and sign-out text.
    internal static UserMenuLabels PartialLabels(System.Text.Json.JsonElement given)
    {
        string? Given(string field)=>given.TryGetProperty(field,out var value)?value.GetString():null;
        var trigger=Given("trigger");
        return new UserMenuLabels{Trigger=trigger is null?null:name=>trigger.Replace("{name}",name,StringComparison.Ordinal),Panel=Given("panel"),SignOut=Given("signOut")};
    }
    private static bool Open(IRenderedComponent<HarborlineUserMenu> cut)=>cut.FindAll(".hl-user-menu__surface").Count>0;
    private static void Key(IRenderedComponent<HarborlineUserMenu> cut,string key)=>cut.Find(".hl-user-menu__surface").KeyDown(new Microsoft.AspNetCore.Components.Web.KeyboardEventArgs{Key=key});
    private void AssertCase(string id,System.Text.Json.JsonElement input,System.Text.Json.JsonElement expected)
    {
        static string[] Strings(System.Text.Json.JsonElement element)=>element.EnumerateArray().Select(value=>value.GetString()!).ToArray();
        switch(id)
        {
            case "user-menu.identity":
            {
                var (cut,_,_)=Menu([Act("profile","Profile")],identity:new UserIdentity(input.GetProperty("name").GetString()!,input.GetProperty("email").GetString(),input.GetProperty("role").GetString()),open:true);
                var header=cut.Find(".hl-user-menu__identity").TextContent;
                Assert.Equal(expected.GetProperty("allIdentityFieldsPreserved").GetBoolean(),new[]{"name","email","role"}.All(field=>header.Contains(input.GetProperty(field).GetString()!,StringComparison.Ordinal)));
                Assert.Contains(expected.GetProperty("triggerNameIncludes").GetString()!,cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-label"));
                break;
            }
            case "user-menu.initials":
                Assert.Equal(Strings(expected.GetProperty("initials")),Strings(input.GetProperty("names")).Select(name=>Menu([],identity:new UserIdentity(name)).Cut.Find(".hl-user-menu__avatar").TextContent.Trim()).ToArray());
                break;
            case "user-menu.avatar":
            {
                var (cut,_,_)=Menu([],identity:new UserIdentity("Ada Lovelace",AvatarUri:input.GetProperty("avatarUri").GetString()));
                var name=cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-label");
                Assert.Equal(expected.GetProperty("initiallyImage").GetBoolean(),cut.FindAll(".hl-user-menu__avatar img").Count==1);
                cut.Find(".hl-user-menu__avatar img").TriggerEvent("onerror",new Microsoft.AspNetCore.Components.Web.ErrorEventArgs());
                Assert.Equal(expected.GetProperty("fallbackInitials").GetBoolean(),cut.FindAll(".hl-user-menu__avatar img").Count==0&&cut.Find(".hl-user-menu__avatar").TextContent.Trim()=="AL");
                Assert.Equal(expected.GetProperty("triggerNameStable").GetBoolean(),cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-label")==name);
                break;
            }
            case "user-menu.presence":
            {
                var presence=Enum.Parse<Harborline.UIAdapters.Blazor.Components.DataDisplay.AvatarPresence>(input.GetProperty("presence").GetString()!,ignoreCase:true);
                var (cut,_,_)=Menu([],identity:new UserIdentity(input.GetProperty("name").GetString()!){Presence=presence});
                var avatar=cut.Find(".hl-user-menu__avatar");
                Assert.Contains(expected.GetProperty("avatarClass").GetString()!,avatar.ClassList);
                Assert.Equal(expected.GetProperty("dataPresence").GetString(),avatar.GetAttribute("data-presence"));
                Assert.Equal(expected.GetProperty("ariaHidden").GetString(),avatar.GetAttribute("aria-hidden"));
                Assert.Equal(expected.GetProperty("dots").GetInt32(),avatar.QuerySelectorAll(".hl-avatar__presence").Length);
                Assert.Equal(expected.GetProperty("triggerName").GetString(),cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-label"));
                Assert.Equal(expected.GetProperty("dotsWithoutPresence").GetInt32(),Menu([],identity:new UserIdentity(input.GetProperty("name").GetString()!)).Cut.FindAll(".hl-avatar__presence").Count);
                break;
            }
            case "user-menu.closed":
            {
                var (cut,_,_)=Menu([Act("profile","Profile")],p=>p.Add(x=>x.Open,input.GetProperty("open").GetBoolean()));
                Assert.Equal(expected.GetProperty("triggerExpanded").GetBoolean(),cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-expanded")=="true");
                Assert.Equal(expected.GetProperty("surfaceMounted").GetBoolean(),Open(cut));
                break;
            }
            case "user-menu.toggle":
            {
                var (cut,_,_)=Menu([Act("profile","Profile")]);var states=new List<bool>();
                for(var i=0;i<input.GetProperty("activations").GetInt32();i++){cut.Find("button.hl-user-menu__trigger").Click();states.Add(cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-expanded")=="true");Assert.Equal(expected.GetProperty("singleSurface").GetBoolean(),cut.FindAll(".hl-user-menu__surface").Count<=1);}
                Assert.Equal(expected.GetProperty("openStates").EnumerateArray().Select(value=>value.GetBoolean()).ToArray(),states.ToArray());
                break;
            }
            case "user-menu.simple-pattern":
            {
                var items=Strings(input.GetProperty("kinds")).Select((kind,index)=>kind switch{"separator"=>new UserMenuEntry($"s{index}",UserMenuEntryKind.Separator),"link"=>new UserMenuEntry($"l{index}",UserMenuEntryKind.Link,$"Link {index}",Destination:"/x"),_=>Act($"a{index}",$"Action {index}")}).ToArray();
                var (cut,module,_)=Menu(items,open:true);
                Assert.Equal(expected.GetProperty("surfaceRole").GetString(),cut.Find(".hl-user-menu__surface").GetAttribute("role"));
                Key(cut,"ArrowDown");
                Assert.Equal(expected.GetProperty("completeKeyboardModel").GetBoolean(),module.Invocations["focusItem"].Count==1&&(string?)module.Invocations["focusItem"][0].Arguments[1]=="l1");
                break;
            }
            case "user-menu.custom-pattern":
            {
                var (cut,module,_)=Menu([new("theme",UserMenuEntryKind.Custom,Content:builder=>builder.AddMarkupContent(0,"<select aria-label=\"Theme\"><option>Light</option></select>"))],open:true);
                Assert.Equal(expected.GetProperty("surfaceRole").GetString(),cut.Find(".hl-user-menu__surface").GetAttribute("role"));
                Assert.Equal(expected.GetProperty("embeddedNativeSemantics").GetBoolean(),cut.FindAll("select[aria-label=Theme]").Count==1&&cut.FindAll("[role=menuitem]").Count==0);
                break;
            }
            case "user-menu.ordered-entries":
            {
                var ids=Strings(input.GetProperty("ids"));
                var (cut,_,_)=Menu(ids.Select(entry=>entry.StartsWith("separator",StringComparison.Ordinal)?new UserMenuEntry(entry,UserMenuEntryKind.Separator):Act(entry,entry)).ToArray(),open:true);
                Assert.Equal(Strings(expected.GetProperty("renderOrder")),cut.FindAll(".hl-user-menu__items > *").Select(node=>node.TagName=="HR"?ids.First(entry=>entry.StartsWith("separator",StringComparison.Ordinal)):node.GetAttribute("data-hl-item")!).ToArray());
                break;
            }
            case "user-menu.selection":
            case "user-menu.keep-open":
            {
                var invoked=new List<string>();var activate=input.GetProperty("activate").GetString()!;
                var keep=input.TryGetProperty("closeOnSelect",out var close)&&!close.GetBoolean();
                var (cut,_,_)=Menu([Act(activate,"Entry",()=>invoked.Add(activate),closeOnSelect:!keep)],open:true);
                cut.Find($"[data-hl-item={activate}]").Click();
                Assert.Equal(Strings(expected.GetProperty("invocations")),invoked.ToArray());
                if(expected.TryGetProperty("closed",out var closed))Assert.Equal(closed.GetBoolean(),!Open(cut));
                if(expected.TryGetProperty("open",out var stays))Assert.Equal(stays.GetBoolean(),Open(cut));
                break;
            }
            case "user-menu.custom-keep-open":
            {
                var (cut,_,_)=Menu([new(input.GetProperty("customControl").GetString()!,UserMenuEntryKind.Custom,Content:builder=>builder.AddMarkupContent(0,"<button type=\"button\">Theme</button>"),CloseOnSelect:input.GetProperty("closeOnSelect").GetBoolean())],open:true);
                cut.Find(".hl-user-menu__custom").Click();
                Assert.Equal(expected.GetProperty("nativeControlActivated").GetBoolean(),cut.FindAll(".hl-user-menu__custom button").Count==1);
                Assert.Equal(expected.GetProperty("open").GetBoolean(),Open(cut));
                break;
            }
            case "user-menu.disabled":
            {
                var calls=0;var disabled=input.GetProperty("disabled").GetString()!;
                var (cut,module,_)=Menu([Act("profile","Profile"),Act(disabled,"Billing",()=>calls++,disabled:true),new UserMenuEntry("docs",UserMenuEntryKind.Link,"Docs",Destination:"/docs"),new UserMenuEntry("help",UserMenuEntryKind.Link,"Help",Destination:"/help",Disabled:true)],open:true);
                Assert.Equal(expected.GetProperty("visible").GetBoolean(),cut.FindAll($"[data-hl-item={disabled}]").Count==1);
                Key(cut,"ArrowDown");
                Assert.Equal(expected.GetProperty("navigationSkips").GetBoolean(),(string?)module.Invocations["focusItem"][^1].Arguments[1]=="docs");
                Assert.True(cut.Find($"[data-hl-item={disabled}]").HasAttribute("disabled"));
                cut.Find($"[data-hl-item={disabled}]").Click();
                Assert.Equal(expected.GetProperty("invocations").GetInt32(),calls);
                Assert.Equal(expected.GetProperty("navigations").GetInt32(),cut.FindAll("[data-hl-item=help][href]").Count);
                break;
            }
            case "user-menu.sign-out":
            {
                var calls=0;
                var (cut,_,_)=Menu([Act("profile","Profile")],p=>p.Add(x=>x.OnSignOut,()=>calls++),open:true);
                Assert.Equal(expected.GetProperty("appendedAfterItems").GetBoolean(),cut.FindAll(".hl-user-menu__items > *").Last().ClassList.Contains("hl-user-menu__sign-out"));
                cut.Find(".hl-user-menu__sign-out").Click();
                Assert.Equal(expected.GetProperty("invocations").GetInt32(),calls);
                Assert.Equal(expected.GetProperty("closed").GetBoolean(),!Open(cut));
                break;
            }
            case "user-menu.dismissal-focus":
            {
                var outcomes=new Dictionary<string,(bool Closed,bool TriggerFocused)>();
                foreach(var method in Strings(input.GetProperty("methods")))
                {
                    var (cut,module,_)=Menu([Act("profile","Profile")],open:true);var before=module.Invocations["focus"].Count;
                    if(method=="Escape")cut.InvokeAsync(()=>cut.Instance.OnEscapeKey()).GetAwaiter().GetResult();
                    else if(method=="trigger-toggle")cut.Find("button.hl-user-menu__trigger").Click();
                    else cut.InvokeAsync(()=>cut.Instance.OnOutsidePointer()).GetAwaiter().GetResult();
                    outcomes[method]=(!Open(cut),module.Invocations["focus"].Count>before);
                }
                Assert.Equal(expected.GetProperty("allClose").GetBoolean(),outcomes.Values.All(outcome=>outcome.Closed));
                Assert.Equal(expected.GetProperty("escapeAndToggleRestoreTrigger").GetBoolean(),outcomes["Escape"].TriggerFocused&&outcomes["trigger-toggle"].TriggerFocused);
                Assert.Equal(expected.GetProperty("outsideTargetRetainsFocus").GetBoolean(),!outcomes["outside-pointer"].TriggerFocused);
                break;
            }
            case "user-menu.keyboard-menu":
            {
                var calls=0;
                var (cut,module,_)=Menu([Act("profile","Profile",()=>calls++),new UserMenuEntry("docs",UserMenuEntryKind.Link,"Docs",Destination:"/docs")],p=>p.Add(x=>x.OnSignOut,()=>{}),open:true);
                string? Focused()=>module.Invocations["focusItem"].Count==0?null:module.Invocations["focusItem"][^1].Arguments[1] as string??"<sign-out>";
                Key(cut,"ArrowDown");var roving=Focused()=="docs"&&cut.Find("[data-hl-item=docs]").GetAttribute("tabindex")=="0";
                Key(cut,"End");Key(cut,"ArrowDown");var wraps=Focused()=="profile";Key(cut,"ArrowUp");var wrapsBack=Focused()=="<sign-out>";
                Key(cut,"p");var typeahead=Focused()=="profile";
                cut.Find("[data-hl-item=profile]").Click();
                Assert.Equal(expected.GetProperty("rovingFocus").GetBoolean(),roving);
                Assert.Equal(expected.GetProperty("wraps").GetBoolean(),wraps&&wrapsBack);
                Assert.Equal(expected.GetProperty("typeahead").GetBoolean(),typeahead);
                Assert.Equal(expected.GetProperty("activationExactlyOnce").GetBoolean(),calls==1);
                break;
            }
            case "user-menu.keyboard-dialog":
            {
                var (cut,module,changes)=Menu([new("theme",UserMenuEntryKind.Custom,Content:builder=>builder.AddMarkupContent(0,"<button type=\"button\">First</button><button type=\"button\">Second</button>"))],open:true);
                Key(cut,"ArrowDown");
                Assert.Equal(expected.GetProperty("noInventedMenuNavigation").GetBoolean(),module.Invocations["focusItem"].Count==0);
                Key(cut,"Tab");
                Assert.Equal(expected.GetProperty("nativeTabOrder").GetBoolean(),Open(cut));
                cut.InvokeAsync(()=>cut.Instance.OnEscapeKey()).GetAwaiter().GetResult();
                Assert.Equal(expected.GetProperty("escapeCloses").GetBoolean(),!Open(cut)&&changes.Last()==false);
                break;
            }
            case "user-menu.placement":
            {
                var seen=new HashSet<string>();
                foreach(var placement in Strings(input.GetProperty("placements")))foreach(var alignment in Strings(input.GetProperty("alignments")))
                {
                    var p=Enum.Parse<UserMenuPlacement>(placement,true);var a=alignment switch{"inline-start"=>UserMenuAlignment.InlineStart,"center"=>UserMenuAlignment.Center,_=>UserMenuAlignment.InlineEnd};
                    var root=Menu([],b=>b.Add(x=>x.Placement,p).Add(x=>x.Alignment,a)).Cut.Find(".hl-user-menu");
                    seen.Add($"{root.GetAttribute("data-placement")}|{root.GetAttribute("data-alignment")}");
                }
                Assert.Equal(expected.GetProperty("allDistinct").GetBoolean(),seen.Count==Strings(input.GetProperty("placements")).Length*Strings(input.GetProperty("alignments")).Length);
                var defaults=Menu([]).Cut.Find(".hl-user-menu");
                Assert.Equal(expected.GetProperty("defaults").GetProperty("placement").GetString(),defaults.GetAttribute("data-placement"));
                Assert.Equal(expected.GetProperty("defaults").GetProperty("alignment").GetString(),defaults.GetAttribute("data-alignment"));
                break;
            }
            case "user-menu.rtl-touch":
            {
                var (cut,_,_)=Menu([],p=>p.Add(x=>x.Direction,input.GetProperty("direction").GetString()).Add(x=>x.CanShowRail,input.GetProperty("canShowRail").GetBoolean()));
                Assert.Equal(expected.GetProperty("logicalAlignment").GetBoolean(),cut.Find(".hl-user-menu").GetAttribute("dir")=="rtl");
                // Touch sizing applies exactly when the rail cannot be shown; the pixel minimum is stylesheet behaviour.
                Assert.Equal(!input.GetProperty("canShowRail").GetBoolean(),cut.Find("button.hl-user-menu__trigger").GetAttribute("data-hl-touch")=="true");
                break;
            }
            case "user-menu.localization":
            {
                var template=input.GetProperty("triggerLabel").GetString()!;
                var (cut,_,_)=Menu([Act("profile","Profile")],p=>p.Add(x=>x.Labels,new UserMenuLabels(name=>template.Replace("{name}",name,StringComparison.Ordinal),input.GetProperty("panelLabel").GetString()!,input.GetProperty("signOutLabel").GetString()!)).Add(x=>x.OnSignOut,()=>{}),open:true);
                Assert.Equal(expected.GetProperty("allChromeCallerControlled").GetBoolean(),
                    cut.Find("button.hl-user-menu__trigger").GetAttribute("aria-label")==template.Replace("{name}","Ada Lovelace",StringComparison.Ordinal)
                    &&cut.Find(".hl-user-menu__surface").GetAttribute("aria-label")==input.GetProperty("panelLabel").GetString()
                    &&cut.Find(".hl-user-menu__sign-out").TextContent.Trim()==input.GetProperty("signOutLabel").GetString());
                break;
            }
            case "user-menu.catalog-defaults":
            {
                var name=input.GetProperty("name").GetString()!;
                Assert.Equal(Names(expected.GetProperty("defaultCatalog")),MenuNames(Render<HarborlineUserMenu>(p=>p.Add(x=>x.Identity,new UserIdentity(name)).Add(x=>x.OnSignOut,()=>{}))));
                Assert.Equal(Names(expected.GetProperty("hostCatalog")),MenuNames(InHostCatalog(input.GetProperty("hostCatalog"),name,null)));
                break;
            }
            case "user-menu.caller-text-exact":
            {
                // The record is caller text: the fixture's labels are written onto the English default record.
                var given=input.GetProperty("labels");
                string? Given(string field)=>given.TryGetProperty(field,out var value)?value.GetString():null;
                var labels=UserMenuLabels.English with{Panel=Given("panel")??UserMenuLabels.English.Panel,SignOut=Given("signOut")??UserMenuLabels.English.SignOut};
                var (_,panel,signOut)=MenuNames(InHostCatalog(input.GetProperty("hostCatalog"),input.GetProperty("name").GetString()!,labels));
                Assert.Equal((expected.GetProperty("panel").GetString(),expected.GetProperty("signOut").GetString()),(panel,signOut));
                break;
            }
            case "user-menu.partial-labels":
            {
                // Each fixture label sets that field of a new record; every field it omits stays null and comes
                // from the catalog. Every name is asserted.
                Assert.Equal(Names(expected.GetProperty("partial")),MenuNames(InHostCatalog(input.GetProperty("hostCatalog"),input.GetProperty("name").GetString()!,PartialLabels(input.GetProperty("labels")))));
                // Blank labels (ECMA-262 white space and line terminators only, U+FEFF included) fall back; a U+0085-only label is kept.
                Assert.Equal(Names(expected.GetProperty("blank")),MenuNames(InHostCatalog(input.GetProperty("hostCatalog"),input.GetProperty("name").GetString()!,PartialLabels(input.GetProperty("blankLabels")))));
                break;
            }
            case "user-menu.catalog-blank-set":
            {
                // Host catalog text made only of U+FEFF is blank and falls back to the default catalog; only U+0085 is kept.
                Assert.Equal((expected.GetProperty("trigger").GetString(),expected.GetProperty("panel").GetString(),expected.GetProperty("signOut").GetString()),MenuNames(InHostCatalog(input.GetProperty("hostCatalog"),input.GetProperty("name").GetString()!,null)));
                break;
            }
            case "user-menu.invalid-input":
            {
                var errors=new List<string>();
                void Capture(Action render){try{render();errors.Add("none");}catch(InvalidOperationException error){errors.Add(error.Message);}}
                Capture(()=>Menu([],identity:new UserIdentity(input.GetProperty("name").GetString()!)));
                Capture(()=>Menu(Strings(input.GetProperty("duplicateIds")).Select(entry=>Act(entry,entry)).ToArray()));
                Capture(()=>Menu([new UserMenuEntry("docs",UserMenuEntryKind.Link,"Docs")]));
                Assert.Equal("link-without-destination",input.GetProperty("invalidEntry").GetString());
                Assert.Equal(Strings(expected.GetProperty("errors")),errors.ToArray());
                break;
            }
            case "user-menu.top-layer":
            {
                // bUnit has no top layer: the surface carries popover and user-menu.js places it once per opening.
                var (cut,module,_)=Menu([Act("profile","Profile")],open:input.GetProperty("open").GetBoolean());
                var surface=cut.Find(".hl-user-menu__surface");
                Assert.Equal(expected.GetProperty("popover").GetString(),surface.GetAttribute("popover"));
                Assert.Equal(expected.GetProperty("showPopoverCalls").GetInt32(),module.Invocations["place"].Count);
                Assert.Equal(expected.GetProperty("surfaceInsideRoot").GetBoolean(),cut.Find(".hl-user-menu").Contains(surface));
                break;
            }
            case "user-menu.surface-theme":
            {
                // The stylesheet is byte-identical to React's, whose jsdom test also renders it inside the host rule.
                var css=File.ReadAllText(Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../../../../../../","projections/blazor/ui/hlp.ui.user-menu/wwwroot/user-menu.css")));
                var rule=System.Text.RegularExpressions.Regex.Match(css,@"\.hl-user-menu__surface\{([^}]*)\}").Groups[1].Value.Split(';');
                Assert.Contains($"background:{expected.GetProperty("surface").GetProperty("background").GetString()}",rule);
                Assert.Contains($"color:{expected.GetProperty("surface").GetProperty("color").GetString()}",rule);
                break;
            }
            default:
                Assert.Contains(id,Unasserted);
                break;
        }
    }
    private static void AssertFixturePrefix(string prefix){var raw=SharedFixtureBatch.Current;if(string.IsNullOrWhiteSpace(raw))return;using var fixture=System.Text.Json.JsonDocument.Parse(raw);Assert.StartsWith(prefix,fixture.RootElement.GetProperty("id").GetString());}
}
