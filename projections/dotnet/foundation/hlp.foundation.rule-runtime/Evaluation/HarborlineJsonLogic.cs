using System.Buffers;
using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

using Harborline.Foundation.RuleEngine.Functions;
using Harborline.Foundation.RuleEngine.Model;

namespace Harborline.Foundation.RuleEngine.Evaluation;

/// <summary>
/// The closed, versioned <c>harborline-jsonlogic/v1</c> operator interpreter
/// (SPINE-1 design §1.4). A self-contained bounded evaluator (NOT a third-party
/// JsonLogic library) so the operator semantics, the step budget, and the AST
/// node accounting are under SPINE-1's own control and are <b>byte-identical</b>
/// to the TS tier's port (Decision DI — built our own; rationale in README).
/// </summary>
/// <remarks>
/// <para><b>v1 operator set (the normative table — README §operators):</b>
/// data <c>var</c>/<c>missing</c>/<c>missing_some</c>; logic
/// <c>==</c>/<c>!=</c>/<c>===</c>/<c>!==</c>/<c>!</c>/<c>!!</c>/<c>and</c>/<c>or</c>/<c>if</c>;
/// compare <c>&gt;</c>/<c>&gt;=</c>/<c>&lt;</c>/<c>&lt;=</c>; arithmetic
/// <c>+</c>/<c>-</c>/<c>*</c>/<c>/</c>/<c>%</c>/<c>min</c>/<c>max</c>; membership
/// <c>in</c>/<c>cat</c>/<c>startsWith</c>/<c>endsWith</c>; collection predicates
/// <c>some</c>/<c>all</c>/<c>none</c>; earlier source <c>agg</c>/<c>money.add</c>/<c>money.sub</c>/<c>money.mul</c>/
/// <c>date.add</c>/<c>date.diff</c>/<c>date.today</c>/<c>coding.is</c>.</para>
/// <para><b>Deliberately excluded (v1):</b> any regex/pattern operator (ReDoS
/// structurally absent — Decision DG); <c>map</c>/<c>filter</c>/<c>reduce</c>/<c>merge</c>
/// (deferred — child-table folds use <c>agg</c>).</para>
/// </remarks>
internal static class HarborlineJsonLogic
{
    /// <summary>
    /// Evaluates a lowered AST node to a value. Throws <see cref="RuleEvalException"/>
    /// (becomes an <c>Error</c> outcome), <see cref="RulePendingException"/> (Pending),
    /// <see cref="RuleBudgetException"/> (authoritative fail-closed op-budget), or
    /// <see cref="RuleEngineTimeoutException"/> (non-authoritative liveness fault — propagates,
    /// never an outcome; D1 ratification 2026-07-01).
    /// </summary>
    public static JsonNode? Evaluate(JsonNode? node, EvalContext ctx)
    {
        ctx.Charge();

        // Literals (anything that is not a single-key operator object) evaluate to themselves.
        if (node is not JsonObject obj || obj.Count != 1)
        {
            return node?.DeepClone();
        }

        var (op, argNode) = (obj.First().Key, obj.First().Value);
        var args = AsArgList(argNode);

        // The R1 register is the only dispatch table (rules-eng-27); an unregistered key refuses.
        return BuiltInFunctionRegister.TryResolve(op, out var function)
            ? function.Invoke(args, ctx)
            : throw new RuleEvalException(RuleError.Of(RuleEngineCodes.UnknownOperator, "op", op));
    }

    // ── operand plumbing ────────────────────────────────────────────────────

    internal static List<JsonNode?> AsArgList(JsonNode? argNode)
    {
        if (argNode is JsonArray arr) return arr.Select(x => x).ToList();
        return new List<JsonNode?> { argNode };
    }

    internal static JsonNode? Eval(List<JsonNode?> args, int i, EvalContext ctx)
        => i < args.Count ? Evaluate(args[i], ctx) : null;

    internal static JsonNode Bool(bool b) => JsonValue.Create(b);

    // ── var / missing ───────────────────────────────────────────────────────

