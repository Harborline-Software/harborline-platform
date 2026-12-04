using Bunit;
using Microsoft.Extensions.DependencyInjection;
using Harborline.UIAdapters.Blazor.Browser;
using Harborline.UIAdapters.Blazor.Components.Scheduling;
using Harborline.UIAdapters.Blazor.Localization;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1319/defect-fixes. Pins the toolbar, view buttons and dialog copy that the file-level
// mutation run reported as unasserted. Oracles: the shipped English default strings, written
// here as literals, and the inline-direction chevrons (‹ points to the inline start).
public sealed class SchedulerMarkupTests : BunitContext
{
    private static readonly DateTimeOffset Anchor = new(2026, 8, 11, 9, 0, 0, TimeSpan.Zero);
    private static readonly SchedulerEvent Single = new("a", "Review", Anchor, Anchor.AddHours(1));
    private static readonly SchedulerEvent Series = new("s", "Drill", Anchor.AddHours(2), Anchor.AddHours(3), RecurrenceRule: "FREQ=DAILY;COUNT=1");

    public SchedulerMarkupTests() { JSInterop.Mode = JSRuntimeMode.Loose; Services.AddSingleton<IMediaQueryObserver>(new NarrowOff()); }

    private IRenderedComponent<HarborlineScheduler> Plain(SchedulerViewType view, bool readOnly = false, IReadOnlyList<SchedulerView>? views = null) =>
        Render<HarborlineScheduler>(p => p.Add(x => x.Data, new[] { Single, Series }).Add(x => x.DefaultView, view).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor)
            .Add(x => x.ReadOnly, readOnly).Add(x => x.Views, views).Add(x => x.EventDeleted, _ => { }));

    private static string[] Nav<T>(IRenderedComponent<T> cut) where T : Microsoft.AspNetCore.Components.IComponent => cut.FindAll("[data-toolbar-nav] button").Select(b => b.TextContent).ToArray();

    [Fact]
    public void ChevronsPointAlongTheInlineDirection()
    {
        Assert.Equal(["‹", "Today", "›"], Nav(Plain(SchedulerViewType.Week)));
        var rtl = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "ar-SA").Add(x => x.Direction, "rtl")
            .AddChildContent<HarborlineScheduler>(s => s.Add(x => x.Data, Array.Empty<SchedulerEvent>()).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor)));
        Assert.Equal("›", rtl.Find("[data-toolbar-nav] button:first-child").TextContent);
        Assert.Equal("‹", rtl.Find("[data-toolbar-nav] button:last-child").TextContent);
        Assert.Equal("rtl", rtl.Find(".hl-scheduler").GetAttribute("dir"));
    }

    [Fact]
    public void RootReportsViewAndReadOnly()
    {
        var editable = Plain(SchedulerViewType.Month).Find(".hl-scheduler");
        Assert.Equal("month", editable.GetAttribute("data-hl-view"));
        Assert.Equal("ltr", editable.GetAttribute("dir"));
        Assert.False(editable.HasAttribute("data-hl-readonly"));
        Assert.Equal("true", Plain(SchedulerViewType.Week, readOnly: true).Find(".hl-scheduler").GetAttribute("data-hl-readonly"));
    }

    [Fact]
    public void OnlyTheActiveViewButtonIsPressed()
    {
        var buttons = Plain(SchedulerViewType.Week).FindAll("[data-toolbar-views] button");
        Assert.Equal(["Day", "Week", "Month", "Agenda"], buttons.Select(b => b.TextContent));
        Assert.Equal(["false", "true", "false", "false"], buttons.Select(b => b.GetAttribute("aria-pressed")));
        Assert.Equal([null, "true", null, null], buttons.Select(b => b.GetAttribute("data-active")));
    }

    [Fact]
    public void AViewTitleReplacesTheDefaultLabel()
    {
        var cut = Plain(SchedulerViewType.Day, views: [new(SchedulerViewType.Day, "Shift"), new(SchedulerViewType.Week)]);
        Assert.Equal(["Shift", "Week"], cut.FindAll("[data-toolbar-views] button").Select(b => b.TextContent));
    }

    [Theory]
    [InlineData(SchedulerViewType.Day, "vertical")]
    [InlineData(SchedulerViewType.Agenda, "vertical")]
    [InlineData(SchedulerViewType.Week, "horizontal")]
    [InlineData(SchedulerViewType.Month, "horizontal")]
    public void ScrollAxisFollowsTheView(SchedulerViewType view, string axis) =>
        Assert.NotNull(Plain(view).Find($".hl-scheduler__scroll.hl-scroll-affordance--{axis}"));

    [Fact]
    public async Task NowActionIsLabelledNow()
    {
        var cut = Plain(SchedulerViewType.Day);
        Assert.Empty(cut.FindAll(".hl-scheduler__now-action"));
        await cut.InvokeAsync(() => cut.Instance.OnNowVisibilityAsync(true));
        Assert.Equal("Now", cut.Find(".hl-scheduler__now-action").TextContent);
    }

    // Each dialog check runs bare (the English fallback) and under a locale provider (the catalog key).
    private void Both(SchedulerViewType view, Action<Func<string, AngleSharp.Dom.IElement>, Func<string, IReadOnlyList<AngleSharp.Dom.IElement>>> check)
    {
        var bare = Plain(view);
        check(bare.Find, bare.FindAll);
        var hosted = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "en-US")
            .AddChildContent<HarborlineScheduler>(s => s.Add(x => x.Data, new[] { Single, Series }).Add(x => x.DefaultView, view).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor).Add(x => x.EventDeleted, _ => { })));
        check(hosted.Find, hosted.FindAll);
    }

    [Fact]
    public void NewEventEditorHasItsTitleFieldsAndSave() => Both(SchedulerViewType.Week, (find, findAll) =>
    {
        find("[data-hour-row='10']").DoubleClick();
        Assert.Equal("New event", find(".hl-dialog__title").TextContent);
        Assert.Equal(["Event title", "Start", "End"], findAll(".hl-scheduler__editor-field > span").Select(s => s.TextContent));
        Assert.Contains(findAll("button"), b => b.TextContent == "Save");
    });

    [Fact]
    public void EditingASingleEventSaysEditEvent() => Both(SchedulerViewType.Agenda, (find, findAll) =>
    {
        AgendaAction(findAll, "Review", "Edit event").Click();
        Assert.Equal("Edit event", find(".hl-dialog__title").TextContent);
    });

    [Fact]
    public void EditingARecurringEventAsksThenOpensTheOccurrence() => Both(SchedulerViewType.Agenda, (find, findAll) =>
    {
        AgendaAction(findAll, "Drill", "Edit event").Click();
        Assert.Equal("Edit recurring event", find(".hl-dialog__title").TextContent);
        Assert.Equal("Do you want to change only this event, or all events in the series?", find(".hl-dialog__description").TextContent);
        var choices = findAll(".hl-scheduler__dialog-actions button");
        Assert.Equal(["Edit this event", "Edit all events in the series"], choices.Select(b => b.TextContent));
        choices[0].Click();
        Assert.Equal("Edit this occurrence", find(".hl-dialog__title").TextContent);
    });

    [Fact]
    public void DeletingARecurringEventAsksWithDeleteWording() => Both(SchedulerViewType.Agenda, (find, findAll) =>
    {
        AgendaAction(findAll, "Drill", "Delete event").Click();
        Assert.Equal("Delete recurring event", find(".hl-dialog__title").TextContent);
        Assert.Equal("Do you want to delete only this event, or all events in the series?", find(".hl-dialog__description").TextContent);
        Assert.Equal(["Delete this event", "Delete all events in the series"], findAll(".hl-scheduler__dialog-actions button").Select(b => b.TextContent));
    });

    [Fact]
    public void PreviousAndTheToolbarLabelsAreNamed() => Both(SchedulerViewType.Week, (find, findAll) =>
    {
        Assert.Equal(["Previous", "Today", "Next"], findAll("[data-toolbar-nav] button").Select(b => b.GetAttribute("aria-label")));
    });

    [Fact]
    public void PreviousRequestsTheWeekBefore()
    {
        var requests = new List<DateTimeOffset>();
        var cut = Render<HarborlineScheduler>(p => p.Add(x => x.Data, new[] { Single }).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor).Add(x => x.DateChanged, value => requests.Add(value)));
        cut.Find("[aria-label=Previous]").Click();
        Assert.Equal([new DateTimeOffset(2026, 8, 4, 9, 0, 0, TimeSpan.Zero)], requests);
    }

    [Fact]
    public void TheTypedTitleIsSaved()
    {
        SchedulerEvent? added = null;
        var cut = Render<HarborlineScheduler>(p => p.Add(x => x.Data, Array.Empty<SchedulerEvent>()).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor).Add(x => x.EventAdded, value => added = value));
        cut.Find("[data-hour-row='10']").DoubleClick();
        cut.Find(".hl-scheduler__editor-field input").Input("Fire drill");
        cut.FindAll("button").First(b => b.TextContent == "Save").Click();
        Assert.Equal("Fire drill", added?.Title);
    }

    private static AngleSharp.Dom.IElement AgendaAction(Func<string, IReadOnlyList<AngleSharp.Dom.IElement>> findAll, string title, string action) =>
        findAll(".hl-scheduler__agenda > li").First(li => li.QuerySelector("strong")!.TextContent == title)
            .QuerySelectorAll(".hl-scheduler__agenda-actions button").First(b => b.TextContent == action);

    private sealed class NarrowOff : IMediaQueryObserver { public ValueTask<IMediaQuerySubscription> ObserveAsync(string query, Func<MediaQueryChange, ValueTask> callback, CancellationToken cancellationToken = default) => new(new Subscription(query)); private sealed class Subscription(string query) : IMediaQuerySubscription { public string Query { get; } = query; public bool Matches => false; public ValueTask DisposeAsync() => ValueTask.CompletedTask; } }
}
