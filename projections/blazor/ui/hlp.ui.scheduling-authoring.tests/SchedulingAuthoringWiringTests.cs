using System.Text.Json.Nodes;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.SchedulingAuthoring;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1321 mutation follow-up: wiring on lines this slice rewrote to resolve text through the catalog. Every expected
// value is a literal written here: the en-US default strings, the class React's editor also carries, and the Schedule
// body members the editor writes.
public sealed class SchedulingAuthoringWiringTests : BunitContext
{
    private JsonObject _body = new();

    private IRenderedComponent<HarborlineSchedulingAuthoringEditor> Editor(string body, ScheduleCatalogue? catalogue = null)
    {
        _body = JsonNode.Parse(body)!.AsObject();
        return Render<HarborlineSchedulingAuthoringEditor>(p => p.Add(x => x.Value, _body).Add(x => x.Catalogue, catalogue ?? new ScheduleCatalogue()).Add(x => x.ValueChanged, next => _body = next));
    }

    private static string[] Options(IRenderedComponent<HarborlineSchedulingAuthoringEditor> cut, string label) =>
        cut.FindAll($"select[aria-label='{label}'] option").Select(option => option.TextContent).ToArray();

    [Fact]
    public void TheFormCarriesItsClassAndAccessibleName()
    {
        var form = Editor("{}").Find("form");
        Assert.Equal("hl-scheduling-authoring", form.GetAttribute("class"));
        Assert.Equal("Schedule editor", form.GetAttribute("aria-label"));
    }

    [Fact]
    public void ACataloguedStartsTargetShowsAndWritesItsSelection()
    {
        var cut = Editor("""{"starts":{"target_id":"f"}}""", new ScheduleCatalogue { Starts = [new("f", "F"), new("g", "G")] });
        Assert.Equal("f", cut.Find("select[aria-label='Starts target']").GetAttribute("value"));
        cut.Find("select[aria-label='Starts target']").Change("g");
        Assert.Equal("""{"starts":{"target_id":"g"}}""", _body.ToJsonString());
    }

    [Theory]
    [InlineData(null, new[] { "Due date" })]
    [InlineData("fixed_calendar", new[] { "Recurrence rule" })]
    [InlineData("completion_offset", new[] { "Completion offset" })]
    [InlineData("threshold", new[] { "Reading", "Crossing", "Threshold" })]
    [InlineData("event_anchored_chain", new[] { "Chain anchor" })]
    public void OnlyTheControlsOfTheChosenBasisShow(string? kind, string[] shown)
    {
        var cut = Editor(kind is null ? "{}" : "{\"basis\":{\"kind\":\"" + kind + "\"}}");
        string[] labels = ["Due date", "Recurrence rule", "Completion offset", "Reading", "Crossing", "Threshold", "Chain anchor"];
        Assert.Equal(shown, labels.Where(label => cut.FindAll($"[aria-label='{label}']").Count > 0).ToArray());
    }

    [Fact]
    public void ChoosingACrossingWritesIt()
    {
        var cut = Editor("""{"basis":{"kind":"threshold"}}""");
        cut.Find("select[aria-label='Crossing']").Change("above");
        Assert.Equal("""{"basis":{"kind":"threshold","crossing":"above"}}""", _body.ToJsonString());
    }

    [Fact]
    public void NodeFollowsAndWindowEditsWriteTheirMembers()
    {
        const string chain = """{"basis":{"kind":"event_anchored_chain","nodes":[{"node_id":"a"},{"node_id":"b"}]}}""";
        var cut = Editor(chain);
        cut.Find("[aria-label='Node 2 follows']").Change("a");
        Assert.Equal("""{"basis":{"kind":"event_anchored_chain","nodes":[{"node_id":"a"},{"node_id":"b","after_node_id":"a"}]}}""", _body.ToJsonString());
        cut = Editor(chain);
        cut.Find("[aria-label='Node 2 follows']").Change("");
        Assert.Equal("""{"basis":{"kind":"event_anchored_chain","nodes":[{"node_id":"a"},{"node_id":"b","after_node_id":null}]}}""", _body.ToJsonString());
        cut = Editor(chain);
        cut.Find("[aria-label='Node 1 earliest']").Change("2026-01-01");
        Assert.Equal("""{"basis":{"kind":"event_anchored_chain","nodes":[{"node_id":"a","window":{"earliest":"2026-01-01"}},{"node_id":"b"}]}}""", _body.ToJsonString());
    }

    [Fact]
    public void TheChosenBackendOffersItsGuarantees()
    {
        var cut = Editor("""{"solver":{"backend_id":"b"}}""", new ScheduleCatalogue { Backends = [new ScheduleBackend("b", "B", ["g1"])] });
        Assert.Equal(["Choose…", "g1"], Options(cut, "Guarantee"));
    }

    // Oracle: HTML requires each id to be unique in the document, so a module id that equals a control key must not
    // collide with that control.
    [Fact]
    public void AModuleNamedLikeAControlKeepsItsOwnId()
    {
        var cut = Editor("{}", new ScheduleCatalogue { Modules = [new("scheduleName", "S", "resource")] });
        var ids = cut.FindAll("[id]").Select(element => element.Id).ToArray();
        Assert.Equal(ids.Length, ids.Distinct(StringComparer.Ordinal).Count());
    }
}