    internal static JsonNode? EvalVar(List<JsonNode?> args, EvalContext ctx)
    {
        string path = AsString(args.Count > 0 ? Evaluate(args[0], ctx) : null) ?? "";
        if (path.Length == 0 && ctx.Resolver is not ElementResolver) return null;
        var rv = ctx.Resolver.ResolveVar(path);
        return Unwrap(rv, args.Count > 1 ? Evaluate(args[1], ctx) : null);
    }

    internal static JsonNode? Unwrap(RefValue rv, JsonNode? fallback)
    {
        switch (rv.State)
        {
            case ValueState.Pending: throw new RulePendingException();
            case ValueState.Error: throw new RuleEvalException(rv.Error ?? RuleError.Of(RuleEngineCodes.UpstreamError));
            default:
                return rv.Value is null && fallback is not null ? fallback.DeepClone() : rv.Value?.DeepClone();
        }
    }

    internal static JsonNode EvalMissing(List<JsonNode?> args, EvalContext ctx)
    {
        var keys = args.Count == 1 && Evaluate(args[0], ctx) is JsonArray a
            ? a.Select(x => AsString(x) ?? "").ToList()
            : args.Select(x => AsString(Evaluate(x, ctx)) ?? "").ToList();
        var missing = new JsonArray();
        foreach (var k in keys)
        {
            if (k.Length == 0) continue;
            var rv = ctx.Resolver.ResolveVar(k);
            if (rv.State == ValueState.Pending) throw new RulePendingException();
            if (rv.State == ValueState.Error) throw new RuleEvalException(rv.Error ?? RuleError.Of(RuleEngineCodes.UpstreamError));
            if (rv.Value is null) missing.Add((JsonNode?)JsonValue.Create(k));
        }
        return missing;
    }

    internal static JsonNode EvalMissingSome(List<JsonNode?> args, EvalContext ctx)
    {
        int min = (int)ToNumber(Eval(args, 0, ctx));
        var keysNode = Eval(args, 1, ctx);
        var keys = keysNode is JsonArray a ? a.Select(x => AsString(x) ?? "").ToList() : new List<string>();
        var missing = new JsonArray();
        int present = 0;
        foreach (var k in keys)
        {
            var rv = ctx.Resolver.ResolveVar(k);
            if (rv.State == ValueState.Pending) throw new RulePendingException();
            if (rv.State == ValueState.Error) throw new RuleEvalException(rv.Error ?? RuleError.Of(RuleEngineCodes.UpstreamError));
            if (rv.Value is null) missing.Add((JsonNode?)JsonValue.Create(k));
            else present++;
        }
        return present >= min ? new JsonArray() : missing;
    }

    // ── logic ───────────────────────────────────────────────────────────────

    internal static JsonNode? EvalAnd(List<JsonNode?> args, EvalContext ctx)
    {
        JsonNode? last = JsonValue.Create(true);
        foreach (var a in args)
        {
            last = Evaluate(a, ctx);
            if (!IsTruthy(last)) return last;
        }
        return last;
    }

    internal static JsonNode? EvalOr(List<JsonNode?> args, EvalContext ctx)
    {
        JsonNode? last = JsonValue.Create(false);
        foreach (var a in args)
        {
            last = Evaluate(a, ctx);
            if (IsTruthy(last)) return last;
        }
        return last;
    }

    internal static JsonNode? EvalIf(List<JsonNode?> args, EvalContext ctx)
    {
        int i = 0;
        for (; i + 1 < args.Count; i += 2)
        {
            if (IsTruthy(Evaluate(args[i], ctx))) return Evaluate(args[i + 1], ctx);
        }
        return i < args.Count ? Evaluate(args[i], ctx) : null;
    }

    // ── compare / arithmetic ────────────────────────────────────────────────

    internal static int Compare(List<JsonNode?> args, EvalContext ctx)
    {
        double a = ToNumber(Eval(args, 0, ctx));
        double b = ToNumber(Eval(args, 1, ctx));
        // Relational order (matches the TS tier's `<`/`>`), NOT double.CompareTo's total
        // order — so a literal -0.0 compares EQUAL to +0.0 on both tiers (finding F6).
        return a < b ? -1 : a > b ? 1 : 0;
    }

