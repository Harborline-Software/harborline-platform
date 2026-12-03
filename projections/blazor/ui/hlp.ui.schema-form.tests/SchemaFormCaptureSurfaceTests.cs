using Bunit;
using Harborline.UIAdapters.Blazor.Components.Forms;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

/// <summary>T-1317 G2, G3 and G5: the SchemaForm inputs a capture surface drives.</summary>
public sealed class SchemaFormCaptureSurfaceTests : BunitContext
{
    private static readonly Dictionary<string, object?> NestedValues = new(StringComparer.Ordinal)
    {
        ["name"] = "Room",
        ["capacity"] = new Dictionary<string, object?>(StringComparer.Ordinal) { ["pool_size"] = 3 },
        ["resources"] = new List<object?>
        {
            new Dictionary<string, object?>(StringComparer.Ordinal) { ["id"] = "a" },
            new Dictionary<string, object?>(StringComparer.Ordinal) { ["id"] = "b" },
        },
    };

    public SchemaFormCaptureSurfaceTests()
    {
        JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/select-field.js").Mode = JSRuntimeMode.Loose;
        JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/schema-form.js").Mode = JSRuntimeMode.Loose;
    }

    [Fact(DisplayName = "schema-form.host-validation")]
    public void Host_validation_places_refusals_without_a_submit()
    {
        var view = Form([Section("s", [Field("name", "Name")])]);
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, view)
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        Assert.Empty(cut.FindAll(".hl-schema-form__summary"));

        cut.Render(parameters => parameters.Add(component => component.Validation, new SchemaFormValidationResult(false,
            [new("/name", "Host inline refusal"), new("", "Host form refusal")])));

