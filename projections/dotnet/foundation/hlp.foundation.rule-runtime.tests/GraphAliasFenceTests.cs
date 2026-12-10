using System.Text.Json.Nodes;
using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Foundation.RuleEngine.Environments;
using Harborline.Foundation.RuleEngine.Graph;
using Harborline.Foundation.RuleEngine.Model;
using Xunit;

namespace Harborline.Foundation.RuleEngine.Tests;

public sealed class GraphAliasFenceTests
{
    [Fact]
    public void Dotted_computed_field_does_not_demand_a_cell()
    {
        var producer = RuleDefinitionFactory.Create("producer", RuleTier.JsonLogic, RuleScope.Field, "candidate.secret", "7", RuleActionKind.Compute);
        var probe = RuleDefinitionFactory.Create("probe", RuleTier.JsonLogic, RuleScope.Row, "items/out", "{\"var\":\"field.candidate.secret\"}", RuleActionKind.Compute);
        var admission = BorrowerEnvironmentAdmission.Admit(TestAdmission.Declaration(variables: ["field"])).For(EvaluationPhase.Run);
        var graph = new FormRuleGraph(RuleCompiler.Compile([producer, probe]), new FixedClock(new DateTimeOffset(2026, 9, 24, 0, 0, 0, TimeSpan.Zero)), admission);
        int demands = 0, reads = 0;
        graph.DemandObserved = (owner, key) => { if (owner == "row:items/r1/out" && key == "field:candidate.secret") demands++; };
        graph.RawReadObserved = (owner, key) => { if (owner == "row:items/r1/out" && key == "field:candidate.secret") reads++; };
        var result = graph.EvaluateInstance(RuleInstance.FromJson(JsonNode.Parse("{\"items\":[{\"_id\":\"r1\"}]}")!.AsObject()));
        Assert.Equal(ValueState.Resolved, result.ByRule["probe#r1"].Value!.State);
        Assert.Null(result.ByRule["probe#r1"].Value!.Value);
        Assert.Equal(0, demands);
        Assert.Equal(0, reads);
    }

    [Fact]
    public void Forms_cell_resolver_rejects_dotted_fields_independently()
    {
        var instance = RuleInstance.FromJson(JsonNode.Parse("{\"candidate.secret\":\"SECRET-CANARY\",\"plain\":\"PUBLIC-CONTROL\"}")!.AsObject());
        var resolver = new CellResolver(new Dictionary<string, ComputedValue>(), instance);
        var dotted = resolver.ResolveVar("field.candidate.secret");
        Assert.Equal(ValueState.Resolved, dotted.State);
        Assert.Null(dotted.Value);
        Assert.Equal("PUBLIC-CONTROL", resolver.ResolveVar("field.plain").Value!.GetValue<string>());
    }

    public static IEnumerable<object[]> Cases()
    {
        var fixture = JsonNode.Parse(File.ReadAllText(Path.Combine(FunctionRegisterTests.RepositoryRoot(), "conformance/hlp.foundation.rule-runtime/graph-alias-fence.json")))!;
        return fixture["cases"]!.AsArray().Select(c => new object[] { c!["id"]!.GetValue<string>(), c.ToJsonString(), fixture["instance"]!.ToJsonString() });
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Forms_graph_keeps_dotted_aliases_unavailable(string id, string json, string instance)
    {
        var test = JsonNode.Parse(json)!;
        var rule = RuleDefinitionFactory.Create("probe", RuleTier.JsonLogic, RuleScope.Row, "items/out", test["expression"]!.ToJsonString(), RuleActionKind.Compute);
        var admission = BorrowerEnvironmentAdmission.Admit(TestAdmission.Declaration(variables: [test["variable"]!.GetValue<string>()])).For(EvaluationPhase.Run);
        var graph = new FormRuleGraph(RuleCompiler.Compile([rule]), new FixedClock(new DateTimeOffset(2026, 9, 24, 0, 0, 0, TimeSpan.Zero)), admission);
        var value = graph.EvaluateInstance(RuleInstance.FromJson(JsonNode.Parse(instance)!.AsObject())).ByRule["probe#r1"].Value!;
        Assert.True(value.State == ValueState.Resolved && JsonNode.DeepEquals(test["expected"], value.Value), $"{id}: {value.State}, {value.Value?.ToJsonString() ?? "null"}");
    }
}
