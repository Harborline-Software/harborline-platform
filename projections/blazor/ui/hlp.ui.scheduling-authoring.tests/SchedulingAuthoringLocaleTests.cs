using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using AngleSharp.Dom;
using Bunit;
using Harborline.Foundation.Localization;
using Harborline.UIAdapters.Blazor.Components.SchedulingAuthoring;
using Harborline.UIAdapters.Blazor.Localization;
using Microsoft.AspNetCore.Components;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1321: the Schedule editor resolves its labels, messages, actions and Refusal-list chrome through the locale
// provider. Oracle for en-XA: a machine-derived catalog over the whole default-strings catalog. Every ASCII letter
// outside a {placeholder} becomes its fullwidth form and the text is bracketed, so any text node or accessible
// name that still holds an ASCII letter never reached the catalog. Host data here is Greek, so it cannot hide or
// fake a leak; code, pre and textarea contents are producer data and are skipped.
public sealed partial class SchedulingAuthoringLocaleTests : BunitContext
{
    [GeneratedRegex(@"\{\w+\}|[A-Za-z]")] private static partial Regex Pseudoizable();
    [GeneratedRegex("[A-Za-z]")] private static partial Regex AsciiLetter();
    private static string Pseudo(string value) => "⟦ " + Pseudoizable().Replace(value, match => match.Length > 1 ? match.Value : char.ConvertFromUtf32(match.Value[0] + 0xFEE0)) + " ⟧";
    private static readonly IReadOnlyDictionary<string, string> PseudoCatalog = HarborlineDefaultStrings.Values.ToDictionary(pair => pair.Key, pair => Pseudo(pair.Value));
    private static readonly ScheduleCatalogue Greek = new()
    {
        Types = [new("τύπος", "Τύπος")],
        Starts = [new("φόρμα", "Φόρμα")],
        Legality = [new("νόμος", "Νόμος")],
        Backends = [new ScheduleBackend("μηχανή", "Μηχανή", ["εγγύηση"])],
        Modules = [new("αλυσίδα", "Αλυσίδα", "chain"), new("πόρος", "Πόρος", "resource"), new("συμβάν", "Συμβάν", "occurrence")],
    };
    private static readonly ScheduleRefusal[] Refusals = [new("E1", "/name", JsonNode.Parse("""{"reason":"x"}"""), "όνομα")];

