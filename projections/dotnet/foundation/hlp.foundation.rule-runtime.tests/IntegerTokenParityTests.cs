using System.Text.Json.Nodes;

using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Foundation.RuleEngine.Context;
using Harborline.Foundation.RuleEngine.Graph;
using Harborline.Foundation.RuleEngine.Model;

using Xunit;

namespace Harborline.Foundation.RuleEngine.Tests;

/// <summary>
/// T-588/integer-token-representation-parity. Oracle: the slice Log's representation decision
/// (2026-12-01): a JSON integer token's value is its exact decimal value wherever a <c>money.*</c>
/// operator reads it, and generic numeric operators keep IEEE 754 double semantics, so money reads
/// a generic result's exact double. Every expected value below is a decimal literal worked by hand
/// from that rule (T-724 rulings 35 and 121); the same table is pinned in the TS tier's
/// <c>integer-token-parity.test.ts</c>. Grounds: DES-0018 rules-ck-8 and README Decision DI.
/// </summary>
public sealed class IntegerTokenParityTests
{
    private static readonly FixedClock Clock = new(DateTimeOffset.UnixEpoch);

    // (integer token, token + 1 read exactly, nearest double of the token + 1).
    public static TheoryData<string, string, string> Tokens => new()
    {
        // 2^53 + 1 is not a double; the Log's own oracle pair.
        { "9007199254740993", "9007199254740994", "9007199254740993" },
        // 2^53 is an exact double, so both routes agree.
        { "9007199254740992", "9007199254740993", "9007199254740993" },
        // 2^53 + 3 sits halfway between 2^53 + 2 and 2^53 + 4; ties go to the even significand, 2^53 + 4.
        { "9007199254740995", "9007199254740996", "9007199254740997" },
        // -(2^53 + 1): its nearest double is -2^53.
        { "-9007199254740993", "-9007199254740992", "-9007199254740991" },
        // 2^63 - 1 fits a long but not a double; its nearest double is 2^63.
        { "9223372036854775807", "9223372036854775808", "9223372036854775809" },
        // 2^63 is an exact double.
        { "9223372036854775808", "9223372036854775809", "9223372036854775809" },
        // 2^63 + 1 is above long; the Log's above-2^63 oracle. Doubles there are 2048 apart.
        { "9223372036854775809", "9223372036854775810", "9223372036854775809" },
        // -(2^63 + 1) is below long; its nearest double is -2^63.
        { "-9223372036854775809", "-9223372036854775808", "-9223372036854775807" },
        // 2^64 + 1; its nearest double is 2^64.
        { "18446744073709551617", "18446744073709551618", "18446744073709551617" },
    };

    private const string Direct = """{"money.add":[{"var":"n"},"1"]}""";
    private const string ThroughPlusZero = """{"money.add":[{"+":[{"var":"n"},0]},"1"]}""";

    private static RuleDefinition Compute(string expression, string target = "out")
        => RuleDefinitionFactory.Create("int." + target, RuleTier.JsonLogic, RuleScope.Field, target, expression, RuleActionKind.Compute);

    private static ComputedValue FromContext(string contextJson, string expression)
        => new GuardEvaluator(Clock).EvaluateValue(Compute(expression), RuleContextSnapshot.FromJsonText("{\"root\":" + contextJson + "}"), RuleEvalScope.Root, TestAdmission.Any);

    private static FormRuleGraph Graph(params RuleDefinition[] rules)
        => new(RuleCompiler.Compile(rules), Clock, TestAdmission.Any);

    private static string Resolved(ComputedValue value)
    {
        Assert.Equal(ValueState.Resolved, value.State);
        return value.Value!.GetValue<string>();
    }

    [Fact]
    public void Report_label_formats_nested_numeric_values_without_changing_stored_money_operands()
    {
        const string input = """{"summary":{"amounts":[9007199254740997],"amount":9007199254740997,"label":"Total"},"amount":9007199254740997}""";
        Assert.Equal("""{"amounts":[9007199254740996],"amount":9007199254740996,"label":"Total"}""",
            Resolved(FromContext(input, """{"cat":[{"var":"summary"}]}""")));
        Assert.Equal("9007199254740998",
            Resolved(FromContext(input, """{"money.add":[{"var":"amount"},"1"]}""")));
    }

    [Theory]
    [MemberData(nameof(Tokens))]
    public void Context_input_reads_the_token_exactly_and_a_generic_result_as_its_double(string token, string exact, string nearest)
    {
        Assert.Equal(exact, Resolved(FromContext("{\"n\":" + token + "}", Direct)));
        Assert.Equal(nearest, Resolved(FromContext("{\"n\":" + token + "}", ThroughPlusZero)));
    }

    [Theory]
    [MemberData(nameof(Tokens))]
    public void Form_field_values_read_the_token_exactly_on_initial_evaluation(string token, string exact, string nearest)
    {
        var result = Graph(Compute(Direct, "direct"), Compute(ThroughPlusZero, "plus")).EvaluateInstance(RuleInstance.FromJsonText("{\"n\":" + token + "}"));
        Assert.Equal(exact, Resolved(result.Values["field:direct"]));
        Assert.Equal(nearest, Resolved(result.Values["field:plus"]));
    }

