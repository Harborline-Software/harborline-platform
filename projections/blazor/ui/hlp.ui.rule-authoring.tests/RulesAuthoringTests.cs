using System.Text.Json;
using System.Text.Json.Nodes;
using Bunit;
using Bunit.Rendering;
using Harborline.Contracts.Rules;
using Harborline.Foundation.RuleAuthoring;
using Harborline.Foundation.RuleEngine.Skins;
using Harborline.UIAdapters.Blazor.Components.RuleAuthoring;
using Microsoft.AspNetCore.Components;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class RulesAuthoringTests : BunitContext
{
    [Fact(DisplayName = "rules-auth-8: raise a sealed floor and refuse a lowering or invalid binding")]
    public async Task SafetyFloorUsesSealedBindingAndProducer()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "repository.yaml"))) dir = dir.Parent;
        var content = JsonSerializer.Deserialize<RulesFloorPackageContent>(File.ReadAllText(Path.Combine(dir!.FullName, "conformance", "hlp.ui.rule-authoring", "safety-floor.json")), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var binding = Assert.Single(content.Bindings["retention"]);
        var calls = new List<RulesFloorRequest>();
        async Task<RulesFloorResult> Author(RulesFloorRequest request)
        {
            calls.Add(request);
            var seed = JsonNode.Parse("""{"safetyFloors":{"retention":3}}""")!;
            var candidate = new JsonObject { ["safetyFloors"] = new JsonObject { ["retention"] = request.Candidate } };
            var result = await Harborline.Blocks.BuilderDefinitions.SafetyFloorAuthoring.AuthorAsync(seed, candidate, (_, _) => ValueTask.FromResult(true));
            return new(result.Content is not null, result.Refusals.Count == 0 ? null : new RulesRefusalEnvelope("author", result.Refusals.Select(r => new RulesRefusal(r.Code, r.Pointer)).ToArray()));
        }
        var authority = new RulesEditorAuthority(["rules:author-floor"]);
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.PackageContent, content).Add(x => x.Authority, authority).Add(x => x.AuthorFloor, Author));
        var input = cut.Find("[aria-label='Floor for retention']");
        Assert.Equal("3", input.GetAttribute("value"));
        Assert.Empty(cut.FindAll("[role='alert']"));
        input.Change("5");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Equal(new RulesFloorRequest("retention", "package-v1", 5), Assert.Single(calls));
        Assert.Contains("Floor accepted.", cut.Markup);
        input.Change("2");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        var refusal = Assert.Single(cut.FindAll("[aria-label='Refusals'] li"));
        Assert.Equal("rules.floor.lowered", refusal.GetAttribute("data-code"));
        Assert.Equal("/safetyFloors/retention", refusal.GetAttribute("data-pointer"));
        Assert.Equal("author", cut.Find("[aria-label='Refusals']").GetAttribute("data-stage"));
        Assert.Equal("author: rules.floor.lowered at /safetyFloors/retention", refusal.TextContent);
        foreach (var bindings in new IReadOnlyDictionary<string, IReadOnlyList<RulesFloorBinding>>[] { new Dictionary<string, IReadOnlyList<RulesFloorBinding>>(), new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [binding, binding] }, new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [binding with { PackageVersion = "other" }] }, new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [binding with { RequirementId = "other" }] } })
        {
            calls.Clear();
            cut.Render(p => p.Add(x => x.PackageContent, content with { Bindings = bindings }));
            cut.Find("[aria-label='Floor for retention']").Change("5");
            await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
            Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
            Assert.Empty(calls);
        }
        var missingFloor = JsonSerializer.Deserialize<RulesFloorPackageContent>("""{"requirementId":"retention","sealedVersion":"package-v1","bindings":{"retention":[{"requirementId":"retention","packageVersion":"package-v1"}]}}""", new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        object? missingFloorValue = missingFloor.Bindings["retention"][0].Floor;
        Assert.Null(missingFloorValue);
        calls.Clear();
        cut.Render(p => p.Add(x => x.PackageContent, missingFloor));
        cut.Find("[aria-label='Floor for retention']").Change("5");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
        Assert.Empty(calls);
        var wrongKey = new Dictionary<string, IReadOnlyList<RulesFloorBinding>>(StringComparer.OrdinalIgnoreCase) { ["RETENTION"] = [binding] };
        cut.Render(p => p.Add(x => x.PackageContent, content with { Bindings = wrongKey }));
        cut.Find("[aria-label='Floor for retention']").Change("5");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
        Assert.Empty(calls);
        foreach (var value in new[] { "", "1.5", "2147483648" })
        {
            calls.Clear();
            cut.Render(p => p.Add(x => x.PackageContent, content));
            cut.Find("[aria-label='Floor for retention']").Change(value);
            await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
            Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
            Assert.Empty(calls);
        }
        cut.Find("[aria-label='Floor for retention']").Change("10");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Equal(10, calls[^1].Candidate);
        Assert.Empty(cut.FindAll("[role='alert']"));
        foreach (var invalid in new[] { content with { SealedVersion = "", Bindings = new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [binding with { PackageVersion = "" }] } }, content with { RequirementId = "", Bindings = new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { [""] = [binding with { RequirementId = "" }] } }, content with { SealedVersion = null! }, content with { Bindings = null! }, content with { RequirementId = "" }, content with { RequirementId = null! } })
        {
            calls.Clear();
            cut.Render(p => p.Add(x => x.PackageContent, invalid));
            cut.Find($"[aria-label='Floor for {invalid.RequirementId}']").Change("5");
            await cut.FindAll("button").Single(b => b.TextContent.Trim().StartsWith("Set floor for", StringComparison.Ordinal)).ClickAsync(new());
            Assert.Contains("binding unavailable", cut.Find("[role='alert']").TextContent);
            Assert.Empty(calls);
        }
        cut.Render(p => p.Add(x => x.PackageContent, content).Add(x => x.AuthorFloor, (Func<RulesFloorRequest, Task<RulesFloorResult>>?)null));
        cut.Find("[aria-label='Floor for retention']").Change("5");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
        cut.Render(p => p.Add(x => x.AuthorFloor, Author).Add(x => x.Authority, (RulesEditorAuthority?)null));
        Assert.Empty(cut.FindAll("[aria-label='Floor for retention']"));
        cut.Render(p => p.Add(x => x.Authority, authority));
        var mutable = new List<RulesFloorBinding> { binding };
        cut.Render(p => p.Add(x => x.PackageContent, content with { Bindings = new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = mutable } }));
        mutable.Clear();
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Contains("retention", cut.Find("[role='alert']").TextContent);
        Assert.Empty(calls);
        cut.Render(p => p.Add(x => x.Authority, new RulesEditorAuthority(["rules:author"])));
        Assert.Empty(cut.FindAll("[aria-label='Floor for retention']"));
    }
    [Fact(DisplayName = "rules-auth-8: equivalent package content retains an in-flight refusal")]
    public async Task SafetyFloorEquivalentPackageRetainsPendingRefusal()
    {
        var original = new RulesFloorPackageContent("retention", "package-v1", new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [new("retention", "package-v1", 3)] });
        var equivalent = new RulesFloorPackageContent("retention", "package-v1", new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [new("retention", "package-v1", 3)] });
        var pending = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.PackageContent, original).Add(x => x.Authority, new RulesEditorAuthority(["rules:author-floor"])).Add(x => x.AuthorFloor, _ => pending.Task));
        var click = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Render(p => p.Add(x => x.PackageContent, equivalent));
        pending.SetResult(new RulesFloorResult(false, new RulesRefusalEnvelope("author", [new("rules.floor.lowered", "/safetyFloors/retention")])));
        await click;
        cut.WaitForAssertion(() => Assert.Equal("author: rules.floor.lowered at /safetyFloors/retention", cut.Find("[aria-label='Refusals'] li").TextContent));
        Assert.Equal("author", cut.Find("[aria-label='Refusals']").GetAttribute("data-stage"));
    }

    [Fact(DisplayName = "rules-auth-8: floor callback failure is retryable and stale failures are ignored")]
    public async Task SafetyFloorFaultIsRetryableAndStaleFaultIgnored()
    {
        var content = new RulesFloorPackageContent("retention", "package-v1", new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [new("retention", "package-v1", 3)] });
        var attempts = 0;
        Task<RulesFloorResult> Author(RulesFloorRequest _) => ++attempts == 1 ? Task.FromException<RulesFloorResult>(new InvalidOperationException("private diagnostic")) : Task.FromResult(new RulesFloorResult(true));
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.PackageContent, content).Add(x => x.Authority, new RulesEditorAuthority(["rules:author-floor"])).Add(x => x.AuthorFloor, Author));
        cut.Find("[aria-label='Floor for retention']").Change("5");
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Equal("Floor authoring failed for retention. Try again.", cut.Find("[role='alert']").TextContent);
        Assert.DoesNotContain("private diagnostic", cut.Markup);
        Assert.Empty(cut.FindAll("[aria-label='Refusals']"));
        Assert.Equal("5", cut.Find("[aria-label='Floor for retention']").GetAttribute("value"));
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Contains("Floor accepted.", cut.Markup);
        Assert.Empty(cut.FindAll("[role='alert']"));
        var stale = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.AuthorFloor, _ => stale.Task));
        var click = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Find("[aria-label='Floor for retention']").Change("10");
        stale.SetException(new InvalidOperationException("stale diagnostic"));
        await click;
        Assert.Empty(cut.FindAll("[role='alert']"));
        Assert.DoesNotContain("stale diagnostic", cut.Markup);
    }

    [Fact(DisplayName = "rules-auth-8: floor refusal target and stale response fencing")]
    public async Task SafetyFloorRefusalTargetAndStaleResponses()
    {
        var content = new RulesFloorPackageContent("retention", "package-v1", new Dictionary<string, IReadOnlyList<RulesFloorBinding>> { ["retention"] = [new("retention", "package-v1", 3)] });
        var authority = new RulesEditorAuthority(["rules:author-floor"]);
        var linked = new List<string>();
        RenderFragment<string> link = target => builder => { linked.Add(target); builder.AddContent(0, "definition link"); };
        Task<RulesFloorResult> Refuse(RulesFloorRequest _) => Task.FromResult(new RulesFloorResult(false, new RulesRefusalEnvelope("author", [new("rules.floor.lowered", "/safetyFloors/retention", "requirement:retention")])));
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.PackageContent, content).Add(x => x.Authority, authority).Add(x => x.AuthorFloor, Refuse).Add(x => x.DefinitionLink, link));
        await cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        Assert.Equal("author", cut.Find("[aria-label='Refusals']").GetAttribute("data-stage"));
        Assert.Contains("author: rules.floor.lowered at /safetyFloors/retention", cut.Find("[aria-label='Refusals'] li").TextContent);
        Assert.Contains("requirement:retention", linked);
        Assert.Contains("definition link", cut.Markup);
        var pending = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.AuthorFloor, _ => pending.Task));
        var click = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Render(p => p.Add(x => x.Authority, new RulesEditorAuthority(["rules:author-floor", "unrelated"])));
        Assert.Equal("3", cut.Find("[aria-label='Floor for retention']").GetAttribute("value"));
        pending.SetResult(new RulesFloorResult(true));
        await click;
        cut.WaitForAssertion(() => Assert.Contains("Floor accepted.", cut.Markup));
        var stale = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.AuthorFloor, _ => stale.Task));
        var click2 = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Render(p => p.Add(x => x.PackageContent, content with { SealedVersion = "package-v2" }));
        stale.SetResult(new RulesFloorResult(true));
        await click2;
        Assert.DoesNotContain("Floor accepted.", cut.Markup);
        var edited = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.PackageContent, content).Add(x => x.AuthorFloor, _ => edited.Task));
        var editedClick = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Find("[aria-label='Floor for retention']").Change("10");
        edited.SetResult(new RulesFloorResult(true));
        await editedClick;
        Assert.DoesNotContain("Floor accepted.", cut.Markup);
        var liveGrants = new List<string> { "rules:author-floor" };
        var live = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.Authority, new RulesEditorAuthority(liveGrants)).Add(x => x.AuthorFloor, _ => live.Task));
        var liveClick = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        liveGrants.Clear();
        live.SetResult(new RulesFloorResult(true));
        await liveClick;
        liveGrants.Add("rules:author-floor");
        cut.Render();
        Assert.DoesNotContain("Floor accepted.", cut.Markup);
        var revoked = new TaskCompletionSource<RulesFloorResult>(TaskCreationOptions.RunContinuationsAsynchronously);
        cut.Render(p => p.Add(x => x.PackageContent, content).Add(x => x.AuthorFloor, _ => revoked.Task));
        var click3 = cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").ClickAsync(new());
        cut.Render(p => p.Add(x => x.Authority, new RulesEditorAuthority([])));
        revoked.SetResult(new RulesFloorResult(true));
        await click3;
        cut.Render(p => p.Add(x => x.Authority, authority));
        Assert.DoesNotContain("Floor accepted.", cut.Markup);
    }
    [Theory(DisplayName = "rules-auth-17: preset writes an editable catalogue rule matching the shared fixture")]
    [InlineData(ColumnValueType.Number, "NonNegative")]
    [InlineData(ColumnValueType.Text, "NotBlank")]
    [InlineData(ColumnValueType.Boolean, "MustBeTrue")]
    public void PresetWritesCatalogue(ColumnValueType kind, string preset)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "repository.yaml"))) dir = dir.Parent;
        var fixture = JsonNode.Parse(File.ReadAllText(Path.Combine(dir!.FullName, "conformance", "hlp.foundation.rule-authoring", "field-presets.json")))!;
        var source = fixture["cases"]!.AsArray().Single(row => row!["kind"]!.GetValue<string>() == kind.ToString())!["source"]!;
        var expected = RuleDefinitionCodec.Parse(source.ToJsonString(), RuleIntentPhase.Author).Document!;
        RulesRuleCatalogue? changed = null;
        RulesDraft? edited = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.FieldBindings, [new RulesFieldBinding("amount", "Amount", kind)]).Add(x => x.Catalogue, new RulesRuleCatalogue([])).Add(x => x.CatalogueChanged, value => changed = value).Add(x => x.ValueChanged, value => edited = value));
        var trigger = cut.FindAll("button").Single(button => button.TextContent.Trim() == $"Apply {preset} to Amount");
        Assert.Contains("hl-button", trigger.ClassList);
        trigger.Click();
        Assert.Equivalent(expected.Draft, Assert.Single(changed!.Rules).Draft, strict: true);
        cut.Render(p => p.Add(x => x.Catalogue, changed));
        cut.FindAll("button").Single(button => button.TextContent.Trim() == $"Edit amount {preset}").Click();
        Assert.Equivalent(expected.Draft, edited!.Draft, strict: true);
    }

    [Fact]
    public void FieldBindingRetainsTwoArgumentConstructor()
    {
        var constructor = typeof(RulesFieldBinding).GetConstructor([typeof(string), typeof(string)]);
        Assert.NotNull(constructor);
        var binding = Assert.IsType<RulesFieldBinding>(constructor.Invoke(["amount", "Amount"]));
        Assert.Null(binding.Kind);
    }

    [Fact]
    public void PresetUsesSecondarySmallButtonWithoutRedundantLabel()
    {
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.FieldBindings, [new RulesFieldBinding("amount", "Amount", ColumnValueType.Number)]).Add(x => x.Catalogue, new RulesRuleCatalogue([])).Add(x => x.CatalogueChanged, _ => { }));
        var button = cut.FindAll("button").Single(x => x.TextContent.Trim() == "Apply NonNegative to Amount");
        Assert.Contains("hl-button", button.ClassList);
        Assert.Null(button.GetAttribute("aria-label"));
    }

    [Fact]
    public void PresetTriggerIsDisabledWithoutCatalogueCallback()
    {
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.FieldBindings, [new RulesFieldBinding("amount", "Amount", ColumnValueType.Number)]).Add(x => x.Catalogue, new RulesRuleCatalogue([])));
        var trigger = cut.FindButton("Apply NonNegative to Amount");
        Assert.Equal("button", trigger.GetAttribute("type"));
        Assert.True(trigger.HasAttribute("disabled"));
    }

    [Theory]
    [InlineData("field.amount.NonNegative", true)]
    [InlineData("other", false)]
    [InlineData("", false)]
    public void PresetTriggerOnlyDisablesForItsOwnIdentity(string identity, bool disabled)
    {
        var existing = RulesDraft.Empty with { Identity = identity, Name = "Existing" };
        RulesRuleCatalogue? changed = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.FieldBindings, [new RulesFieldBinding("amount", "Amount", ColumnValueType.Number)]).Add(x => x.Catalogue, new RulesRuleCatalogue([existing])).Add(x => x.CatalogueChanged, value => changed = value));
        var trigger = cut.FindButton("Apply NonNegative to Amount");
        Assert.Equal(disabled, trigger.HasAttribute("disabled"));
        if (!disabled)
        {
            trigger.Click();
            Assert.Equal(2, changed!.Rules.Count);
            Assert.Equal("field.amount.NonNegative", changed.Rules[1].Identity);
            Assert.Equal("amount NonNegative", changed.Rules[1].Name);
        }
    }

    [Fact(DisplayName = "rules-auth-18: offers promotion only for the shared field-check cases")]
    public void FieldCheckEligibility()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var rules = fixture.RootElement.GetProperty("eligibility").EnumerateArray().Select(row => {
            var doc = RuleDefinitionCodec.Parse(row.GetProperty("document").GetRawText(), RuleIntentPhase.Author).Document!;
            return new RulesDraft(doc.Envelope.Id, "", doc.Name, "Draft", "", doc.Draft);
        }).ToArray();
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rules[0]).Add(x => x.Catalogue, new RulesRuleCatalogue(rules)).Add(x => x.CatalogueChanged, _ => { }));
        Assert.Contains("Promote eligible", cut.Markup, StringComparison.Ordinal);
        Assert.DoesNotContain("Promote calculation", cut.Markup, StringComparison.Ordinal);
        Assert.DoesNotContain("Promote no-self", cut.Markup, StringComparison.Ordinal);
        Assert.DoesNotContain("Promote toggle", cut.Markup, StringComparison.Ordinal);
        Assert.DoesNotContain("Promote toggle-real", cut.Markup, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "rules-auth-18: promotes the shared field check in the catalogue using the producer")]
    public void PromotesFieldCheck()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var input = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var expected = JsonNode.Parse(fixture.RootElement.GetProperty("expected").GetRawText());
        Assert.True(JsonNode.DeepEquals(expected, JsonNode.Parse(RuleDefinitionCodec.SerializeCanonical(FieldRuleBindings.Promote(input)))));
        var rule = new RulesDraft(input.Envelope.Id, "7", input.Name, "Draft", "", input.Draft) { Materialization = new RulesMaterialization([], "content", "digest-1") };
        RulesRuleCatalogue? changed = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, value => changed = value));
        cut.FindButton("Promote Amount check").Click();
        var actual = Assert.Single(changed!.Rules);
        Assert.True(JsonNode.DeepEquals(expected, JsonNode.Parse(RuleDefinitionCodec.SerializeCanonical(input with { Draft = actual.Draft }))));
        Assert.Equal("Amount check", actual.Name);
        Assert.Equal("Draft", actual.VersionSelection);
        Assert.Equal("", actual.PinnedVersionId);
        Assert.Equal("7", actual.ExpectedRevision);
        Assert.Equal("digest-1", actual.Materialization!.ContentDigest);
        Assert.Equal("amount-check", actual.Identity);
        Assert.Equal("amount", actual.Draft.ScopeTarget);
        var formula = Assert.IsType<FormulaDraft>(actual.Draft);
        Assert.Equal("field.amount", Assert.Single(formula.Inputs).Ref);
        Assert.Equal("field.amount", Assert.IsType<FormulaExpr.Ref>(Assert.IsType<FormulaExpr.Call>(formula.Expression).Args[0]).Name);
    }

    [Fact(DisplayName = "rules-auth-18: refuses unsafe missing calls")]
    public void RefusesMissingPromotion()
    {
        var rule = new RulesDraft("check", "", "Check", "Draft", "", new FormulaDraft { Scope = RuleScope.Field, ScopeTarget = "amount", OutputType = RuleActionKind.Validate, Inputs = [new("self", "self", ColumnValueType.Number)], Expression = new FormulaExpr.Call("!", [new FormulaExpr.Call("missing", [new FormulaExpr.Literal("self", ColumnValueType.Text)])]) });
        RulesRuleCatalogue? changed = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, value => changed = value));
        cut.FindButton("Promote Check").Click();
        Assert.Null(changed);
        var refusal = Assert.Single(cut.FindAll("[aria-label='Refusals'] li"));
        Assert.Equal("author", cut.Find("ul[aria-label='Refusals']").GetAttribute("data-stage"));
        Assert.Equal("rule.promote.missing_call", refusal.GetAttribute("data-code"));
        Assert.Equal("/draft", refusal.GetAttribute("data-pointer"));
    }

    [Fact(DisplayName = "rules-auth-18: retains the promoted reference as an option")]
    public void RetainsPromotedOption()
    {
        var rule = new RulesDraft("check", "", "Check", "Draft", "", new FormulaDraft { Scope = RuleScope.Field, ScopeTarget = "amount", OutputType = RuleActionKind.Validate, Inputs = [new("field.amount", "field.amount", ColumnValueType.Number)], Expression = new FormulaExpr.Ref("field.amount") });
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule));
        Assert.Equal("field.amount", cut.Find("[aria-label='Input 1 reference'] option").GetAttribute("value"));
        Assert.Equal("field.amount", cut.Find("[aria-label='Rule reference'] option").GetAttribute("value"));
    }

    [Fact(DisplayName = "rules-auth-18: returns focus and announces promotion")]
    public void FocusesAfterPromotion()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var rule = new RulesDraft("amount-check", "", "Amount check", "Draft", "", doc.Draft);
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, _ => { }));
        var name = cut.Find("input[aria-label='Rule name']").GetAttribute("blazor:elementreference");
        cut.FindButton("Promote Amount check").Click();
        Assert.Equal(name, ((ElementReference)JSInterop.VerifyFocusAsyncInvoke(1)[0].Arguments[0]!).Id);
        Assert.Equal("Promoted Amount check.", cut.Find("[aria-label='Promotion status']").TextContent);
    }

    [Fact(DisplayName = "rules-auth-18: refuses each saved ineligible snapshot from the shared fixture")]
    public void RefusesSavedIneligibleSnapshots()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        foreach (var row in fixture.RootElement.GetProperty("refused").EnumerateArray())
        {
            var rule = new RulesDraft("amount-check", "1", "Amount check", "Draft", "", doc.Draft);
            var requests = new List<RulesOperationRequest>(); RulesRuleCatalogue? changed = null;
            var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, value => changed = value).Add(x => x.OperationRequested, requests.Add));
            if (row.GetProperty("edit").GetString() == "compute") cut.Find("[aria-label='Rule action']").Change("Compute");
            else cut.Find("[aria-label='Rule expression shape']").Change("Literal");
            cut.FindButton("Save draft").Click();
            var request = requests[0];
            cut.Render(p => p.Add(x => x.Response, new RulesOperationResponse(request.RequestId, "amount-check", "1", request.Generation, new("amount-check", "2", "Draft"))));
            cut.FindButton("Promote Amount check").Click();
            Assert.Null(changed);
            var refusal = Assert.Single(cut.FindAll("[aria-label='Refusals'] li"));
            Assert.Equal("author", cut.Find("ul[aria-label='Refusals']").GetAttribute("data-stage"));
            Assert.Equal("rule.promote.ineligible", refusal.GetAttribute("data-code"));
            Assert.Equal("/draft", refusal.GetAttribute("data-pointer"));
            Assert.DoesNotContain("Promoted Amount check.", cut.Markup, StringComparison.Ordinal);
            cut.Dispose();
        }
    }

    [Fact(DisplayName = "rules-auth-18: promotes the saved snapshot when the catalogue is stale")]
    public void PromotesSavedSnapshotWithStaleCatalogue()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var rule = new RulesDraft("amount-check", "1", "Amount check", "Draft", "", doc.Draft);
        var requests = new List<RulesOperationRequest>(); RulesRuleCatalogue? changed = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, value => changed = value).Add(x => x.OperationRequested, requests.Add));
        cut.Find("input[aria-label='Rule name']").Change("Saved check");
        cut.FindButton("Save draft").Click();
        var request = requests[0];
        cut.Render(p => p.Add(x => x.Response, new RulesOperationResponse(request.RequestId, "amount-check", "1", request.Generation, new("amount-check", "2", "Draft"), Materialization: new RulesMaterialization([], "saved", "digest-2"))));
        cut.FindButton("Promote Amount check").Click();
        var actual = Assert.Single(changed!.Rules);
        Assert.Equal("Saved check", actual.Name);
        Assert.Equal("2", actual.ExpectedRevision);
        Assert.Equal("digest-2", actual.Materialization!.ContentDigest);
        Assert.Equal("field.amount", Assert.Single(Assert.IsType<FormulaDraft>(actual.Draft).Inputs).Ref);
        cut.FindButton("Save draft").Click();
        Assert.Equal("2", requests[1].Draft.ExpectedRevision);
        Assert.Equal("digest-2", requests[1].Draft.Materialization!.ContentDigest);
        Assert.Equal("Saved check", requests[1].Draft.Name);
    }

    [Fact(DisplayName = "rules-auth-18: an edit during pending catalogue promotion is not overwritten")]
    public async Task PendingPromotionPreservesNewerEdit()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var rule = new RulesDraft("amount-check", "1", "Amount check", "Draft", "", doc.Draft);
        var pending = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, _ => pending.Task).Add(x => x.OperationRequested, requests.Add));
        var promoting = cut.FindButton("Promote Amount check").ClickAsync(new Microsoft.AspNetCore.Components.Web.MouseEventArgs());
        cut.Find("input[aria-label='Rule name']").Change("Newer edit");
        pending.SetResult();
        await promoting;
        cut.FindButton("Save draft").Click();
        Assert.Equal("Newer edit", requests[^1].Draft.Name);
        Assert.Equal("1", requests[^1].Draft.ExpectedRevision);
    }

    [Fact(DisplayName = "rules-auth-18: saves the promoted loaded rule")]
    public void SavesPromotedLoadedRule()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var rule = new RulesDraft("amount-check", "7", "Amount check", "Draft", "", doc.Draft) { Materialization = new RulesMaterialization([], "content", "digest-1") };
        RulesOperationRequest? requested = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, _ => { }).Add(x => x.OperationRequested, value => requested = value));
        cut.FindButton("Promote Amount check").Click();
        cut.FindButton("Save draft").Click();
        Assert.Equal("amount-check", requested!.Identity);
        Assert.Equal("7", requested.ExpectedRevision);
        Assert.Equal("amount-check", requested.Draft.Identity);
        Assert.Equal("7", requested.Draft.ExpectedRevision);
        Assert.Equal("digest-1", requested.Draft.Materialization!.ContentDigest);
        Assert.Equal("amount", requested.Draft.Draft.ScopeTarget);
        var formula = Assert.IsType<FormulaDraft>(requested.Draft.Draft);
        var input = Assert.Single(formula.Inputs);
        Assert.Equal("field.amount", input.Id);
        Assert.Equal("field.amount", input.Ref);
        Assert.Equal("field.amount", Assert.IsType<FormulaExpr.Ref>(Assert.IsType<FormulaExpr.Call>(formula.Expression).Args[0]).Name);
    }

    [Fact(DisplayName = "rules-auth-18: refuses to promote a loaded rule with unsaved edits")]
    public void RefusesDirtyPromotion()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("promotion.json", "hlp.ui.rule-authoring")));
        var doc = RuleDefinitionCodec.Parse(fixture.RootElement.GetProperty("input").GetRawText(), RuleIntentPhase.Author).Document!;
        var rule = new RulesDraft("amount-check", "", "Amount check", "Draft", "", doc.Draft);
        RulesRuleCatalogue? changed = null;
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rule).Add(x => x.Catalogue, new RulesRuleCatalogue([rule])).Add(x => x.CatalogueChanged, value => changed = value));
        cut.Find("input[aria-label='Rule name']").Change("Edited");
        cut.FindButton("Promote Amount check").Click();
        Assert.Null(changed);
        Assert.Equal("Edited", cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
        var refusal = Assert.Single(cut.FindAll("[aria-label='Refusals'] li"));
        Assert.Equal("author", cut.Find("ul[aria-label='Refusals']").GetAttribute("data-stage"));
        Assert.Equal("rule.promote.unsaved_edits", refusal.GetAttribute("data-code"));
        Assert.Equal("/draft", refusal.GetAttribute("data-pointer"));
    }

    [Fact(DisplayName = "rules-auth-19: navigates producer lineage and names unreferenced calculation")]
    public void NavigatesLineage() => AssertLineageNavigation();

    [Fact(DisplayName = "rules-auth-19: states that lineage covers field calculations and names catalogue rules the producer refused")]
    public void NamesRefusedRules()
    {
        var (rules, view) = LineageFixture();
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rules[0]).Add(x => x.Catalogue, new RulesRuleCatalogue([.. rules, RulesDraft.Empty with { Identity = "broken", Name = "Broken" }])).Add(x => x.Lineage, view));
        Assert.Contains("<p>Lineage covers field calculations.</p>", cut.Markup, StringComparison.Ordinal);
        Assert.Contains("<p>Not counted because the rule is refused: Broken</p>", cut.Markup, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "rules-auth-19: moves focus to the loaded rule after lineage navigation and after discarding edits")]
    public void FocusesLoadedRule()
    {
        var (rules, view) = LineageFixture();
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rules[1]).Add(x => x.Catalogue, new RulesRuleCatalogue(rules)).Add(x => x.Lineage, view));
        // bUnit prints the reference id only on the render that created the element, so read it before navigating.
        var nameInput = cut.Find("input[aria-label='Rule name']").GetAttribute("blazor:elementreference");
        Assert.False(string.IsNullOrEmpty(nameInput));
        cut.FindButton("Edit Total").Click();
        Assert.Equal("total", cut.Find("output[aria-label='Rule identity']").TextContent);
        Assert.Equal(nameInput, ((ElementReference)JSInterop.VerifyFocusAsyncInvoke(1)[0].Arguments[0]!).Id);
        cut.Find("input[aria-label='Rule name']").Change("Total edited");
        cut.FindButton("Edit calculation Unused").Click();
        cut.FindButton("Discard edits").Click();
        Assert.Equal("unused", cut.Find("output[aria-label='Rule identity']").TextContent);
        Assert.Equal(nameInput, ((ElementReference)JSInterop.VerifyFocusAsyncInvoke(2)[1].Arguments[0]!).Id);
    }

    // The gallery runs as Blazor WebAssembly, so the story can only reach the fixture as a resource
    // embedded from the one shared file; the repository's folders do not exist in the browser.
    [Fact(DisplayName = "rules-auth-19: the Blazor gallery story reads the shared lineage fixture as an embedded resource")]
    public void GalleryStoryEmbedsSharedLineage()
    {
        var fixture = Path.GetFullPath(FindFixture("lineage.json", "hlp.ui.rule-authoring"));
        var root = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(fixture)!, "..", ".."));
        var galleryProject = Path.Combine(root, "gallery", "projections", "blazor", "Harborline.Gallery.Blazor.csproj");
        var embedded = System.Xml.Linq.XDocument.Load(galleryProject).Descendants("EmbeddedResource")
            .Where(item => string.Equals(Path.GetFullPath(Path.Combine(Path.GetDirectoryName(galleryProject)!, item.Attribute("Include")!.Value.Replace('\\', Path.DirectorySeparatorChar))), fixture, StringComparison.OrdinalIgnoreCase))
            .Select(item => item.Attribute("LogicalName")?.Value ?? "")
            .ToArray();
        Assert.Equal(new[] { "rule-authoring-lineage.json" }, embedded);
        var story = File.ReadAllText(Path.Combine(root, "gallery", "projections", "blazor", "Stories", "RuleAuthoringScenario.razor"));
        Assert.Contains("GetManifestResourceStream(\"rule-authoring-lineage.json\")", story, StringComparison.Ordinal);
        Assert.DoesNotContain("\"lineage.json\"", story, StringComparison.Ordinal);
        var lifecycleFixture = Path.GetFullPath(Path.Combine(root, "conformance", "hlp.blocks.builder-definitions", "rules-editor-contract-fixtures.json"));
        string[] LifecycleResources(string fixturePath) => System.Xml.Linq.XDocument.Load(galleryProject).Descendants("EmbeddedResource")
            .Where(item => string.Equals(Path.GetFullPath(Path.Combine(Path.GetDirectoryName(galleryProject)!, item.Attribute("Include")!.Value.Replace('\\', Path.DirectorySeparatorChar))), fixturePath, StringComparison.Ordinal))
            .Select(item => item.Attribute("LogicalName")?.Value ?? "")
            .ToArray();
        Assert.Equal(new[] { "rules-editor-contract-fixtures.json" }, LifecycleResources(lifecycleFixture));
        Assert.Empty(LifecycleResources(Path.GetFullPath(Path.Combine(root, "conformance", "hlp.blocks.builder-definitions", "Rules-editor-contract-fixtures.json"))));
        var lifecycleItem = System.Xml.Linq.XDocument.Load(galleryProject).Descendants("EmbeddedResource")
            .Single(item => item.Attribute("LogicalName")?.Value == "rules-editor-contract-fixtures.json");
        Assert.Null(lifecycleItem.Attribute("Condition"));
        Assert.Null(lifecycleItem.Parent!.Attribute("Condition"));
        Assert.Contains("GetManifestResourceStream(\"rules-editor-contract-fixtures.json\")", story, StringComparison.Ordinal);
        Assert.DoesNotContain("Directory", story, StringComparison.Ordinal);
        Assert.DoesNotContain("File.", story, StringComparison.Ordinal);
        Assert.DoesNotContain("Path.", story, StringComparison.Ordinal);
    }

    private static (RulesDraft[] Rules, RulesLineageView View) LineageFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("lineage.json", "hlp.ui.rule-authoring")));
        var root = fixture.RootElement;
        var rules = root.GetProperty("documents").EnumerateArray().Select(row => {
            var document = RuleIntentValidator.ValidateJson(row.GetRawText(), RuleIntentPhase.Author).Document!;
            return new RulesDraft(document.Envelope.Id, "", document.Name, "Draft", "", document.Draft);
        }).ToArray();
        var lineage = root.GetProperty("lineage");
        static Dictionary<string, IReadOnlyList<string>> Map(JsonElement element) => element.EnumerateObject().ToDictionary(p => p.Name, p => (IReadOnlyList<string>)p.Value.EnumerateArray().Select(x => x.GetString()!).ToArray());
        return (rules, new RulesLineageView(Map(lineage.GetProperty("consumersOf")), Map(lineage.GetProperty("calculationsReadBy")), lineage.GetProperty("deadWeight").EnumerateArray().Select(x => x.GetString()!).ToArray()));
    }

    private void AssertLineageNavigation()
    {
        var (rules, view) = LineageFixture();
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.Value, rules[0]).Add(x => x.Catalogue, new RulesRuleCatalogue(rules)).Add(x => x.Lineage, view));
        Assert.Contains("1 consumers", cut.Markup, StringComparison.Ordinal);
        Assert.Contains("0 consumers — unreferenced calculation", cut.Markup, StringComparison.Ordinal);
        cut.FindButton("Edit calculation Unused").Click();
        Assert.Equal("unused", cut.Find("output[aria-label='Rule identity']").TextContent);
        cut.FindButton("Edit Consumer").Click();
        Assert.Equal("consumer", cut.Find("output[aria-label='Rule identity']").TextContent);
        cut.FindButton("Edit Total").Click();
        Assert.Equal("total", cut.Find("output[aria-label='Rule identity']").TextContent);
    }

    [Theory]
    [Trait("ModuleConformance", "hlp.ui.rule-authoring")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.rule-authoring", MemberType = typeof(SharedFixtureBatch))]
    public void Replays_every_producer_lifecycle_and_preview_payload_from_the_exact_shared_fixture(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            // The lineage case has its own oracle, so it must not pass on the lifecycle replay below.
            if (caseId == "rule-authoring.lineage") { AssertLineageNavigation(); return; }
            if (caseId == "rule-authoring.promotion") { PromotesFieldCheck(); RefusesSavedIneligibleSnapshots(); return; }
            if (caseId == "rule-authoring.safety-floor") { AssertSharedSafetyFloor(); return; }
            var sharedFixture = SharedFixtureBatch.Current;
            if (!string.IsNullOrWhiteSpace(sharedFixture))
            {
                using var fixtureDocument = JsonDocument.Parse(sharedFixture);
                Assert.StartsWith("rule-authoring.", fixtureDocument.RootElement.GetProperty("id").GetString());
            }

            using var document = JsonDocument.Parse(File.ReadAllText(FindFixture()));
            var previewFixture = document.RootElement.GetProperty("preview");
            var inputLabel = previewFixture.GetProperty("label").GetString()!;
            var clockUtc = previewFixture.GetProperty("clockUtc").GetString()!;
            var responses = document.RootElement.GetProperty("lifecycle").GetProperty("responses").EnumerateArray().ToArray();
            Assert.Equal(6, responses.Length);
            Assert.Equal(("Draft", 1, "amount-rule"), (responses[0].GetProperty("status").GetString(), responses[0].GetProperty("revision").GetInt32(), responses[0].GetProperty("identity").GetProperty("definitionId").GetString()));
            Assert.Equal(("Published", 2), (responses[1].GetProperty("status").GetString(), responses[1].GetProperty("revision").GetInt32()));
            Assert.Equal("definition.revision_conflict", responses[3].GetProperty("refusal").GetProperty("code").GetString());
            var materializedBinding = responses[4].GetProperty("materialization").GetProperty("bindings")[0];
            Assert.Equal(("fixture-v1", "1.0.0"), (materializedBinding.GetProperty("versionId").GetString(), materializedBinding.GetProperty("winningWatermark").GetString()));
            Assert.False(responses[5].GetProperty("listVisible").GetBoolean());

            foreach (var preview in previewFixture.GetProperty("cases").EnumerateArray())
            {
                var expected = preview.GetProperty("expected");
                var outcome = new RulesOutcome(expected.GetProperty("kind").GetString()!, inputLabel, clockUtc, Value: Read(expected, "value"), Code: Read(expected, "code"), RuleName: Read(expected, "ruleName"), MemberName: Read(expected, "memberName"), Validity: Read(expected, "validity"), Visibility: Read(expected, "visibility"), Presentation: Read(expected, "presentation"));
                var formula = (FormulaDraft)RulesDraft.Empty.Draft;
                var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
                    .Add(component => component.Value, RulesDraft.Empty with { Identity = outcome.RuleName!, Draft = formula with { ScopeTarget = outcome.MemberName! } })
                    .Add(component => component.Outcome, outcome));
                Assert.Contains(outcome.RuleName!, cut.Markup);
                Assert.Contains(outcome.Kind switch { "Value" => outcome.Value!, "Validity" => outcome.Validity!, "Visibility" => outcome.Visibility!, "Presentation" => outcome.Presentation!, "Pending" => "Preview pending.", _ => outcome.Code! }, cut.Markup);
            }
        });
    }

    private void AssertSharedSafetyFloor()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "repository.yaml"))) dir = dir.Parent;
        var content = JsonSerializer.Deserialize<RulesFloorPackageContent>(File.ReadAllText(Path.Combine(dir!.FullName, "conformance", "hlp.ui.rule-authoring", "safety-floor.json")), new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var requests = new List<RulesFloorRequest>();
        Task<RulesFloorResult> Author(RulesFloorRequest request) { requests.Add(request); return Task.FromResult(new RulesFloorResult(false, new RulesRefusalEnvelope("author", [new("rules.floor.lowered", "/safetyFloors/retention")]))); }
        var cut = Render<HarborlineRulesAuthoringEditor>(p => p.Add(x => x.PackageContent, content).Add(x => x.Authority, new RulesEditorAuthority(["rules:author-floor"])).Add(x => x.AuthorFloor, Author));
        Assert.Equal("3", cut.Find("[aria-label='Floor for retention']").GetAttribute("value"));
        cut.Find("[aria-label='Floor for retention']").Change("2");
        cut.FindAll("button").Single(b => b.TextContent.Trim() == "Set floor for retention").Click();
        Assert.Equal(new RulesFloorRequest("retention", "package-v1", 2), Assert.Single(requests));
        Assert.Equal("author", cut.Find("[aria-label='Refusals']").GetAttribute("data-stage"));
        Assert.Contains("author: rules.floor.lowered at /safetyFloors/retention", cut.Find("[aria-label='Refusals']").TextContent);
    }

    [Fact]
    public void Authors_producer_formula_and_table_types_from_empty()
    {
        RulesDraft? changed = null;
        var cut = RenderEditor(value => changed = value);
        cut.Find("input[aria-label='Rule literal value']").Change("ready");
        var formula = Assert.IsType<FormulaDraft>(changed!.Draft);
        Assert.Equal("ready", Assert.IsType<FormulaExpr.Literal>(formula.Expression).Value);

        cut.Find("input[aria-label='Decision table']").Change(true);
        cut.FindButton("Add column").Click();
        cut.Find("select[aria-label='Column 1 input']").Change("amount");
        cut.FindButton("Add row").Click();
        cut.Find("select[aria-label='Row 1 column-1 cell kind']").Change("Range");
        cut.Find("input[aria-label='Row 1 column-1 range lower bound']").Change("0");
        cut.Find("input[aria-label='Row 1 column-1 range upper bound']").Change("100");
        cut.Find("input[aria-label='Row 1 output']").Change("low");
        cut.Find("input[aria-label='Default output']").Change("high");
        var table = Assert.IsType<DecisionTableDraft>(changed!.Draft);
        Assert.Equal("amount", table.Columns[0].Input);
        Assert.Equal(("0", "100"), (Assert.IsType<TableCell.Range>(table.Rows[0].Cells["column-1"]).Lo, Assert.IsType<TableCell.Range>(table.Rows[0].Cells["column-1"]).Hi));
        Assert.Equal("low", table.Rows[0].Output);
        Assert.Equal("high", Assert.IsType<NoMatchPosture.Default>(table.NoMatch).Value);
    }

    [Fact]
    public void Authors_nested_ref_binary_if_and_call_nodes_that_pass_producer_admission()
    {
        RulesDraft? changed = null;
        var cut = RenderEditor(value => changed = value);
        cut.FindButton("Add declared input").Click();
        cut.Find("select[aria-label='Rule expression shape']").Change("If");
        cut.Find("select[aria-label='Rule condition left expression shape']").Change("Ref");
        cut.Find("select[aria-label='Rule then branch expression shape']").Change("Binary");
        cut.Find("select[aria-label='Rule then branch left operand expression shape']").Change("Ref");
        cut.Find("select[aria-label='Rule then branch right operand literal type']").Change("Number");
        cut.Find("input[aria-label='Rule then branch right operand literal value']").Change("1");
        cut.Find("select[aria-label='Rule else branch expression shape']").Change("Call");
        cut.Find("select[aria-label='Rule else branch formula operator']").Change("date.today");
        cut.FindButton("Remove Rule else branch argument 1").Click();

        var document = new RuleDefinitionDocument(
            new RuleDefinitionEnvelope("nested", "1.0.0", "tenant-a", "domain-package", new JsonObject { ["kind"] = "test" }, [], new(1, 0)),
            "Nested", RuleDefinitionTier.JsonLogic, changed!.Draft);
        Assert.True(RuleIntentValidator.Validate(document, RuleIntentPhase.Author).IsValid);
    }

    [Fact]
    public void Retains_or_discards_dirty_revisions_and_fences_out_of_order_responses_by_outstanding_request_id()
    {
        var changes = new List<RulesDraft>(); var requests = new List<RulesOperationRequest>();
        var initial = RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" };
        var cut = RenderEditor(changes.Add, requests.Add, initial);
        cut.Find("input[aria-label='Rule name']").Change("local");
        cut.Render(parameters => parameters.Add(component => component.Value, initial with { ExpectedRevision = "2", Name = "server" }));
        Assert.Contains("Revision changed.", cut.Markup);
        cut.FindButton("Keep edits").Click();
        Assert.Equal("local", cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
        cut.Render(parameters => parameters.Add(component => component.Value, RulesDraft.Empty with { Identity = "other-rule", ExpectedRevision = "1", Name = "other" }));
        cut.FindButton("Discard edits").Click();
        Assert.Equal("other-rule", changes[^1].Identity);

        cut.FindButton("Preview").Click(); cut.FindButton("Preview").Click();
        Assert.Equal(requests[^2].RequestId, requests[^1].RequestId);
        var request = requests[^1];
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse("wrong", request.Identity, request.ExpectedRevision, request.Generation, Outcome: new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "stale"))));
        Assert.DoesNotContain("Value: stale", cut.Markup);
        var materialization = ReadMaterialization();
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation, new("amount-rule", "2", "Published"), new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "accepted"), materialization)));
        Assert.Contains("Value: accepted", cut.Markup);
        Assert.Contains("amount-rule@fixture-v1", cut.Markup);
        Assert.Equal(("2", "Pinned", "fixture-v1"), (changes[^1].ExpectedRevision, changes[^1].VersionSelection, changes[^1].PinnedVersionId));
        Assert.Equal("fixture-v1", changes[^1].Materialization?.Bindings[0].VersionId);
    }

    [Fact]
    public void Clears_an_old_preview_when_a_clean_external_identity_replaces_the_draft()
    {
        var initial = RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" };
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, initial)
            .Add(component => component.Outcome, new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "old")));
        Assert.Contains("Value: old", cut.Markup);

        cut.Render(parameters => parameters.Add(component => component.Value, RulesDraft.Empty with { Identity = "other-rule", ExpectedRevision = "1" }));

        Assert.Contains("No preview has run.", cut.Markup);
        Assert.DoesNotContain("Value: old", cut.Markup);
    }

    [Fact]
    public void Acknowledges_a_correlated_outcome_before_allocating_the_next_intent()
    {
        var requests = new List<RulesOperationRequest>();
        var initial = RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" };
        var cut = RenderEditor(_ => { }, requests.Add, initial);
        cut.FindButton("Preview").Click();
        var first = requests[0];
        cut.Render(parameters => parameters.Add(component => component.Outcome,
            new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "ready", RequestId: first.RequestId, Identity: first.Identity, ExpectedRevision: first.ExpectedRevision, Generation: first.Generation)));
        cut.FindButton("Preview").Click();
        Assert.NotEqual(first.RequestId, requests[1].RequestId);
        Assert.Contains("Preview (sample input)", cut.Markup);
    }

    // T-712: DES-0018 rules-auth-1, -2, -5 and -6 at the Blazor editor, matching the React lane's tests.
    [Fact]
    public void Rules_auth_1_holds_exactly_the_one_action_the_author_picks_for_every_action()
    {
        var requests = new List<RulesOperationRequest>();
        var cut = RenderEditor(_ => { }, requests.Add);
        var offered = cut.FindAll("select[aria-label='Rule action'] option").Select(option => option.TextContent).ToArray();
        Assert.Equal(new[] { "Visibility", "Required", "ReadOnly", "Validate", "Compute", "Presentation", "Options" }.Order(), offered.Order());
        foreach (var action in offered)
        {
            cut.Find("select[aria-label='Rule action']").Change(action);
            cut.FindButton("Publish").Click();
            Assert.Equal(action, requests[^1].Draft.Draft.OutputType.ToString());
            Assert.Equal(action, cut.Find("select[aria-label='Rule action']").GetAttribute("value"));
        }
    }

    [Fact]
    public void Rules_auth_2_shares_one_guided_editor_across_accept_when_default_value_and_rule()
    {
        foreach (var (site, label) in new[] { ("accept-when", "Accept when"), ("default", "Default value"), ("rule", "Rule") })
        {
            FormulaExpr? changed = null;
            var cut = Render<HarborlineGuidedExpressionEditor>(parameters => parameters
                .Add(component => component.Site, site)
                .Add(component => component.Value, new FormulaExpr.Call("cat", [new FormulaExpr.Literal("A", ColumnValueType.Text)]))
                .Add(component => component.Contract, Contracts[0])
                .Add(component => component.ValueChanged, EventCallback.Factory.Create<FormulaExpr>(this, value => changed = value)));
            cut.Find($"input[aria-label='{label} argument 1 literal value']").Change("B");
            Assert.Equal("B", Assert.IsType<FormulaExpr.Literal>(Assert.IsType<FormulaExpr.Call>(changed).Args[0]).Value);
        }
    }

    [Fact]
    public void Rules_auth_3_carries_every_reference_form_through_producer_admission_and_receives_the_lowered_reference()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture()));
        var forms = fixture.RootElement.GetProperty("referenceForms");
        RulesExpressionContract[] contracts = [new("rule", "typed value", "preview", [.. forms.GetProperty("palette").EnumerateArray().Select(item =>
            new RulesPaletteItem(item.GetProperty("id").GetString()!, item.GetProperty("label").GetString()!, Enum.Parse<ColumnValueType>(item.GetProperty("valueType").GetString()!)))])];
        foreach (var item in forms.GetProperty("cases").EnumerateArray())
        {
            var id = item.GetProperty("id").GetString()!;
            var reference = item.GetProperty("ref").GetString()!;
            var requests = new List<RulesOperationRequest>();
            var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
                .Add(component => component.Value, RulesDraft.Empty)
                .Add(component => component.ExpressionContracts, contracts)
                .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
            cut.Find("select[aria-label='Rule action']").Change(item.GetProperty("action").GetString()!);
            cut.Find("select[aria-label='Rule scope']").Change(item.GetProperty("scope").GetString()!);
            cut.Find("input[aria-label='Target']").Change(item.GetProperty("scopeTarget").GetString()!);
            // Producer admission refuses an undeclared reference, so the author declares it first.
            cut.FindButton("Add declared input").Click();
            cut.Find("select[aria-label='Input 1 reference']").Change(reference);
            cut.Find("select[aria-label='Rule expression shape']").Change("Ref");
            cut.Find("select[aria-label='Rule reference']").Change(reference);
            cut.FindButton("Publish").Click();

            var draft = requests[^1].Draft.Draft;
            Assert.Equal(reference, Assert.IsType<FormulaExpr.Ref>(Assert.IsType<FormulaDraft>(draft).Expression).Name);
            var admitted = RuleIntentValidator.Validate(new RuleDefinitionDocument(
                new RuleDefinitionEnvelope(id, "1.0.0", "tenant-a", "domain-package", new JsonObject { ["kind"] = "test" }, [], new(1, 0)),
                id, RuleDefinitionTier.JsonLogic, draft), RuleIntentPhase.Author);
            Assert.True(admitted.IsValid, $"{id}: {string.Join(", ", admitted.Diagnostics.Select(diagnostic => diagnostic.Code))}");
            Assert.True(JsonNode.DeepEquals(JsonNode.Parse(item.GetProperty("lowered").GetRawText()), admitted.Lowered), $"{id}: lowered {admitted.Lowered?.ToJsonString()}");
        }
    }

    [Fact(DisplayName = "rules-auth-20, rules-auth-3: the Blazor lane authors every fixture reference form from the palette generated from the register and Records fields")]
    public void Generated_palette_carries_every_reference_form_through_the_Blazor_editor()
    {
        var records = new RecordFieldSet(
            [new("total", "total", ColumnValueType.Number), new("x", "x", ColumnValueType.Number), new("z", "z", ColumnValueType.Number), new("f", "f", ColumnValueType.Number, Section: "s")],
            [new("lines", [new("y", "y", ColumnValueType.Number), new("amount", "amount", ColumnValueType.Number)])]);
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture()));
        foreach (var item in fixture.RootElement.GetProperty("referenceForms").GetProperty("cases").EnumerateArray())
        {
            var id = item.GetProperty("id").GetString()!;
            var reference = item.GetProperty("ref").GetString()!;
            var generated = RulesPaletteGenerator.Generate(records, Enum.Parse<RuleScope>(item.GetProperty("scope").GetString()!), item.GetProperty("scopeTarget").GetString()!);
            RulesExpressionContract[] contracts = [new("rule", "typed value", "preview", RulesPaletteItem.From(generated))];
            var requests = new List<RulesOperationRequest>();
            var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
                .Add(component => component.Value, RulesDraft.Empty)
                .Add(component => component.ExpressionContracts, contracts)
                .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
            cut.Find("select[aria-label='Rule action']").Change(item.GetProperty("action").GetString()!);
            cut.Find("select[aria-label='Rule scope']").Change(item.GetProperty("scope").GetString()!);
            cut.Find("input[aria-label='Target']").Change(item.GetProperty("scopeTarget").GetString()!);
            cut.FindButton("Add declared input").Click();
            Assert.Contains(reference, cut.FindAll("select[aria-label='Input 1 reference'] option").Select(option => option.GetAttribute("value")));
            cut.Find("select[aria-label='Input 1 reference']").Change(reference);
            cut.Find("select[aria-label='Rule expression shape']").Change("Ref");
            cut.Find("select[aria-label='Rule reference']").Change(reference);
            cut.FindButton("Publish").Click();

            var draft = requests[^1].Draft.Draft;
            var admitted = RuleIntentValidator.Validate(new RuleDefinitionDocument(
                new RuleDefinitionEnvelope(id, "1.0.0", "tenant-a", "domain-package", new JsonObject { ["kind"] = "test" }, [], new(1, 0)),
                id, RuleDefinitionTier.JsonLogic, draft), RuleIntentPhase.Author);
            Assert.True(admitted.IsValid, $"{id}: {string.Join(", ", admitted.Diagnostics.Select(diagnostic => diagnostic.Code))}");
            Assert.True(JsonNode.DeepEquals(JsonNode.Parse(item.GetProperty("lowered").GetRawText()), admitted.Lowered), $"{id}: lowered {admitted.Lowered?.ToJsonString()}");
        }
    }

    [Fact(DisplayName = "rules-auth-20, rules-eng-27: the Blazor call-operator choices are the register's authorable built-ins")]
    public void Blazor_operator_choices_are_the_register()
    {
        var cut = RenderEditor(_ => { }, _ => { });
        cut.Find("select[aria-label='Rule expression shape']").Change("Call");
        Assert.Equal(FormulaCallOps.All, cut.FindAll("select[aria-label='Rule formula operator'] option").Select(option => option.TextContent).ToArray());
    }

    [Fact]
    public void Rules_auth_5_offers_exactly_first_match_and_priority_and_round_trips_the_choice()
    {
        var requests = new List<RulesOperationRequest>();
        var cut = RenderEditor(_ => { }, requests.Add);
        cut.Find("input[aria-label='Decision table']").Change(true);
        // Fails if a third policy becomes selectable.
        Assert.Equal(["FirstMatch", "Priority"], cut.FindAll("select[aria-label='Hit policy'] option").Select(option => option.TextContent).ToArray());
        foreach (var policy in new[] { HitPolicy.Priority, HitPolicy.FirstMatch })
        {
            cut.Find("select[aria-label='Hit policy']").Change(policy.ToString());
            cut.FindButton("Publish").Click();
            Assert.Equal(policy, Assert.IsType<DecisionTableDraft>(requests[^1].Draft.Draft).HitPolicy);
        }
    }

    [Fact]
    public void Rules_auth_6_authors_an_explicit_default_or_a_real_any_catch_all_row()
    {
        RulesDraft? changed = null;
        var cut = RenderEditor(value => changed = value);
        cut.Find("input[aria-label='Decision table']").Change(true);
        cut.FindButton("Add column").Click();
        cut.FindButton("Add row").Click();
        cut.Find("input[aria-label='Default output']").Change("fallback");
        Assert.Equal("fallback", Assert.IsType<NoMatchPosture.Default>(Assert.IsType<DecisionTableDraft>(changed!.Draft).NoMatch).Value);
        cut.FindButton("Add catch-all row").Click();
        var table = Assert.IsType<DecisionTableDraft>(changed!.Draft);
        Assert.IsType<NoMatchPosture.CatchAll>(table.NoMatch);
        Assert.IsType<TableCell.Any>(table.Rows[^1].Cells["column-1"]);
        Assert.NotNull(cut.Find("tr[data-catch-all]"));
    }

    // T-740 part 1: DES-0018 §6 authority and producer refusals at the editor, from the fixture shared with the React lane.
    [Fact]
    public void deny_all_authority_renders_zero_enabled_publish_controls()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("rules-editor-authority-fixtures.json")));
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, ReadAuthority(fixture.RootElement.GetProperty("denyAll")))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));

        Assert.True(cut.Find("form").HasAttribute("data-read-only"));
        var lifecycle = cut.FindAll("[aria-label='Rule lifecycle'] button");
        Assert.Equal(["Save draft", "Preview", "Publish", "Archive"], lifecycle.Select(button => button.TextContent).ToArray());
        Assert.DoesNotContain(lifecycle, button => !button.HasAttribute("disabled"));
        // Every control sits inside the disabled fieldset, so none of them is editable.
        Assert.All(cut.FindAll("input, select, button"), control => Assert.True(control.HasAttribute("disabled") || control.Closest("fieldset[disabled]") is not null, control.OuterHtml));
        cut.FindButton("Publish").Click();
        Assert.Empty(requests);
    }

    [Fact]
    public void three_refusal_payload_renders_exactly_its_code_pointer_refusals()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("rules-editor-authority-fixtures.json")));
        var item = fixture.RootElement.GetProperty("threeRefusals");
        var refusals = item.GetProperty("refusals").EnumerateArray().Select(refusal => new RulesRefusal(refusal.GetProperty("code").GetString()!, refusal.GetProperty("pointer").GetString()!)).ToArray();
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, ReadAuthority(item))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        Assert.Empty(cut.FindAll("ul[aria-label='Refusals']"));

        cut.FindButton("Save draft").Click();
        var request = Assert.Single(requests);
        Assert.Equal(item.GetProperty("operation").GetString(), request.Operation);
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation, Refusal: new RulesRefusalEnvelope("author", refusals))));

        Assert.Equal(3, refusals.Length);
        var rendered = cut.FindAll("ul[aria-label='Refusals'] li");
        Assert.Equal(
            refusals.Select(refusal => ((string?)refusal.Code, (string?)refusal.Pointer, $"author: {refusal.Code} at {refusal.Pointer}")).ToArray(),
            rendered.Select(entry => (entry.GetAttribute("data-code"), entry.GetAttribute("data-pointer"), entry.TextContent)).ToArray());
    }

    [Fact]
    public void host_echo_of_an_accepted_revision_keeps_the_response_refusals_and_outcome()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("rules-editor-authority-fixtures.json")));
        var item = fixture.RootElement.GetProperty("threeRefusals");
        var refusals = item.GetProperty("refusals").EnumerateArray().Select(refusal => new RulesRefusal(refusal.GetProperty("code").GetString()!, refusal.GetProperty("pointer").GetString()!)).ToArray();
        var changes = new List<RulesDraft>(); var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, ReadAuthority(item))
            .Add(component => component.ValueChanged, EventCallback.Factory.Create<RulesDraft>(this, changes.Add))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        cut.FindButton("Save draft").Click();
        var request = Assert.Single(requests);
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation, new("amount-rule", "2", "Draft"), new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "kept"), Refusal: new RulesRefusalEnvelope("author", refusals))));

        // The host binds Value to what ValueChanged reported, as @bind-Value does.
        cut.Render(parameters => parameters.Add(component => component.Value, changes[^1]));

        Assert.Equal(3, cut.FindAll("ul[aria-label='Refusals'] li").Count);
        Assert.Contains("Value: kept", cut.Markup);
        Assert.DoesNotContain("Revision changed.", cut.Markup);
    }

    [Fact]
    public void each_partial_grant_enables_exactly_its_lifecycle_controls()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(FindFixture("rules-editor-authority-fixtures.json")));
        foreach (var item in fixture.RootElement.GetProperty("grantCases").EnumerateArray())
        {
            string[] granted = [.. item.GetProperty("granted").EnumerateArray().Select(permission => permission.GetString()!)];
            var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
                .Add(component => component.Value, RulesDraft.Empty)
                .Add(component => component.ExpressionContracts, Contracts)
                .Add(component => component.Authority, new RulesEditorAuthority(granted)));
            var enabled = cut.FindAll("[aria-label='Rule lifecycle'] button").Where(button => !button.HasAttribute("disabled")).Select(button => button.TextContent).ToArray();
            Assert.True(item.GetProperty("enabled").EnumerateArray().Select(name => name.GetString()!).SequenceEqual(enabled), $"{string.Join(",", granted)}: {string.Join(",", enabled)}");
        }
    }

    // T-740 authority-and-refusal completion: DES-0014 C3, A5, A6 and A9, from the fixture shared with the React lane.
    [Fact]
    public void one_admitted_publish_control_publishes_exactly_once()
    {
        using var fixture = SliceFixture();
        var item = fixture.RootElement.GetProperty("publishOnce");
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, Granted(item))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        var live = cut.FindAll("[aria-label='Rule lifecycle'] button").Where(button => !button.HasAttribute("disabled")).Select(button => button.TextContent).ToArray();
        Assert.Equal(Strings(item, "enabled"), live);

        cut.FindButton(live[0]).Click();
        Assert.Equal([item.GetProperty("operation").GetString()!], requests.Select(request => request.Operation).ToArray());
        // Repeating the act on the same snapshot re-sends the same intent, so the producer publishes once.
        cut.FindButton(live[0]).Click();
        Assert.Equal([(item.GetProperty("operation").GetString(), requests[0].RequestId), (item.GetProperty("operation").GetString(), requests[0].RequestId)], requests.Select(request => ((string?)request.Operation, request.RequestId)).ToArray());
    }

    [Fact]
    public void a5_stage_bearing_refusal_renders_its_stage_and_definition_link()
    {
        using var fixture = SliceFixture();
        var item = fixture.RootElement.GetProperty("stageBearing");
        var envelope = item.GetProperty("refusal");
        var refusal = new RulesRefusalEnvelope(envelope.GetProperty("stage").GetString()!, [.. envelope.GetProperty("refusals").EnumerateArray().Select(entry => new RulesRefusal(entry.GetProperty("code").GetString()!, entry.GetProperty("pointer").GetString()!, Read(entry, "target")))]);
        var linked = new List<string>();
        RenderFragment<string> definitionLink = target => builder => { linked.Add(target); builder.OpenElement(0, "a"); builder.AddAttribute(1, "href", "#definition"); builder.AddContent(2, target); builder.CloseElement(); };
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, Granted(item))
            .Add(component => component.DefinitionLink, definitionLink)
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        cut.FindButton("Publish").Click();
        var request = Assert.Single(requests);
        Assert.Equal(item.GetProperty("operation").GetString(), request.Operation);
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation, Refusal: refusal)));

        var list = cut.Find("ul[aria-label='Refusals']");
        Assert.Equal(envelope.GetProperty("stage").GetString(), list.GetAttribute("data-stage"));
        var expected = item.GetProperty("expected").EnumerateArray().Select(entry => { var target = Read(entry, "definitionTarget"); var text = entry.GetProperty("text").GetString()!; return (code: Read(entry, "code"), pointer: Read(entry, "pointer"), target, text: target is null ? text : $"{text} {target}", link: target); }).ToArray();
        Assert.Equal(expected, list.QuerySelectorAll("li").Select(entry => (entry.GetAttribute("data-code"), entry.GetAttribute("data-pointer"), entry.GetAttribute("data-target"), entry.TextContent, entry.QuerySelector("a")?.TextContent)).ToArray());
        // An omitted target asks the host for no definition, so nothing hidden is fetched (DES-0014 C3).
        Assert.Equal(expected.Where(entry => entry.target is not null).Select(entry => entry.target!).ToArray(), linked.Distinct().ToArray());
    }

    [Fact]
    public void an_empty_refusal_envelope_renders_no_refusal_list()
    {
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "amount-rule", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        cut.FindButton("Publish").Click();
        var request = Assert.Single(requests);
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation, Refusal: new RulesRefusalEnvelope("publish", []))));
        Assert.Empty(cut.FindAll("ul[aria-label='Refusals']"));
    }

    [Fact]
    public void a6_deny_all_authority_with_full_rule_data_renders_read_only_with_no_live_control()
    {
        using var fixture = SliceFixture();
        var item = fixture.RootElement.GetProperty("adversarial");
        var loaded = item.GetProperty("loaded");
        var requests = new List<RulesOperationRequest>(); var catalogues = new List<RulesRuleCatalogue>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, AdversarialRule(item))
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.Authority, Granted(item))
            .Add(component => component.FieldBindings, [AdversarialField(item)])
            .Add(component => component.Catalogue, AdversarialCatalogue(item))
            .Add(component => component.CatalogueChanged, EventCallback.Factory.Create<RulesRuleCatalogue>(this, catalogues.Add))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));

        Assert.True(cut.Find("form").HasAttribute("data-read-only"));
        // The full rule data still renders.
        Assert.Equal(Read(loaded, "name"), cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
        Assert.Equal(Read(loaded, "scopeTarget"), cut.Find("input[aria-label='Target']").GetAttribute("value"));
        Assert.Equal(Read(loaded, "outputType"), cut.Find("select[aria-label='Rule action']").GetAttribute("value"));
        Assert.Equal(Read(loaded, "identity"), cut.Find("output[aria-label='Rule identity']").TextContent);
        Assert.Equal(Read(loaded, "expectedRevision"), cut.Find("output[aria-label='Expected revision']").TextContent);
        cut.FindButton($"Edit {Read(item.GetProperty("catalogue")[2], "name")}");
        var controls = cut.FindAll("input, select, textarea, button");
        Assert.True(controls.Count > item.GetProperty("catalogue").GetArrayLength() + 4, controls.Count.ToString());
        Assert.All(controls, control => Assert.True(control.HasAttribute("disabled") || control.Closest("fieldset[disabled]") is not null, control.OuterHtml));
        cut.FindButton("Publish").Click();
        Assert.Empty(requests);
        Assert.Empty(catalogues);
    }

    [Fact]
    public void a9_returned_catalogue_renders_every_rule_without_client_filtering()
    {
        using var fixture = SliceFixture();
        var item = fixture.RootElement.GetProperty("adversarial");
        var expected = item.GetProperty("catalogue").EnumerateArray().Select(rule => (Read(rule, "identity"), Read(rule, "name"))).ToArray();
        foreach (var granted in new[] { Granted(item), Granted(fixture.RootElement.GetProperty("stageBearing")) })
        {
            var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
                .Add(component => component.Value, AdversarialRule(item))
                .Add(component => component.ExpressionContracts, Contracts)
                .Add(component => component.Authority, granted)
                .Add(component => component.FieldBindings, [AdversarialField(item)])
                .Add(component => component.Catalogue, AdversarialCatalogue(item))
                .Add(component => component.CatalogueChanged, EventCallback.Factory.Create<RulesRuleCatalogue>(this, _ => { })));
            var listed = cut.Find("ul[aria-label='Rule catalogue']").QuerySelectorAll("li").Select(entry => (entry.GetAttribute("data-rule-id"), (string?)entry.ChildNodes[0].TextContent)).ToArray();
            Assert.True(expected.SequenceEqual(listed), $"{string.Join(",", granted.Granted)}: {string.Join(",", listed)}");
        }
    }

    [Fact(DisplayName = "rules-auth-16: the Blazor field-property checkbox writes and clears an ordinary editable rule in the shared catalogue")]
    public void Field_property_checkbox_writes_and_clears_an_ordinary_editable_rule_in_the_shared_catalogue()
    {
        var catalogues = new List<RulesRuleCatalogue>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([]))
            .Add(component => component.CatalogueChanged, EventCallback.Factory.Create<RulesRuleCatalogue>(this, catalogues.Add)));

        cut.Find("input[aria-label='Amount is required']").Change(true);
        var created = Assert.Single(catalogues[^1].Rules);
        Assert.Equal(("field.amount.required", "Amount Required", RuleScope.Field, "amount", RuleActionKind.Required), (created.Identity, created.Name, created.Draft.Scope, created.Draft.ScopeTarget, created.Draft.OutputType));
        cut.Render(parameters => parameters.Add(component => component.Catalogue, catalogues[^1]));
        Assert.Contains("Amount Required", cut.Find("ul[aria-label='Rule catalogue']").TextContent);
        cut.FindButton("Edit Amount Required").Click();
        Assert.Equal("amount", cut.Find("input[aria-label='Target']").GetAttribute("value"));
        Assert.Equal("Required", cut.Find("select[aria-label='Rule action']").GetAttribute("value"));

        cut.Find("input[aria-label='Amount is required']").Change(false);
        Assert.Empty(catalogues[^1].Rules);
    }

    [Fact(DisplayName = "rules-auth-16: the Blazor field-property checkbox is disabled without a CatalogueChanged callback and persists with one")]
    public void Field_property_checkbox_is_disabled_without_a_catalogue_change_callback()
    {
        var readOnly = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([])));
        Assert.True(readOnly.Find("input[aria-label='Amount is required']").HasAttribute("disabled"));

        var catalogues = new List<RulesRuleCatalogue>();
        var editable = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([]))
            .Add(component => component.CatalogueChanged, EventCallback.Factory.Create<RulesRuleCatalogue>(this, catalogues.Add)));
        var checkbox = editable.Find("input[aria-label='Amount is required']");
        Assert.False(checkbox.HasAttribute("disabled"));
        checkbox.Change(true);
        Assert.Equal("field.amount.required", Assert.Single(catalogues[^1].Rules).Identity);
    }

    [Fact(DisplayName = "rules-auth-16: opening one Blazor catalogue rule after another with no edits asks nothing")]
    public void Opening_catalogue_rules_without_edits_neither_confirms_nor_reports_a_revision_change()
    {
        var changes = new List<RulesDraft>();
        RulesDraft Rule(string id, string name) => RulesDraft.Empty with { Identity = id, ExpectedRevision = "1", Name = name };
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([Rule("rule-a", "Rule A"), Rule("rule-b", "Rule B")]))
            .Add(component => component.ValueChanged, EventCallback.Factory.Create<RulesDraft>(this, changes.Add)));

        cut.FindButton("Edit Rule A").Click();
        cut.Render(parameters => parameters.Add(component => component.Value, changes[^1]));
        cut.FindButton("Edit Rule B").Click();
        cut.Render(parameters => parameters.Add(component => component.Value, changes[^1]));

        Assert.Empty(cut.FindAll("aside[role='alert']"));
        Assert.Equal("Rule B", cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
    }

    [Fact(DisplayName = "rules-auth-16: discarding a previewed Blazor draft for a catalogue rule leaves no stale preview or refusals")]
    public void Discarding_a_previewed_draft_for_a_catalogue_rule_clears_the_stale_preview()
    {
        var requests = new List<RulesOperationRequest>();
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty with { Identity = "rule-a", ExpectedRevision = "1" })
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([RulesDraft.Empty with { Identity = "rule-b", ExpectedRevision = "1", Name = "Rule B" }]))
            .Add(component => component.OperationRequested, EventCallback.Factory.Create<RulesOperationRequest>(this, requests.Add)));
        cut.Find("input[aria-label='Rule name']").Change("local");
        cut.FindButton("Preview").Click();
        var request = requests[^1];
        cut.Render(parameters => parameters.Add(component => component.Response, new RulesOperationResponse(request.RequestId, request.Identity, request.ExpectedRevision, request.Generation,
            Outcome: new RulesOutcome("Value", "sample", "2026-06-30T00:00:00.0000000Z", Value: "stale"), Refusal: new RulesRefusalEnvelope("author", [new RulesRefusal("rules.stale", "/draft")]))));
        Assert.Contains("Value: stale", cut.Markup);
        Assert.Equal("author", cut.Find("ul[aria-label='Refusals']").GetAttribute("data-stage"));

        cut.FindButton("Edit Rule B").Click();
        cut.FindButton("Discard edits").Click();

        Assert.DoesNotContain("Value: stale", cut.Markup);
        Assert.Empty(cut.FindAll("ul[aria-label='Refusals']"));
    }

    [Fact(DisplayName = "rules-auth-16: editing a Blazor catalogue rule over a dirty draft keeps the draft on Keep edits and replaces it on Discard edits")]
    public void Editing_a_catalogue_rule_over_a_dirty_draft_asks_before_replacing_it()
    {
        var rule = RulesDraft.Empty with { Identity = "field.amount.required", Name = "Amount Required", Draft = RulesDraft.Empty.Draft with { ScopeTarget = "amount" } };
        var cut = Render<HarborlineRulesAuthoringEditor>(parameters => parameters
            .Add(component => component.Value, RulesDraft.Empty)
            .Add(component => component.ExpressionContracts, Contracts)
            .Add(component => component.FieldBindings, [new RulesFieldBinding("amount", "Amount")])
            .Add(component => component.Catalogue, new RulesRuleCatalogue([rule])));
        cut.Find("input[aria-label='Rule name']").Change("local");

        cut.FindButton("Edit Amount Required").Click();
        Assert.Contains("Editing Amount Required replaces unsaved edits.", cut.Find("aside[role='alert']").TextContent);
        cut.FindButton("Keep edits").Click();
        Assert.Equal("local", cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
        Assert.Empty(cut.FindAll("aside[role='alert']"));

        cut.FindButton("Edit Amount Required").Click();
        cut.FindButton("Discard edits").Click();
        Assert.Equal("Amount Required", cut.Find("input[aria-label='Rule name']").GetAttribute("value"));
        Assert.Equal("amount", cut.Find("input[aria-label='Target']").GetAttribute("value"));
    }

    private static JsonDocument SliceFixture() => JsonDocument.Parse(File.ReadAllText(FindFixture("authority-and-refusal.json", "hlp.ui.rule-authoring")));
    private static RulesEditorAuthority Granted(JsonElement item) => new(Strings(item, "granted"));
    private static string[] Strings(JsonElement item, string name) => [.. item.GetProperty(name).EnumerateArray().Select(value => value.GetString()!)];
    private static RulesFieldBinding AdversarialField(JsonElement item) => new(Read(item.GetProperty("field"), "key")!, Read(item.GetProperty("field"), "label")!);
    private static RulesDraft AdversarialRule(JsonElement item)
    {
        var loaded = item.GetProperty("loaded"); var input = Read(loaded, "inputRef")!;
        return RulesDraft.Empty with { Identity = Read(loaded, "identity")!, ExpectedRevision = Read(loaded, "expectedRevision")!, Name = Read(loaded, "name")!, Draft = new FormulaDraft { Scope = RuleScope.Field, ScopeTarget = Read(loaded, "scopeTarget")!, OutputType = Enum.Parse<RuleActionKind>(Read(loaded, "outputType")!), Inputs = [new(input, input, ColumnValueType.Number)], Expression = new FormulaExpr.Ref(input) } };
    }
    private static RulesRuleCatalogue AdversarialCatalogue(JsonElement item) => new([.. item.GetProperty("catalogue").EnumerateArray().Select(rule => Read(rule, "identity") == Read(item.GetProperty("loaded"), "identity") ? AdversarialRule(item) : RulesDraft.Empty with { Identity = Read(rule, "identity")!, ExpectedRevision = Read(rule, "expectedRevision")!, Name = Read(rule, "name")! })]);
    private static RulesEditorAuthority ReadAuthority(JsonElement item) => new([.. item.GetProperty("authority").GetProperty("granted").EnumerateArray().Select(permission => permission.GetString()!)]);

    private static readonly RulesExpressionContract[] Contracts = [new("rule", "typed value", "preview", [new("amount", "Amount", ColumnValueType.Number)])];
    private IRenderedComponent<HarborlineRulesAuthoringEditor> RenderEditor(Action<RulesDraft> changed, Action<RulesOperationRequest>? requested = null, RulesDraft? value = null) => Render<HarborlineRulesAuthoringEditor>(parameters => parameters
        .Add(component => component.Value, value ?? RulesDraft.Empty)
        .Add(component => component.ExpressionContracts, Contracts)
        .Add(component => component.ValueChanged, EventCallback.Factory.Create(this, changed))
        .Add(component => component.OperationRequested, EventCallback.Factory.Create(this, requested ?? (_ => { }))));
    private static string? Read(JsonElement element, string name) => element.TryGetProperty(name, out var value) ? value.GetString() : null;
    private static RulesMaterialization ReadMaterialization()
    {
        using var document = JsonDocument.Parse(File.ReadAllText(FindFixture()));
        var value = document.RootElement.GetProperty("lifecycle").GetProperty("responses")[4].GetProperty("materialization");
        return JsonSerializer.Deserialize<RulesMaterialization>(value, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
    }
    private static string FindFixture(string name = "rules-editor-contract-fixtures.json", string module = "hlp.blocks.builder-definitions")
    {
        for (var directory = new DirectoryInfo(Directory.GetCurrentDirectory()); directory is not null; directory = directory.Parent)
        {
            var candidate = Path.Combine(directory.FullName, "conformance", module, name);
            if (File.Exists(candidate)) return candidate;
        }
        throw new FileNotFoundException($"{name} was not found from the test working directory.");
    }
}

internal static class RulesAuthoringTestExtensions
{
    internal static AngleSharp.Dom.IElement FindButton(this IRenderedComponent<HarborlineRulesAuthoringEditor> cut, string text) => cut.FindAll("button").Single(button => button.TextContent == text);
}