    private IRenderedComponent<HarborlineLocaleProvider> RenderPseudo(string body, ScheduleCatalogue? catalogue = null, IReadOnlyList<ScheduleRefusal>? refusals = null) =>
        Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "en-XA").Add(x => x.Catalog, PseudoCatalog)
            .AddChildContent<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, JsonNode.Parse(body)!.AsObject()).Add(x => x.Catalogue, catalogue ?? Greek)
                .Add(x => x.Refusals, refusals ?? Refusals).Add(x => x.CreateRequested, EventCallback.Factory.Create<JsonObject>(this, _ => { }))));

    private static (int Checked, string[] Leaked) Leaks(IRenderedComponent<HarborlineLocaleProvider> cut)
    {
        var leaked = new List<string>();
        var checkedCount = 0;
        foreach (var text in cut.Nodes.SelectMany(node => node.GetDescendantsAndSelf()).OfType<IText>())
        {
            if (text.ParentElement?.Closest("code, pre, textarea") is not null) continue;
            checkedCount++;
            if (AsciiLetter().IsMatch(text.Data)) leaked.Add(text.Data);
        }
        foreach (var element in cut.FindAll("[aria-label]"))
        {
            checkedCount++;
            var name = element.GetAttribute("aria-label") ?? "";
            if (AsciiLetter().IsMatch(name)) leaked.Add("aria-label=" + name);
        }
        return (checkedCount, leaked.ToArray());
    }

    [Fact]
    public void EveryLabelMessageAndActionIsPseudoLocalizedUnderEnXa()
    {
        string[] bodies =
        [
            """{"on_type_id":"άγνωστο","due_date":"2026-01-01","window":{"earliest":"","latest":""},"tolerance":{"early":"","late":""},"escalation":{"after":"P1D","to":"ομάδα"},"solver":{"backend_id":"μηχανή","parameters":{}},"modules":[{"module":"αλυσίδα","parameters":{}},{"module":"πόρος","parameters":{}},{"module":"χαμένο","parameters":{}}]}""",
            """{"basis":{"kind":"threshold","reading":"μέτρηση","crossing":"above","value":1}}""",
            """{"basis":{"kind":"event_anchored_chain","anchor":"α","nodes":[{"node_id":"β","after_node_id":null,"offset":"","tolerance":{"early":"","late":""},"window":{"earliest":"","latest":""}}]}}""",
            """{"basis":{"kind":"fixed_calendar","rrule":""},"missed_behaviour":"window_closed","problem_class":"JobShop"}""",
            """{"basis":{"kind":"completion_offset","offset":""}}""",
        ];
        foreach (var body in bodies)
        {
            var (checkedCount, leaked) = Leaks(RenderPseudo(body));
            Assert.Empty(leaked);
            Assert.True(checkedCount > 20, $"only {checkedCount} nodes checked");
        }
        var empty = RenderPseudo("{}", new ScheduleCatalogue(), []);
        Assert.Empty(Leaks(empty).Leaked);
        Assert.Contains(empty.FindAll("p"), paragraph => paragraph.TextContent == Pseudo("No refusals supplied. The server must validate before publish."));
    }

    [Fact]
    public void EveryValidationMessageIsPseudoLocalizedUnderEnXa()
    {
        var cut = RenderPseudo("""{"basis":{"kind":"threshold","value":1},"solver":{"backend_id":"μηχανή","parameters":{}},"modules":[{"module":"αλυσίδα","parameters":{}}]}""");
        var moduleParameters = Pseudo("{label} parameters").Replace("{label}", "Αλυσίδα", StringComparison.Ordinal);
        cut.Find($"[aria-label='{Pseudo("Threshold")}']").Change("ψ");
        cut.Find($"[aria-label='{Pseudo("Work budget")}']").Change("ψ");
        cut.Find($"[aria-label='{Pseudo("Backend parameters")}']").Change("[");
        cut.Find($"[aria-label='{moduleParameters}']").Change("[");
        Assert.Equal(
        [
            Pseudo("{label} must be an exact decimal with at most 15 significant digits and scale 28.").Replace("{label}", Pseudo("Threshold"), StringComparison.Ordinal),
            Pseudo("{label} must be a 32-bit integer in plain decimal notation.").Replace("{label}", Pseudo("Work budget"), StringComparison.Ordinal),
            Pseudo("{label} must be a JSON object.").Replace("{label}", Pseudo("Backend parameters"), StringComparison.Ordinal),
            Pseudo("{label} must be a JSON object.").Replace("{label}", moduleParameters, StringComparison.Ordinal),
        ], cut.FindAll("[role='alert']").Select(alert => alert.TextContent).ToArray());
        Assert.Empty(Leaks(cut).Leaked);
    }

    // Oracle (acceptance b): literal translated strings written here, not derived from the catalog.
    [Fact]
    public void CatalogOverrideReplacesALabelAndTemplatedMessages()
    {
        var catalog = new Dictionary<string, string>
        {
            ["schedulingAuthoring.workBudget"] = "Arbeitsbudget",
            ["schedulingAuthoring.integerInvalid"] = "{label} muss eine ganze Zahl in Dezimalschreibweise sein.",
            ["schedulingAuthoring.removeNode"] = "Knoten {index} entfernen",
            ["schedulingAuthoring.refusalAt"] = "{pointer}: {code}",
            ["schedulingAuthoring.node"] = "Knoten {index}",
        };
        var cut = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "de-DE").Add(x => x.Catalog, catalog)
            .AddChildContent<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, JsonNode.Parse("""{"basis":{"kind":"event_anchored_chain","nodes":[{"node_id":"n1"}]},"solver":{}}""")!.AsObject())
                .Add(x => x.Refusals, [new ScheduleRefusal("E1", "/name")])));
        cut.Find("[aria-label='Arbeitsbudget']").Change("1.5");
        Assert.Equal("Arbeitsbudget muss eine ganze Zahl in Dezimalschreibweise sein.", cut.Find("[role='alert']").TextContent);
        Assert.Equal("true", cut.Find("[aria-label='Arbeitsbudget']").GetAttribute("aria-invalid"));
        Assert.Single(cut.FindAll("button"), button => button.TextContent == "Knoten 1 entfernen");
        Assert.Contains(cut.FindAll("legend"), legend => legend.TextContent == "Knoten 1");
        var refusal = cut.Find("section li");
        Assert.Equal("/name: E1", refusal.TextContent);
        Assert.Equal(["/name", "E1"], refusal.QuerySelectorAll("code").Select(code => code.TextContent).ToArray());
    }

    // Oracle: literal translated strings written here. An unknown placeholder stays visible (default-strings invariant).
    [Fact]
    public void ModuleScopeWordsAndRemoveActionAreLocalizedAndAnUnknownRefusalPlaceholderStaysVisible()
    {
        var catalog = new Dictionary<string, string>
        {
            ["common.remove"] = "Entfernen",
            ["schedulingAuthoring.moduleOption"] = "{label} — Bereich {scope}",
            ["schedulingAuthoring.moduleOptionOptIn"] = "{label} — Bereich {scope} (ausdrücklich)",
            ["schedulingAuthoring.option.chain"] = "Kette",
            ["schedulingAuthoring.option.resource"] = "Ressource",
            ["schedulingAuthoring.refusalAt"] = "{code} bei {pointer} ({extra})",
        };
        var cut = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "de-DE").Add(x => x.Catalog, catalog)
            .AddChildContent<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, JsonNode.Parse("""{"modules":[{"module":"gone","parameters":{}}]}""")!.AsObject())
                .Add(x => x.Catalogue, new ScheduleCatalogue { Modules = [new("c", "C", "chain"), new("r", "R", "resource")] })
                .Add(x => x.Refusals, [new ScheduleRefusal("E1", "/name")])));
        Assert.Equal(["C — Bereich Kette (ausdrücklich)", "R — Bereich Ressource"], cut.FindAll("label").Where(label => label.QuerySelector("input[type='checkbox']") is not null).Select(label => label.TextContent).ToArray());
        Assert.Equal("Entfernen", cut.Find("button[aria-label='Remove unavailable module gone']").TextContent);
        var refusal = cut.Find("section li");
        Assert.Equal("E1 bei /name ({extra})", refusal.TextContent);
        Assert.Equal(["E1", "/name"], refusal.QuerySelectorAll("code").Select(code => code.TextContent).ToArray());
    }

    // Oracle: literal key string. A host scope with no catalog entry shows its key visibly, with or without a cascading
    // provider, as HarborlineLocaleScope.Resolve and React's useHarborlineStrings().t do; it never throws.
    [Fact]
    public void AnUnknownModuleScopeRendersItsKeyWithOrWithoutAProvider()
    {
        var catalogue = new ScheduleCatalogue { Modules = [new("q", "Q", "quantum")] };
        var bare = Render<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, new JsonObject()).Add(x => x.Catalogue, catalogue));
        Assert.Equal("Q — schedulingAuthoring.option.quantum scope", bare.Find("[data-scope='quantum'] label").TextContent);
        var provided = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "en-US").Add(x => x.Catalog, new Dictionary<string, string>())
            .AddChildContent<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, new JsonObject()).Add(x => x.Catalogue, catalogue)));
        Assert.Equal("Q — schedulingAuthoring.option.quantum scope", provided.Find("[data-scope='quantum'] label").TextContent);
    }

    // Oracle: literal German overrides and literal en-US default strings written here (Gemini F3 on #647). An alert
    // already on screen re-resolves in the current locale; it does not keep the words it was raised in.
    [Fact]
    public void StandingValidationAlertsReResolveWhenTheLocaleChanges()
    {
        var german = new Dictionary<string, string>
        {
            ["schedulingAuthoring.threshold"] = "Schwelle",
            ["schedulingAuthoring.workBudget"] = "Arbeitsbudget",
            ["schedulingAuthoring.backendParameters"] = "Backend-Parameter",
            ["schedulingAuthoring.moduleParameters"] = "{label}-Parameter",
            ["schedulingAuthoring.decimalInvalid"] = "{label} muss eine Dezimalzahl sein.",
            ["schedulingAuthoring.integerInvalid"] = "{label} muss eine ganze Zahl sein.",
            ["schedulingAuthoring.jsonObjectInvalid"] = "{label} muss ein JSON-Objekt sein.",
        };
        var value = JsonNode.Parse("""{"basis":{"kind":"threshold","value":1},"solver":{"parameters":{}},"modules":[{"module":"m","parameters":{}}]}""")!.AsObject();
        var catalogue = new ScheduleCatalogue { Modules = [new("m", "M", "resource")] };
        var cut = Render<HarborlineLocaleProvider>(p => p.Add(x => x.Locale, "de-DE").Add(x => x.Catalog, german)
            .AddChildContent<HarborlineSchedulingAuthoringEditor>(c => c.Add(x => x.Value, value).Add(x => x.Catalogue, catalogue)));
        cut.Find("[aria-label='Schwelle']").Change("x");
        cut.Find("[aria-label='Arbeitsbudget']").Change("x");
        cut.Find("[aria-label='Backend-Parameter']").Change("[");
        cut.Find("[aria-label='M-Parameter']").Change("[");
        Assert.Equal(
        [
            "Schwelle muss eine Dezimalzahl sein.",
            "Arbeitsbudget muss eine ganze Zahl sein.",
            "Backend-Parameter muss ein JSON-Objekt sein.",
            "M-Parameter muss ein JSON-Objekt sein.",
        ], cut.FindAll("[role='alert']").Select(alert => alert.TextContent).ToArray());
        cut.Render(p => p.Add(x => x.Locale, "en-US").Add(x => x.Catalog, new Dictionary<string, string>()));
        Assert.Equal(
        [
            "Threshold must be an exact decimal with at most 15 significant digits and scale 28.",
            "Work budget must be a 32-bit integer in plain decimal notation.",
            "Backend parameters must be a JSON object.",
            "M parameters must be a JSON object.",
        ], cut.FindAll("[role='alert']").Select(alert => alert.TextContent).ToArray());
    }
}