        Assert.Equal("Host inline refusal", cut.Find("#name-error").TextContent);
        Assert.Contains("Host form refusal", cut.Find(".hl-schema-form__summary").TextContent, StringComparison.Ordinal);
        cut.WaitForAssertion(() => Assert.Contains(JSInterop.Invocations.Identifiers,
            identifier => identifier.Contains("focus", StringComparison.OrdinalIgnoreCase)));
    }

    [Fact(DisplayName = "schema-form.validation-prefix-placement")]
    public void Refusals_place_at_the_deepest_rendered_prefix()
    {
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, NestedView())
            .Add(component => component.InitialValues, NestedValues)
            .Add(component => component.Validation, new SchemaFormValidationResult(false,
            [
                new("/capacity/pool_size/minimum", "Pool size too small"),
                new("/resources/1", "Second resource refused"),
                new("/resources/0/id", "First resource unknown"),
                new("/unknown/member", "Unplaced refusal"),
            ]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));

        Assert.Contains("Pool size too small", FieldOf(cut, "pool_size").TextContent, StringComparison.Ordinal);
        var rows = cut.FindAll("[data-testid='collection-resources-instance']");
        Assert.Contains("First resource unknown", rows[0].QuerySelector(".hl-form-field")!.TextContent, StringComparison.Ordinal);
        var rowNote = rows[1].QuerySelector(":scope > .hl-schema-form__note")!;
        Assert.Equal("Second resource refused", rowNote.TextContent);
        Assert.Equal("error", rowNote.GetAttribute("data-severity"));
        var summary = cut.Find(".hl-schema-form__summary").TextContent;
        Assert.Contains("Unplaced refusal", summary, StringComparison.Ordinal);
        Assert.DoesNotContain("Pool size too small", summary, StringComparison.Ordinal);
    }

    [Fact(DisplayName = "schema-form.validation-severity")]
    public void Warnings_and_notes_do_not_block()
    {
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, Form([Section("s", [Field("name", "Name")])]))
            .Add(component => component.InitialValues, new Dictionary<string, object?> { ["name"] = "Room" })
            .Add(component => component.Validation, new SchemaFormValidationResult(true,
            [
                new("/name", "Name is unusually long", Severity: "warn"),
                new("", "Review before publishing", Severity: "info"),
            ]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));

        Assert.Empty(cut.FindAll(".hl-schema-form__summary"));
        Assert.Empty(cut.FindAll("#name-error"));
        Assert.NotEqual("true", cut.Find("input[name='name']").GetAttribute("aria-invalid"));
        var note = cut.Find(".hl-form-field .hl-schema-form__note");
        Assert.Equal("Name is unusually long", note.TextContent);
        Assert.Equal("warn", note.GetAttribute("data-severity"));
        var notes = cut.Find(".hl-schema-form__notes[role='status']");
        Assert.Contains("Review before publishing", notes.TextContent, StringComparison.Ordinal);
    }

    [Fact]
    public void Placement_follows_collection_rows_the_candidate_gains_or_loses()
    {
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, NestedView())
            .Add(component => component.InitialValues, new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["resources"] = new List<object?> { new Dictionary<string, object?>(StringComparer.Ordinal) { ["id"] = "a" } },
            })
            .Add(component => component.Validation, new SchemaFormValidationResult(true, [new("/resources/1/id", "Second row note", Severity: "warn")]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        Assert.Contains("Second row note", cut.Find(".hl-schema-form__notes").TextContent, StringComparison.Ordinal);
        cut.Find("[data-testid='collection-resources-add']").Click();
        cut.WaitForAssertion(() => Assert.Contains("Second row note",
            cut.FindAll("[data-testid='collection-resources-instance']")[1].QuerySelector(".hl-form-field")!.TextContent, StringComparison.Ordinal));
        Assert.Empty(cut.FindAll(".hl-schema-form__notes"));
        cut.FindAll("button").Single(button => button.GetAttribute("aria-label") == "Remove Item 2").Click();
        cut.WaitForAssertion(() => Assert.Contains("Second row note", cut.Find(".hl-schema-form__notes").TextContent, StringComparison.Ordinal));
    }

    [Fact]
    public void Notes_for_a_field_that_renders_no_control_are_kept_never_dropped()
    {
        var view = Form([Section("s", [Field("name", "Name"), Field("secret", "Secret") with { IsSensitive = true }])]);
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, view)
            .Add(component => component.InitialValues, new Dictionary<string, object?> { ["name"] = "Room" })
            .Add(component => component.ReadOnly, true)
            .Add(component => component.Validation, new SchemaFormValidationResult(true,
                [new("/secret", "Secret note", Severity: "warn"), new("/name", "Read-only note", Severity: "info")]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        Assert.Contains("Secret note", cut.Find(".hl-schema-form__notes").TextContent, StringComparison.Ordinal);
        Assert.Contains("Read-only note", cut.Find("#name").Closest(".hl-form-field")!.TextContent, StringComparison.Ordinal);
    }

    [Fact]
    public void A_new_host_result_that_is_still_invalid_does_not_refocus_the_summary()
    {
        static SchemaFormValidationResult Refusal() => new(false, [new("", "Host form refusal")]);
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, Form([Section("s", [Field("name", "Name")])]))
            .Add(component => component.Validation, Refusal())
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(Refusal())));
        cut.WaitForAssertion(() => Assert.Equal(1, FocusCalls()));

        cut.Render(parameters => parameters.Add(component => component.Validation, Refusal()));
        Assert.Equal(1, FocusCalls());

        cut.Find("form").Submit();
        cut.WaitForAssertion(() => Assert.Equal(2, FocusCalls()));
    }

    [Fact]
    public void A_parameter_change_does_not_reenumerate_an_unplaceable_result()
    {
        var errors = new CountingErrors([new("/name", "Refused")]);
        var view = Form([Section("s", [Field("name", "Name")])]);
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, view)
            .Add(component => component.Values, new Dictionary<string, object?>(StringComparer.Ordinal) { ["name"] = "Room" })
            .Add(component => component.Validation, new SchemaFormValidationResult(true, errors))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        var before = errors.Enumerations;

        cut.Render(parameters => parameters.Add(component => component.Values,
            new Dictionary<string, object?>(StringComparer.Ordinal) { ["name"] = "Room 1" }));

        Assert.Equal(before, errors.Enumerations);
    }

    private int FocusCalls() => JSInterop.Invocations.Count(invocation =>
        invocation.Identifier.Contains("focus", StringComparison.OrdinalIgnoreCase));

    private sealed class CountingErrors(IReadOnlyList<SchemaFormValidationError> inner) : IReadOnlyList<SchemaFormValidationError>
    {
        public int Enumerations { get; private set; }
        public int Count => inner.Count;
        public SchemaFormValidationError this[int index] => inner[index];

        public IEnumerator<SchemaFormValidationError> GetEnumerator()
        {
            Enumerations++;
            return inner.GetEnumerator();
        }

        System.Collections.IEnumerator System.Collections.IEnumerable.GetEnumerator() => GetEnumerator();
    }

    [Fact]
    public void A_severity_outside_the_contract_fails_closed_and_blocks()
    {
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, Form([Section("s", [Field("name", "Name")])]))
            .Add(component => component.InitialValues, new Dictionary<string, object?> { ["name"] = "Room" })
            .Add(component => component.Validation, new SchemaFormValidationResult(false, [new("/name", "Unknown severity refusal", Severity: "notice")]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        Assert.Equal("Unknown severity refusal", cut.Find("#name-error").TextContent);
        Assert.Empty(cut.FindAll(".hl-schema-form__note"));
    }

    [Fact]
    public void A_note_at_a_field_describes_its_control()
    {
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, Form([Section("s", [Field("name", "Name") with { HelpText = Text("Shown on the board") }])]))
            .Add(component => component.InitialValues, new Dictionary<string, object?> { ["name"] = "Room" })
            .Add(component => component.Validation, new SchemaFormValidationResult(true, [new("/name", "Name is unusually long", Severity: "warn")]))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));
        Assert.Equal("name-hint name-note-0", cut.Find("input[name='name']").GetAttribute("aria-describedby"));
        Assert.Equal("Name is unusually long", cut.Find("#name-note-0").TextContent);
    }

    [Fact(DisplayName = "schema-form.intent-action")]
    public void Intent_actions_follow_the_host_action_state()
    {
        var actions = new List<SchemaFormAction>();
        SchemaFormActionItem Intent(string id, string label) => new(id, new(SchemaFormActionKind.Intent, Text(label), IntentId: id));
        var cut = Render<HarborlineSchemaForm>(parameters => parameters
            .Add(component => component.View, Form([Section("main", [],
                [Intent("preview", "Preview"), Intent("commit", "Commit"), Intent("promote", "Promote"), Intent("archive", "Archive"), Intent("dry-run", "Dry run")])]))
            .Add(component => component.ActionState, new Dictionary<string, SchemaFormActionState>(StringComparer.Ordinal)
            {
                ["preview"] = SchemaFormActionState.Enabled,
                ["commit"] = SchemaFormActionState.Disabled,
                ["promote"] = SchemaFormActionState.Busy,
                ["archive"] = SchemaFormActionState.Hidden,
            })
            .Add(component => component.OnBlockAction, action => actions.Add(action))
            .Add(component => component.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));

        Button(cut, "Preview").Click();
        Assert.Equal("preview", Assert.Single(actions).IntentId);
        Assert.True(Button(cut, "Commit").HasAttribute("disabled"));
        Assert.Equal("true", Button(cut, "Promote").GetAttribute("aria-busy"));
        Assert.DoesNotContain(cut.FindAll("button"), button => button.TextContent.Contains("Archive", StringComparison.Ordinal));
        Button(cut, "Dry run").Click();
        Assert.Equal(["preview", "dry-run"], actions.Select(action => action.IntentId));
    }

    private static AngleSharp.Dom.IElement Button(IRenderedComponent<HarborlineSchemaForm> cut, string label) =>
        cut.FindAll("button").Single(button => button.TextContent.Contains(label, StringComparison.Ordinal));

    private static AngleSharp.Dom.IElement FieldOf(IRenderedComponent<HarborlineSchemaForm> cut, string name) =>
        cut.Find($"[name='{name}']").Closest(".hl-form-field")!;

    private static SchemaFormView NestedView() => Form([Section("main", [],
    [
        new SchemaFormFieldItem("name", Field("name", "Name")),
        new SchemaFormGroupItem("capacity", [new SchemaFormFieldItem("pool_size", Field("pool_size", "Pool size"))], Text("Capacity")),
        new SchemaFormCollectionItem("resources", [new SchemaFormFieldItem("id", Field("id", "Resource"))], Text("Resources")),
    ])]);

    private static SchemaFormText Text(string value) => SchemaFormText.From(value);

    private static SchemaFormField Field(string name, string label) => new() { Name = name, Label = Text(label), IsReadable = true };

    private static SchemaFormSection Section(string id, IReadOnlyList<SchemaFormField> fields, IReadOnlyList<SchemaFormItem>? items = null) =>
        new() { Id = id, Title = Text(id), Fields = fields, Items = items };

    private static SchemaFormView Form(IReadOnlyList<SchemaFormSection> sections) =>
        new() { FormId = "fixture", Version = "1.0.0", Title = Text("Fixture form"), Sections = sections };
}