    [Theory]
    [MemberData(nameof(Tokens))]
    public void Form_field_values_read_the_token_exactly_on_reactive_update(string token, string exact, string nearest)
    {
        var graph = Graph(Compute(Direct, "direct"), Compute(ThroughPlusZero, "plus"));
        graph.EvaluateInstance(RuleInstance.FromJsonText("{\"n\":0}"));
        var result = graph.Reevaluate("n", RuleInputValue.FromJsonText(token));
        Assert.Equal(exact, Resolved(result.Values["field:direct"]));
        Assert.Equal(nearest, Resolved(result.Values["field:plus"]));
    }

    [Theory]
    [MemberData(nameof(Tokens))]
    public void Integer_literals_in_expression_text_read_the_token_exactly(string token, string exact, string nearest)
    {
        Assert.Equal(exact, Resolved(FromContext("{}", "{\"money.add\":[" + token + ",\"1\"]}")));
        Assert.Equal(nearest, Resolved(FromContext("{}", "{\"money.add\":[{\"+\":[" + token + ",0]},\"1\"]}")));
        // A literal passed through a non-numeric operator keeps its exact value for money.
        Assert.Equal(exact, Resolved(FromContext("{}", "{\"money.add\":[{\"if\":[true," + token + ",0]},\"1\"]}")));
    }

    [Theory]
    [MemberData(nameof(Tokens))]
    public void A_table_row_field_reads_the_token_exactly_from_the_instance_and_from_an_added_row(string token, string exact, string nearest)
    {
        _ = nearest;
        var graph = Graph(RuleDefinitionFactory.Create("int.row", RuleTier.JsonLogic, RuleScope.Row, "items/out", """{"money.add":[{"var":"row.n"},"1"]}""", RuleActionKind.Compute));
        var first = graph.EvaluateInstance(RuleInstance.FromJsonText("{\"items\":[{\"_id\":\"a\",\"n\":" + token + "}]}"));
        Assert.Equal(exact, Resolved(first.Values["row:items/a/out"]));
        var added = graph.AddRow("items", RuleInstance.FromJsonText("{\"items\":[{\"_id\":\"b\",\"n\":" + token + "}]}").Tables["items"][0]);
        Assert.Equal(exact, Resolved(added.Values["row:items/b/out"]));
    }

    // RFC 8259 section 6: number = [ minus ] int [ frac ] [ exp ]. Only the int-only form is an
    // integer token; a token with a fraction or exponent is read as its double, as before.
    [Theory]
    [InlineData("9007199254740993.0")]
    [InlineData("9.007199254740993e15")]
    [InlineData("9007199254740993e0")]
    public void A_number_token_with_a_fraction_or_exponent_is_read_as_its_double(string token)
        => Assert.Equal("9007199254740993", Resolved(FromContext("{\"n\":" + token + "}", Direct)));

    // Generic operators still see the nearest double: 2^53 + 1 compares equal to 2^53, and
    // a generic result serializes as that double.
    [Fact]
    public void Generic_operators_see_the_nearest_double()
    {
        var equal = FromContext("{\"n\":9007199254740993}", """{"===":[{"var":"n"},9007199254740992]}""");
        Assert.Equal(ValueState.Resolved, equal.State);
        Assert.True(equal.Value!.GetValue<bool>());
        var sum = FromContext("{\"n\":9007199254740993}", """{"+":[{"var":"n"},0]}""");
        Assert.Equal("9007199254740992", sum.Value!.ToJsonString());
        Assert.Equal("9007199254740992", Resolved(FromContext("{\"n\":9007199254740993}", """{"cat":[{"var":"n"}]}""")));
        Assert.True(FromContext("{\"n\":9007199254740993}", """{"===":[9007199254740992,{"var":"n"}]}""").Value!.GetValue<bool>());
        Assert.True(FromContext("{\"n\":9007199254740993}", """{"==":[{"var":"n"},"9007199254740992"]}""").Value!.GetValue<bool>());
        Assert.True(FromContext("{\"n\":9007199254740993}", """{"==":["9007199254740992",{"var":"n"}]}""").Value!.GetValue<bool>());
    }

    // The exact token is a scalar: a path into it reads null.
    [Fact]
    public void An_integer_token_is_a_scalar()
    {
        var into = FromContext("{\"n\":9007199254740993}", """{"var":"n.rawJSON"}""");
        Assert.Equal(ValueState.Resolved, into.State);
        Assert.Null(into.Value);
    }

    // A money-scale table column (all decimal strings) is unaffected; a numeric column with an
    // integer token sums as doubles, as every generic fold does.
    [Fact]
    public void A_numeric_table_column_sums_the_nearest_doubles()
    {
        var graph = Graph(RuleDefinitionFactory.Create("int.total", RuleTier.JsonLogic, RuleScope.Field, "total", """{"var":"table.sum(items.n)"}""", RuleActionKind.Compute));
        var result = graph.EvaluateInstance(RuleInstance.FromJsonText("""{"items":[{"_id":"a","n":9007199254740993},{"_id":"b","n":0}]}"""));
        Assert.Equal(ValueState.Resolved, result.Values["field:total"].State);
        Assert.Equal("9007199254740992", result.Values["field:total"].Value!.ToJsonString());
    }
}
