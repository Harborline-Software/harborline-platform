using System.Text.Json;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Forms;
using Harborline.UIAdapters.Blazor.Components.Layout;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

/// <summary>T-1317 G1: the capture-surface host, against the same session fixture as the React lane.</summary>
public sealed class CaptureSurfaceTests : BunitContext
{
    private static readonly JsonElement Session = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepositoryRoot(), "_shared", "layout", "capture-surface-session.json"))).RootElement;
    private static readonly CaptureDraft Loaded = Draft(Session.GetProperty("loaded"));
    private static readonly CaptureDraft Incoming = Draft(Session.GetProperty("incoming"));
    private static readonly string LocalName = Session.GetProperty("localName").GetString()!;

    public CaptureSurfaceTests()
    {
        JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/schema-form.js").Mode = JSRuntimeMode.Loose;
    }

    [Fact]
    public async Task SuccessfulSubmitAllowsReplacement()
    {
        var cut = Render<HarborlineCaptureSurface>(parameters => parameters
            .Add(x => x.View, View()).Add(x => x.Draft, Loaded).Add(x => x.Binding, CaptureBinding.Definition)
            .Add(x => x.Submit, (CaptureChange _) => ValueTask.FromResult<CaptureSubmitOutcome?>(new("accepted"))));
        cut.Find("input[name='name']").Input(LocalName);
        await cut.Find("form").SubmitAsync();
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming));
        Assert.Empty(cut.FindAll("[role=alert]"));
        Assert.Equal("Renamed elsewhere", NameValue(cut));
    }

    [Fact]
    public async Task RefusedSubmitKeepsEdits()
    {
        var cut = Render<HarborlineCaptureSurface>(parameters => parameters
            .Add(x => x.View, View()).Add(x => x.Draft, Loaded).Add(x => x.Binding, CaptureBinding.Definition)
            .Add(x => x.Submit, (CaptureChange _) => ValueTask.FromResult<CaptureSubmitOutcome?>(new("refused", new(false, [])))));
        cut.Find("input[name='name']").Input(LocalName);
        await cut.Find("form").SubmitAsync();
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming));
        Assert.Single(cut.FindAll(".hl-capture-surface__held"));
        Assert.Equal(LocalName, NameValue(cut));
    }

    [Fact(DisplayName = "capture-surface.clean-replace: a new revision replaces a clean surface silently and advances the generation")]
    public void CleanReplace()
    {
        var cut = Surface(Loaded, CaptureBinding.Definition);
        Assert.Equal("0", Generation(cut));
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming));
        Assert.Equal("Renamed elsewhere", NameValue(cut));
        Assert.Empty(cut.FindAll("[role=alert]"));
        Assert.Equal("1", Generation(cut));
    }

    [Fact(DisplayName = "capture-surface.held-replacement: dirty definition edits hold a new revision behind Keep or Discard and are never overwritten")]
    public void HeldReplacement()
    {
        var changes = new List<CaptureChange>();
        var cut = Surface(Loaded, CaptureBinding.Definition, onChange: changes.Add);
        cut.Find("input[name='name']").Input(LocalName);
        var edited = changes[^1];
        Assert.Equal((Loaded.Identity, "9007199254740993", 1, LocalName), (edited.Identity, edited.Revision, edited.Generation, edited.Values["name"]));
        Assert.Same(Loaded.Values["kept"], edited.Values["kept"]);

        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming));
        Assert.Single(cut.FindAll("[role=alert]"));
        Assert.Equal(LocalName, NameValue(cut));
        Assert.True(Button(cut, "Preview").HasAttribute("disabled"));
        Button(cut, "Keep edits").Click();
        Assert.Empty(cut.FindAll("[role=alert]"));
        Assert.Equal(LocalName, NameValue(cut));
        Assert.Equal("1", Generation(cut));

        // A kept revision offered again does not re-prompt.
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming with { }));
        Assert.Empty(cut.FindAll("[role=alert]"));
        var newer = Incoming with { Revision = "9007199254740995" };
        cut.Render(parameters => parameters.Add(x => x.Draft, newer));
        Button(cut, "Discard edits").Click();
        Assert.Equal("Renamed elsewhere", NameValue(cut));
        var discarded = changes[^1];
        Assert.Equal((Loaded.Identity, "9007199254740995", 2), (discarded.Identity, discarded.Revision, discarded.Generation));
        Assert.Same(Incoming.Values, discarded.Values);
    }

    [Fact]
    public void HeldReplacementKeepsHiddenIntentHidden()
    {
        var states = new Dictionary<string, SchemaFormActionState> { ["preview"] = SchemaFormActionState.Hidden };
        var cut = Render<HarborlineCaptureSurface>(p => p.Add(x => x.View, View()).Add(x => x.Draft, Loaded)
            .Add(x => x.Binding, CaptureBinding.Definition).Add(x => x.ActionState, states));
        cut.Find("input[name='name']").Input(LocalName);
        Assert.DoesNotContain(cut.FindAll("button"), button => button.TextContent.Trim() == "Preview");
        cut.Render(p => p.Add(x => x.Draft, Incoming));
        Assert.Single(cut.FindAll("[role=alert]"));
        Assert.DoesNotContain(cut.FindAll("button"), button => button.TextContent.Trim() == "Preview");
    }

    [Fact]
    public void LoadedRevisionClearsStaleHold()
    {
        var cut = Surface(Loaded, CaptureBinding.Definition);
        cut.Find("input[name='name']").Input(LocalName);
        cut.Render(p => p.Add(x => x.Draft, Incoming));
        Assert.Single(cut.FindAll("[role=alert]"));
        cut.Render(p => p.Add(x => x.Draft, Loaded with { }));
        Assert.Empty(cut.FindAll("[role=alert]"));
        Assert.Equal(LocalName, NameValue(cut));
        Assert.False(Button(cut, "Preview").HasAttribute("disabled"));
    }

    [Fact]
    public void ForwardsRuleGraphToForm()
    {
        var graph = new HideNameGraph();
        var cut = Render<HarborlineCaptureSurface>(p => p.Add(x => x.View, View()).Add(x => x.Draft, Loaded).Add(x => x.RuleGraph, graph));
        Assert.Empty(cut.FindAll("input[name='name']"));
    }

    private sealed class HideNameGraph : ISchemaFormRuleGraph
    {
        public SchemaFormRuleEvaluation EvaluateInstance(SchemaFormRuleInstance instance) => new()
        {
            Visibility = new Dictionary<string, SchemaFormVisibility> { ["field:name"] = new(false) },
        };
    }

    [Fact(DisplayName = "capture-surface.record-binding: dirty record edits keep the local values without a prompt")]
    public void RecordBinding()
    {
        var cut = Surface(Loaded, CaptureBinding.Record);
        cut.Find("input[name='name']").Input(LocalName);
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming));
        Assert.Empty(cut.FindAll("[role=alert]"));
        Assert.Equal(LocalName, NameValue(cut));
    }

    [Fact(DisplayName = "capture-surface.generation-fence: refusals show only for the current identity, revision and generation")]
    public void GenerationFence()
    {
        var refusal = Session.GetProperty("refusal");
        var result = new SchemaFormValidationResult(false, [new(refusal.GetProperty("jsonPointer").GetString()!, refusal.GetProperty("message").GetString()!)]);
        var cut = Surface(Loaded, CaptureBinding.Definition);
        cut.Find("input[name='name']").Input(LocalName);
        cut.Render(parameters => parameters.Add(x => x.Validation, new CaptureValidation(Loaded.Identity, Loaded.Revision, 0, result)));
        Assert.Empty(cut.FindAll("#name-error"));
        cut.Render(parameters => parameters.Add(x => x.Validation, new CaptureValidation(Loaded.Identity, "9007199254740994", 1, result)));
        Assert.Empty(cut.FindAll("#name-error"));
        cut.Render(parameters => parameters.Add(x => x.Validation, new CaptureValidation(Loaded.Identity, "9007199254740993", 1, result)));
        Assert.Equal("That name is already used.", cut.Find("#name-error").TextContent);
    }

    [Fact(DisplayName = "capture-surface.revision-byte-exact: submit and intents carry the revision as given, never in the candidate; a non-canonical revision is refused")]
    public void RevisionByteExact()
    {
        var submits = new List<CaptureChange>();
        var intents = new List<CaptureIntent>();
        var cut = Render<HarborlineCaptureSurface>(parameters => parameters
            .Add(x => x.View, View()).Add(x => x.Draft, Loaded).Add(x => x.Binding, CaptureBinding.Definition)
            .Add(x => x.OnSubmit, change => submits.Add(change)).Add(x => x.OnIntent, intent => intents.Add(intent)));
        Button(cut, "Preview").Click();
        cut.Find("form").Submit();
        var submitted = Assert.Single(submits);
        Assert.Equal((Loaded.Identity, "9007199254740993", 0), (submitted.Identity, submitted.Revision, submitted.Generation));
        Assert.Equal(["kept", "name"], submitted.Values.Keys.Order());
        var intent = Assert.Single(intents);
        Assert.Equal(("preview", "9007199254740993"), (intent.Action.IntentId, intent.Change.Revision));
        foreach (var revision in Session.GetProperty("nonCanonicalRevisions").EnumerateArray().Select(value => value.GetString()))
        {
            cut.Render(parameters => parameters.Add(x => x.Draft, Incoming with { Revision = revision }));
            Assert.Equal("North berth", NameValue(cut));
            Assert.Single(cut.FindAll(".hl-capture-surface__status"));
            Assert.Equal("0", Generation(cut));
        }
    }

    [Fact(DisplayName = "capture-surface.rejected-first-draft: a non-canonical first revision is not adopted, and a canonical draft then loads")]
    public void RejectedFirstDraft()
    {
        foreach (var revision in Session.GetProperty("nonCanonicalRevisions").EnumerateArray().Select(value => value.GetString()))
        {
            var emitted = new List<CaptureChange>();
            var cut = Render<HarborlineCaptureSurface>(parameters => parameters
                .Add(x => x.View, View()).Add(x => x.Draft, Loaded with { Revision = revision }).Add(x => x.Binding, CaptureBinding.Definition)
                .Add(x => x.OnChange, change => emitted.Add(change)).Add(x => x.OnSubmit, change => emitted.Add(change))
                .Add(x => x.OnIntent, intent => emitted.Add(intent.Change)));
            Assert.Single(cut.FindAll(".hl-capture-surface__status"));
            Assert.Empty(cut.FindAll("input"));
            Assert.Empty(cut.FindAll("button"));
            cut.Render(parameters => parameters.Add(x => x.Draft, Loaded));
            Assert.Empty(cut.FindAll(".hl-capture-surface__status"));
            Assert.Equal("North berth", NameValue(cut));
            cut.Find("form").Submit();
            var submitted = Assert.Single(emitted);
            Assert.Equal((Loaded.Identity, "9007199254740993"), (submitted.Identity, submitted.Revision));
        }
    }

    [Fact(DisplayName = "capture-surface.async-submit: the form stays submitting until the host write settles")]
    public async Task AsyncSubmit()
    {
        var write = new TaskCompletionSource();
        var cut = Render<HarborlineCaptureSurface>(parameters => parameters
            .Add(x => x.View, View()).Add(x => x.Draft, Loaded).Add(x => x.Binding, CaptureBinding.Definition)
            .Add(x => x.OnSubmit, (CaptureChange _) => write.Task));
        var submitted = cut.Find("form").SubmitAsync();
        Assert.Equal("true", cut.Find("button[type=submit]").GetAttribute("aria-busy"));
        Assert.True(cut.Find("input[name='name']").HasAttribute("disabled"));
        write.SetResult();
        await submitted;
        Assert.Null(cut.Find("button[type=submit]").GetAttribute("aria-busy"));
    }

    [Fact]
    public async Task HoldDecisionsDisabledDuringSubmit()
    {
        var write = new TaskCompletionSource();
        var cut = Render<HarborlineCaptureSurface>(p => p.Add(x => x.View, View()).Add(x => x.Draft, Loaded)
            .Add(x => x.Binding, CaptureBinding.Definition).Add(x => x.OnSubmit, (CaptureChange _) => write.Task));
        cut.Find("input[name='name']").Input(LocalName);
        var submitted = cut.Find("form").SubmitAsync();
        cut.Render(p => p.Add(x => x.Draft, Incoming));
        Assert.True(Button(cut, "Keep edits").HasAttribute("disabled"));
        Assert.True(Button(cut, "Discard edits").HasAttribute("disabled"));
        write.SetResult();
        await submitted;
        Assert.False(Button(cut, "Keep edits").HasAttribute("disabled"));
        Assert.False(Button(cut, "Discard edits").HasAttribute("disabled"));
    }

    [Fact(DisplayName = "capture-surface.read-only: read-only passes through, disables Keep and Discard, and emits nothing")]
    public void ReadOnly()
    {
        var emitted = 0;
        var cut = Surface(Loaded, CaptureBinding.Definition, onChange: _ => emitted++);
        cut.Find("input[name='name']").Input(LocalName);
        emitted = 0;
        cut.Render(parameters => parameters.Add(x => x.Draft, Incoming).Add(x => x.ReadOnly, true)
            .Add(x => x.OnSubmit, _ => emitted++).Add(x => x.OnIntent, _ => emitted++));
        Assert.Empty(cut.FindAll("input[name='name']"));
        Assert.True(Button(cut, "Keep edits").HasAttribute("disabled"));
        Button(cut, "Discard edits").Click();
        Assert.Empty(cut.FindAll("button[type=submit]"));
        Assert.Equal(0, emitted);
    }

    private IRenderedComponent<HarborlineCaptureSurface> Surface(CaptureDraft draft, CaptureBinding binding, Action<CaptureChange>? onChange = null) =>
        Render<HarborlineCaptureSurface>(parameters => parameters
            .Add(x => x.View, View()).Add(x => x.Draft, draft).Add(x => x.Binding, binding)
            .Add(x => x.OnChange, change => onChange?.Invoke(change)));

    private static string? Generation(IRenderedComponent<HarborlineCaptureSurface> cut) => cut.Find(".hl-capture-surface").GetAttribute("data-generation");
    private static string? NameValue(IRenderedComponent<HarborlineCaptureSurface> cut) => cut.Find("input[name='name']").GetAttribute("value");
    private static AngleSharp.Dom.IElement Button(IRenderedComponent<HarborlineCaptureSurface> cut, string label) =>
        cut.FindAll("button").Single(button => button.TextContent.Trim() == label);

    private static SchemaFormView View() => new()
    {
        FormId = "capture",
        Version = "1",
        Title = SchemaFormText.From("Capture"),
        Sections =
        [
            new()
            {
                Id = "main",
                Title = SchemaFormText.From("Main"),
                Items =
                [
                    new SchemaFormFieldItem("name", new() { Name = "name", Label = SchemaFormText.From("Name"), IsReadable = true }),
                    new SchemaFormActionItem("preview", new(SchemaFormActionKind.Intent, SchemaFormText.From("Preview"), IntentId: "preview")),
                ],
            },
        ],
    };

    private static CaptureDraft Draft(JsonElement element) => new(
        element.GetProperty("identity").GetString()!,
        element.GetProperty("revision").GetString(),
        new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["name"] = element.GetProperty("values").GetProperty("name").GetString(),
            ["kept"] = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["bytes"] = element.GetProperty("values").GetProperty("kept").GetProperty("bytes").EnumerateArray().Select(value => value.GetString()).ToArray(),
            },
        });

    private static string RepositoryRoot()
    {
        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
            if (File.Exists(Path.Combine(directory.FullName, "Harborline.Platform.slnx"))) return directory.FullName;
        throw new InvalidOperationException("The platform repository root was not found above the test output.");
    }
}
