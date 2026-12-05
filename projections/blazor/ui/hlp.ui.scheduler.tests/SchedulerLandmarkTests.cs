using Bunit;
using Microsoft.Extensions.DependencyInjection;
using Harborline.UIAdapters.Blazor.Browser;
using Harborline.UIAdapters.Blazor.Components.Scheduling;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1320. Oracle: React's markup in projections/react/ui/hlp.ui.scheduler/src/Scheduler.tsx (root role="region"
// named accessibleName, then aria-label, then the scheduler.agenda catalog string; toolbar role="toolbar"; view
// buttons in a role="group" named scheduler.agenda), its narrow query '(max-width: 48rem)', which is the
// authority stylesheet's own @media breakpoint, and the en-US default-catalog literal "Agenda".
public sealed class SchedulerLandmarkTests : BunitContext
{
    private static readonly DateTimeOffset Anchor = new(2026, 8, 11, 9, 0, 0, TimeSpan.Zero);
    private readonly RecordingMedia media = new();

    public SchedulerLandmarkTests() { JSInterop.Mode = JSRuntimeMode.Loose; Services.AddSingleton<IMediaQueryObserver>(media); }

    private IRenderedComponent<HarborlineScheduler> RenderScheduler(Action<ComponentParameterCollectionBuilder<HarborlineScheduler>>? extra = null) =>
        Render<HarborlineScheduler>(p => { p.Add(x => x.Data, []).Add(x => x.DefaultDate, Anchor).Add(x => x.Now, Anchor); extra?.Invoke(p); });

    [Fact]
    public void RootIsARegionNamedAgendaByDefault()
    {
        var root = RenderScheduler().Find(".hl-scheduler");
        Assert.Equal("region", root.GetAttribute("role"));
        Assert.Equal("Agenda", root.GetAttribute("aria-label"));
    }

    [Fact]
    public void AccessibleNameNamesTheRegionAndWinsOverAriaLabel()
    {
        var root = RenderScheduler(p => p.Add(x => x.AccessibleName, "  Crew calendar ").AddUnmatched("aria-label", "Ignored")).Find(".hl-scheduler");
        Assert.Equal("region", root.GetAttribute("role"));
        Assert.Equal("Crew calendar", root.GetAttribute("aria-label"));
        Assert.Null(root.GetAttribute("accessiblename"));
    }

    [Fact]
    public void AriaLabelNamesTheRegionWhenAccessibleNameIsBlank()
    {
        var root = RenderScheduler(p => p.Add(x => x.AccessibleName, " ").AddUnmatched("aria-label", " Dock schedule ").AddUnmatched("role", "presentation")).Find(".hl-scheduler");
        Assert.Equal("region", root.GetAttribute("role"));
        Assert.Equal("Dock schedule", root.GetAttribute("aria-label"));
    }

    [Fact]
    public void ToolbarAndLabelledViewGroupMatchReact()
    {
        var cut = RenderScheduler(p => p.Add(x => x.AccessibleName, "Crew calendar"));
        Assert.Equal("toolbar", cut.Find(".hl-scheduler__toolbar").GetAttribute("role"));
        var views = cut.Find(".hl-scheduler__views");
        Assert.Equal("group", views.GetAttribute("role"));
        Assert.Equal("Agenda", views.GetAttribute("aria-label"));
        Assert.Equal(4, views.QuerySelectorAll("button").Length);
    }

    [Fact]
    public void ObservesTheAuthorityNarrowBreakpoint()
    {
        RenderScheduler();
        Assert.Equal(["(max-width: 48rem)"], media.Queries);
    }

    // React Scheduler.tsx falls back to agenda only when the view set includes it. Oracle: literal view tokens.
    [Fact]
    public void NarrowFallsBackToAgendaOnlyWhenAgendaIsAView()
    {
        Assert.Equal("agenda", RenderScheduler(p => p.Add(x => x.Narrow, true)).Find(".hl-scheduler").GetAttribute("data-hl-view"));
        Assert.Equal("week", RenderScheduler(p => p.Add(x => x.Narrow, true).Add(x => x.DefaultView, SchedulerViewType.Week).Add(x => x.Views, [new SchedulerView(SchedulerViewType.Week)])).Find(".hl-scheduler").GetAttribute("data-hl-view"));
    }

    private sealed class RecordingMedia : IMediaQueryObserver
    {
        public List<string> Queries { get; } = [];
        public ValueTask<IMediaQuerySubscription> ObserveAsync(string query, Func<MediaQueryChange, ValueTask> callback, CancellationToken cancellationToken = default)
        { Queries.Add(query); return new(new Subscription(query)); }
        private sealed class Subscription(string query) : IMediaQuerySubscription { public string Query { get; } = query; public bool Matches => false; public ValueTask DisposeAsync() => ValueTask.CompletedTask; }
    }
}
