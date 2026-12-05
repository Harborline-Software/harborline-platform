using System.Text.RegularExpressions;
using Bunit;
using Microsoft.Extensions.DependencyInjection;
using Harborline.UIAdapters.Blazor.Browser;
using Harborline.UIAdapters.Blazor.Components.Scheduling;
using Harborline.UIAdapters.Blazor.Localization;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1319/defect-fixes. Oracles: literal catalog overrides, and the de-DE field order
// (day before month, "d. MMMM yyyy") that the culture's own long-date pattern defines.
public sealed class SchedulerCultureFixesTests : BunitContext
{
    private static readonly DateTimeOffset Anchor = new(2026, 8, 11, 9, 0, 0, TimeSpan.Zero);
    private static readonly SchedulerEvent[] Events = [new("a", "Review", Anchor, Anchor.AddHours(1))];

    public SchedulerCultureFixesTests() { JSInterop.Mode = JSRuntimeMode.Loose; Services.AddSingleton<IMediaQueryObserver>(new NarrowOff()); }

    private IRenderedComponent<HarborlineLocaleProvider> RenderIn(string locale, SchedulerViewType view, IReadOnlyDictionary<string, string>? catalog = null) =>
        Render<HarborlineLocaleProvider>(p => p
            .Add(x => x.Locale, locale)
            .Add(x => x.Catalog, catalog)
            .AddChildContent<HarborlineScheduler>(s => s.Add(x => x.Data, Events).Add(x => x.DefaultView, view).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor)));

    [Fact]
    public void LabelsComeFromTheLocaleCatalog()
    {
        var cut = RenderIn("fr-FR", SchedulerViewType.Week, new Dictionary<string, string> { ["scheduler.today"] = "Aujourd’hui", ["scheduler.allDay"] = "Toute la journée" });
        Assert.Equal("Aujourd’hui", cut.Find("[data-toolbar-nav] button:nth-child(2)").TextContent);
        Assert.Equal("Toute la journée", cut.Find(".hl-scheduler__all-day-label").TextContent);
    }

    [Fact]
    public void EventAndWeekRangeLabelsAreCatalogTemplates()
    {
        var cut = RenderIn("en-US", SchedulerViewType.Week, new Dictionary<string, string>
        {
            ["scheduler.eventLabel"] = "{title} [{start}|{end}]",
            ["scheduler.weekRange"] = "from {start} until {end}",
        });
        Assert.Matches(new Regex(@"^Review \[[^|]+\|[^\]]+\]$"), cut.Find(".hl-scheduler__event-main").GetAttribute("aria-label"));
        Assert.DoesNotContain(" to ", cut.Find(".hl-scheduler__event-main").GetAttribute("aria-label"));
        Assert.Matches(new Regex(@"^from .+ until .+$"), cut.Find(".hl-scheduler__range").TextContent);
    }

    [Fact]
    public void DayHeaderFollowsTheCultureFieldOrder()
    {
        var cut = RenderIn("de-DE", SchedulerViewType.Day);
        Assert.Matches(new Regex(@"^\S+, 11\. August 2026$"), cut.Find(".hl-scheduler__range").TextContent);
    }

    [Fact]
    public void WeekRangeAndDayHeadingsPutTheDayBeforeTheMonthInGerman()
    {
        var cut = RenderIn("de-DE", SchedulerViewType.Week);
        Assert.Matches(new Regex(@"^9\. \S+ – 15\. \S+ 2026$"), cut.Find(".hl-scheduler__range").TextContent);
        Assert.Matches(new Regex(@"^\S+, 11\. \S+$"), cut.FindAll(".hl-scheduler__day-heading")[2].TextContent);
    }

    [Theory]
    [InlineData("es-ES", @"^\S+, 11 de \S+$")]
    [InlineData("pt-BR", @"^\S+, 11 de \S+$")]
    [InlineData("ru-RU", @"^\S+, 11 \S+$")]
    [InlineData("hu-HU", @"^\p{L}\S* 11\.")]
    public void DayHeadingsDropTheYearWithItsConnector(string locale, string heading) =>
        Assert.Matches(new Regex(heading), RenderIn(locale, SchedulerViewType.Week).FindAll(".hl-scheduler__day-heading")[2].TextContent);

    [Fact]
    public void AgendaDatePutsTheDayBeforeTheMonthInGerman()
    {
        var cut = RenderIn("de-DE", SchedulerViewType.Agenda);
        Assert.Matches(new Regex(@"^11\. \S+ · "), cut.Find(".hl-scheduler__agenda time").TextContent);
    }

    [Fact]
    public void EnglishUsOutputIsUnchanged()
    {
        Assert.Equal("Tuesday, August 11, 2026", RenderIn("en-US", SchedulerViewType.Day).Find(".hl-scheduler__range").TextContent);
        var week = RenderIn("en-US", SchedulerViewType.Week);
        Assert.Equal("Aug 9 – Aug 15, 2026", week.Find(".hl-scheduler__range").TextContent);
        Assert.Equal("Tue, Aug 11", week.FindAll(".hl-scheduler__day-heading")[2].TextContent);
        Assert.Equal("August 2026", RenderIn("en-US", SchedulerViewType.Month).Find(".hl-scheduler__range").TextContent);
    }

    [Fact]
    public void PseudoLocaleFormatsDatesAsEnglishUs() =>
        Assert.Equal("Tuesday, August 11, 2026", RenderIn("en-XA", SchedulerViewType.Day).Find(".hl-scheduler__range").TextContent);

    [Fact]
    public void RecurringLabelsNameTheSeriesAndTheModifiedException()
    {
        SchedulerEvent[] events =
        [
            new("b", "Drill", Anchor.AddDays(1), Anchor.AddDays(1).AddHours(1), RecurrenceRule: "FREQ=DAILY;COUNT=1"),
            new("c", "Moved", Anchor.AddDays(2), Anchor.AddDays(2).AddHours(1), RecurrenceId: "b", OriginalStart: Anchor.AddDays(2)),
        ];
        var cut = Render<HarborlineLocaleProvider>(p => p
            .Add(x => x.Locale, "en-US")
            .Add(x => x.Catalog, new Dictionary<string, string> { ["scheduler.eventLabelWithNote"] = "{title} ({note})" })
            .AddChildContent<HarborlineScheduler>(s => s.Add(x => x.Data, events).Add(x => x.DefaultView, SchedulerViewType.Week).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor)));
        var labels = cut.FindAll(".hl-scheduler__event-main").Select(e => e.GetAttribute("aria-label")).ToArray();
        Assert.Contains("Drill (Recurring event)", labels);
        Assert.Contains("Moved (Recurring event (modified))", labels);
    }

    private sealed class NarrowOff : IMediaQueryObserver { public ValueTask<IMediaQuerySubscription> ObserveAsync(string query, Func<MediaQueryChange, ValueTask> callback, CancellationToken cancellationToken = default) => new(new Subscription(query)); private sealed class Subscription(string query) : IMediaQuerySubscription { public string Query { get; } = query; public bool Matches => false; public ValueTask DisposeAsync() => ValueTask.CompletedTask; } }
}
