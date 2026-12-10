using System.Text.Json.Nodes;
using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Foundation.RuleEngine.Environments;
using Harborline.Foundation.RuleEngine.Graph;
using Harborline.Foundation.RuleEngine.Model;
using Xunit;

namespace Harborline.Foundation.RuleEngine.Tests;

public sealed class GraphAliasFenceTests
{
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