    internal static JsonNode Arith(List<JsonNode?> args, EvalContext ctx, char op)
    {
        var values = args.Select(a => Evaluate(a, ctx)).ToList();

        // Unary minus: {"-":[x]} => -x ; unary plus passes through numeric.
        if (op == '-' && values.Count == 1) return NumNode(-ToNumber(values[0]));
        if (op == '+' && values.Count == 1) return NumNode(ToNumber(values[0]));

        if (values.Count == 0) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", op.ToString()));

        double acc = ToNumber(values[0]);
        for (int i = 1; i < values.Count; i++)
        {
            double v = ToNumber(values[i]);
            switch (op)
            {
                case '+': acc += v; break;
                case '-': acc -= v; break;
                case '*': acc *= v; break;
                case '/':
                    if (v == 0) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.DivByZero));
                    acc /= v;
                    break;
                case '%':
                    if (v == 0) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.DivByZero));
                    acc %= v;
                    break;
            }
        }
        return NumNode(acc);
    }

    internal static JsonNode MinMax(List<JsonNode?> args, EvalContext ctx, bool min)
    {
        if (args.Count == 0) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", min ? "min" : "max"));
        double best = ToNumber(Eval(args, 0, ctx));
        for (int i = 1; i < args.Count; i++)
        {
            double v = ToNumber(Eval(args, i, ctx));
            best = min ? Math.Min(best, v) : Math.Max(best, v);
        }
        return NumNode(best);
    }

    // ── membership / string ─────────────────────────────────────────────────

    internal static JsonNode EvalIn(List<JsonNode?> args, EvalContext ctx)
    {
        var needle = Eval(args, 0, ctx);
        var hay = Eval(args, 1, ctx);
        if (hay is JsonArray arr) return Bool(arr.Any(x => LooseEquals(x, needle)));
        // Substring membership only for a REAL string haystack (matches the TS tier's
        // `typeof hay === 'string'`); a non-string scalar haystack is never a member (finding F5).
        if (hay is JsonValue hv && hv.TryGetValue<string>(out var hs))
        {
            var n = AsString(needle);
            return Bool(n is not null && hs.Contains(n, StringComparison.Ordinal));
        }
        return Bool(false);
    }

    internal static JsonNode EvalStringTest(List<JsonNode?> args, EvalContext ctx, bool prefix)
    {
        var text = Eval(args, 0, ctx);
        var part = Eval(args, 1, ctx);
        if (text?.GetValueKind() != JsonValueKind.String || part?.GetValueKind() != JsonValueKind.String)
            throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", prefix ? "startsWith" : "endsWith"));
        var value = text!.GetValue<string>();
        var pattern = part!.GetValue<string>();
        ctx.Budget.ChargeSize((long)value.Length + pattern.Length + 1);
        return Bool(prefix ? value.StartsWith(pattern, StringComparison.Ordinal) : value.EndsWith(pattern, StringComparison.Ordinal));
    }

    internal static JsonNode EvalQuantifier(List<JsonNode?> args, EvalContext ctx, string op)
    {
        var values = Eval(args, 0, ctx) as JsonArray;
        if (values is null)
            throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", op));
        foreach (var element in values)
        {
            ctx.Charge();
            var local = new EvalContext(new ElementResolver(element, ctx.Budget), ctx.Now, ctx.Budget, ctx.Coding);
            bool matched = IsTruthy(Evaluate(args[1], local));
            if (op == "all")
            {
                if (!matched) return Bool(false);
            }
            else if (matched) return Bool(op == "some");
        }
        return Bool(op != "some");
    }

    internal static JsonNode EvalCat(List<JsonNode?> args, EvalContext ctx)
    {
        var sb = new StringBuilder();
        foreach (var a in args)
        {
            var piece = AsString(Evaluate(a, ctx)) ?? "";
            ctx.Budget.ChargeSize(piece.Length); // charge concat work proportional to size (finding F4)
            sb.Append(piece);
        }
        return JsonValue.Create(sb.ToString());
    }

    // ── earlier source extensions ─────────────────────────────────────────────────

    internal static JsonNode? EvalAgg(List<JsonNode?> args, EvalContext ctx)
    {
        string fn = AsString(Eval(args, 0, ctx)) ?? throw BadAgg();
        string section = AsString(Eval(args, 1, ctx)) ?? throw BadAgg();
        string col = AsString(Eval(args, 2, ctx)) ?? throw BadAgg();
        return Unwrap(ctx.Resolver.ResolveAgg(fn, section, col), null);
    }

    internal static RuleEvalException BadAgg() => new(RuleError.Of(RuleEngineCodes.BadReference, "op", "agg"));

    internal static JsonNode Money(List<JsonNode?> args, EvalContext ctx, char op)
    {
        try
        {
            var values = args.Select(a => Evaluate(a, ctx)).ToList();
            if (values.Count == 0) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", "money"));
            var acc = ToMoney(values[0]);
            ctx.Budget.ChargeSize(acc.Size); // charge money work proportional to operand size (finding F4)
            for (int i = 1; i < values.Count; i++)
            {
                var m = ToMoney(values[i]);
                ctx.Budget.ChargeSize(m.Size);
                acc = op switch { '+' => acc + m, '-' => acc - m, '*' => acc * m, _ => acc };
                ctx.Budget.ChargeSize(acc.Size);
            }
            return JsonValue.Create(acc.ToCanonicalString());
        }
        catch (FormatException)
        {
            throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", "money"));
        }
    }

    internal static MoneyDecimal ToMoney(JsonNode? n)
    {
        if (n is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return MoneyDecimal.Parse(s);
            if (v.TryGetValue<long>(out var l)) return MoneyDecimal.FromInteger(l);
            if (v.TryGetValue<int>(out var iv)) return MoneyDecimal.FromInteger(iv);
            // T-588: an integer token beyond long keeps its exact digits for money; a generic
            // result is a double and has no token, so it falls through to its exact double below.
            if (v.TryGetValue<JsonElement>(out var token) && IsIntegerToken(token.GetRawText())) return MoneyDecimal.Parse(token.GetRawText());
            // Reject non-integer JSON numbers: float parsing cannot recover exact decimal cross-tier.
            if (v.TryGetValue<double>(out var d) && double.IsFinite(d) && d == Math.Floor(d))
            {
                // The upper bound is exclusive: (double)long.MaxValue rounds up to 2^63.
                if (d >= long.MinValue && d < 9223372036854775808d) return MoneyDecimal.FromInteger((long)d);
                return MoneyDecimal.Parse(new BigInteger(d).ToString(CultureInfo.InvariantCulture));
            }
        }
        throw new FormatException("money operand must be a decimal string or an integer");
    }

    // RFC 8259 section 6: an integer token is [ minus ] int, with no fraction or exponent.
    internal static bool IsIntegerToken(string raw)
        => !raw.AsSpan(raw.StartsWith('-') ? 1 : 0).ContainsAnyExceptInRange('0', '9');

    internal static JsonNode DateAdd(List<JsonNode?> args, EvalContext ctx)
    {
        try
        {
            string date = AsString(Eval(args, 0, ctx)) ?? throw new FormatException("date");
            long n = (long)ToNumber(Eval(args, 1, ctx));
            string unit = AsString(Eval(args, 2, ctx)) ?? "day";
            return JsonValue.Create(DateMath.Add(date, n, unit));
        }
        catch (FormatException)
        {
            throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", "date.add"));
        }
    }

    internal static JsonNode DateDiff(List<JsonNode?> args, EvalContext ctx)
    {
        try
        {
            string a = AsString(Eval(args, 0, ctx)) ?? throw new FormatException("date");
            string b = AsString(Eval(args, 1, ctx)) ?? throw new FormatException("date");
            return JsonValue.Create(DateMath.DiffDays(a, b));
        }
        catch (FormatException)
        {
            throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "op", "date.diff"));
        }
    }

    /// <summary>
    /// <c>coding.is(value, system, code)</c> — taxonomy membership over a coding value
    /// shaped <c>{"system":...,"code":...}</c> (or an array of such). Decoupled from a
    /// concrete domain type (ADR 0056 <c>TaxonomyClassification</c>) to keep the engine
    /// foundation-light; the form/workflow layer maps its concept to this shape.
    /// </summary>
    internal static JsonNode EvalCodingIs(List<JsonNode?> args, EvalContext ctx)
    {
        var value = Eval(args, 0, ctx);
        string system = AsString(Eval(args, 1, ctx)) ?? "";
        string code = AsString(Eval(args, 2, ctx)) ?? "";
        if (ctx.Coding is { } coding)
        {
            ctx.Budget.ChargeSize((long)system.Length + code.Length + 1);
            coding.RequireBinding(system, ctx.Budget);
            bool captured = false;
            void Check(JsonNode? candidate)
            {
                ctx.Charge();
                if (candidate is not JsonObject obj
                    || CodingMember(obj["system"]) is not { Length: > 0 } candidateSystem
                    || CodingMember(obj["code"]) is not { Length: > 0 } descendant) return;
                ctx.Budget.ChargeSize((long)descendant.Length + 1);
                if (Context.CodingSubsumptionSnapshot.Equal(candidateSystem, system, ctx.Budget))
                    captured |= coding.Lookup(system, code, descendant, ctx.Budget);
            }
            if (value is JsonArray candidates) { foreach (var candidate in candidates) Check(candidate); }
            else Check(value);
            return Bool(captured);
        }
        bool Match(JsonNode? c) =>
            c is JsonObject o
            && AsString(o.TryGetPropertyValue("system", out var s) ? s : null) == system
            && AsString(o.TryGetPropertyValue("code", out var cd) ? cd : null) == code;

        if (value is JsonArray arr) return Bool(arr.Any(Match));
        return Bool(Match(value));
    }

    // An escaped lone surrogate throws when read as a string. No admitted capture can hold one, so a stand-in of
    // the same UTF-16 length equals no bound system, has no answer and charges what the TypeScript tier charges.
    private static string? CodingMember(JsonNode? node)
    {
        if (node is not JsonValue value) return null;
        try { return value.TryGetValue<string>(out var text) ? text : null; }
        catch (InvalidOperationException)
        {
            var escaped = value.GetValue<JsonElement>().GetRawText();
            int units = 0;
            for (int i = 1; i < escaped.Length - 1; i++, units++)
                if (escaped[i] == '\\') i += escaped[i + 1] == 'u' ? 5 : 1;
            return new string('\uD800', units);
        }
    }

    // ── coercion helpers ────────────────────────────────────────────────────

    internal static bool IsTruthy(JsonNode? n)
    {
        switch (n)
        {
            case null: return false;
            case JsonArray a: return a.Count > 0;
            case JsonObject o: return o.Count > 0;
            case JsonValue v:
                if (v.TryGetValue<bool>(out var b)) return b;
                if (v.TryGetValue<string>(out var s)) return s.Length > 0;
                if (TryDouble(v, out var d)) return d != 0;
                return true;
            default: return true;
        }
    }

    internal static double ToNumber(JsonNode? n)
    {
        switch (n)
        {
            case null: throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "reason", "null-as-number"));
            case JsonValue v:
                if (TryDouble(v, out var d)) return d;
                if (v.TryGetValue<bool>(out var b)) return b ? 1 : 0;
                if (v.TryGetValue<string>(out var s) && JsNumber.TryParse(s, out var sd)) return sd;
                throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "reason", "not-a-number"));
            default:
                throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "reason", "not-a-number"));
        }
    }

    internal static bool TryDouble(JsonValue v, out double d)
    {
        if (v.TryGetValue<double>(out d)) return true;
        if (v.TryGetValue<long>(out var l)) { d = l; return true; }
        if (v.TryGetValue<int>(out var i)) { d = i; return true; }
        if (v.TryGetValue<decimal>(out var m)) { d = (double)m; return true; }
        d = 0;
        return false;
    }

    internal static JsonNode NumNode(double d)
    {
        if (!double.IsFinite(d)) throw new RuleEvalException(RuleError.Of(RuleEngineCodes.TypeError, "reason", "non-finite"));
        if (d == Math.Floor(d) && d >= long.MinValue && d < 9223372036854775808d) return JsonValue.Create((long)d);
        return JsonValue.Create(d);
    }

    // Leave the source tree intact for money reads. Only generic container coercion
    // sees the nearest double, including at numeric leaves nested in arrays or objects.
    private static string GenericJsonText(JsonNode node)
    {
        if (node is JsonValue) return node.ToJsonString();

        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer))
        {
            WriteGenericJson(writer, node);
        }
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    private static void WriteGenericJson(Utf8JsonWriter writer, JsonNode? node)
    {
        switch (node)
        {
            case JsonArray array:
                writer.WriteStartArray();
                foreach (var child in array) WriteGenericJson(writer, child);
                writer.WriteEndArray();
                break;
            case JsonObject obj:
                writer.WriteStartObject();
                foreach (var (key, child) in obj)
                {
                    writer.WritePropertyName(key);
                    WriteGenericJson(writer, child);
                }
                writer.WriteEndObject();
                break;
            case JsonValue value when value.TryGetValue<JsonElement>(out var token)
                && token.ValueKind == JsonValueKind.Number
                && token.TryGetDouble(out var number)
                && Math.Abs(number) > 9007199254740991d
                && IsIntegerToken(token.GetRawText()):
                if (double.IsFinite(number)) writer.WriteRawValue(CanonicalNumber.ToJsonString(number));
                else writer.WriteNullValue();
                break;
            case null:
                writer.WriteNullValue();
                break;
            default:
                node.WriteTo(writer);
                break;
        }
    }

    internal static string? AsString(JsonNode? n)
    {
        if (n is JsonValue v)
        {
            if (v.TryGetValue<string>(out var s)) return s;
            if (v.TryGetValue<bool>(out var b)) return b ? "true" : "false";
            if (v.TryGetValue<long>(out var l)) return CanonicalNumber.ToJsonString(l);
            if (v.TryGetValue<int>(out var iv)) return CanonicalNumber.ToJsonString((long)iv);
            if (v.TryGetValue<double>(out var d)) return CanonicalNumber.ToJsonString(d);
        }
        return n is null ? null : GenericJsonText(n);
    }

    internal static bool StrictEquals(JsonNode? a, JsonNode? b)
    {
        if (a is null || b is null) return a is null && b is null;
        if (a is JsonValue va && b is JsonValue vb)
        {
            bool an = TryDouble(va, out var ad), bn = TryDouble(vb, out var bd);
            if (an && bn) return ad == bd;
            if (an != bn) return false;
            if (va.TryGetValue<bool>(out var ab) && vb.TryGetValue<bool>(out var bb)) return ab == bb;
            if (va.TryGetValue<bool>(out _) != vb.TryGetValue<bool>(out _)) return false;
            return AsString(va) == AsString(vb);
        }
        return GenericJsonText(a) == GenericJsonText(b);
    }

    internal static bool LooseEquals(JsonNode? a, JsonNode? b)
    {
        if (a is null || b is null) return a is null && b is null;
        if (a is JsonValue va && b is JsonValue vb)
        {
            if (TryDouble(va, out var ad) && TryDouble(vb, out var bd)) return ad == bd;
            // Numeric coercion across number/string/bool.
            bool aCoerce = TryCoerceNumber(va, out var an);
            bool bCoerce = TryCoerceNumber(vb, out var bn);
            if (aCoerce && bCoerce) return an == bn;
            return AsString(va) == AsString(vb);
        }
        return GenericJsonText(a) == GenericJsonText(b);
    }

    internal static bool TryCoerceNumber(JsonValue v, out double d)
    {
        if (TryDouble(v, out d)) return true;
        if (v.TryGetValue<bool>(out var b)) { d = b ? 1 : 0; return true; }
        if (v.TryGetValue<string>(out var s) && JsNumber.TryParse(s, out d)) return true;
        d = 0;
        return false;
    }
}
