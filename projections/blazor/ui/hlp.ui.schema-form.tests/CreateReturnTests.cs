using AngleSharp.Dom;
using Bunit;
using Harborline.UIAdapters.Blazor.Components.Forms;
using Microsoft.AspNetCore.Components;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

// T-1228/create-and-return. Oracles: ADR-0176 decisions 6 to 9 for the behaviour; hand-written
// values, ids and display text below for every expected value; never values read back from the form.
public sealed class CreateReturnTests : BunitContext
{
    private static readonly RecordCreateCapability Granted = new("facility.asset", "asset", "an asset", true);
    private static readonly string[] Edited = ["notes=Check bearings", "primaryAsset=Beta", "title=Pump overheats"];
    private static readonly string[] EditedWithCreated = ["notes=Check bearings", "primaryAsset=asset-7", "title=Pump overheats"];

    public CreateReturnTests()
    {
        JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/select-field.js").Mode = JSRuntimeMode.Loose;
        JSInterop.SetupModule("./_content/Harborline.UIAdapters.Blazor/schema-form.js").Mode = JSRuntimeMode.Loose;
    }

    private sealed class Host
    {
        public required IRenderedComponent<HarborlineSchemaForm> Form { get; init; }
        public List<RecordCreateRequest> Requests { get; } = [];
        public List<string[]> Changes { get; } = [];
        public List<string[]> Submits { get; } = [];
        public Queue<TaskCompletionSource<RecordCreateOutcome>> Outcomes { get; } = new();
        public IElement Picker => Form.Find("[role=combobox]");
        public string[] Statuses => Form.FindAll("[role=status]").Select(e => e.TextContent.Trim()).ToArray();
    }

    private static string[] Flatten(IReadOnlyDictionary<string, object?> values)
        => values.OrderBy(pair => pair.Key, StringComparer.Ordinal).Select(pair => $"{pair.Key}={pair.Value}").ToArray();

    private Host SetUp(Func<SchemaFormValidationResult?>? submit = null)
    {
        Host? host = null;
        var cut = Render<HarborlineSchemaForm>(p => p
            .Add(c => c.View, new SchemaFormView { FormId = "create-return", Version = "1", Sections = [
                new() { Id = "main", Title = SchemaFormText.From("Main"), Fields = [
                    new() { Name = "title", Label = SchemaFormText.From("Title") },
                    new() { Name = "primaryAsset", Label = SchemaFormText.From("Asset"), ControlHint = "RecordPicker", PermittedValues = ["Alpha", "Beta"] },
                    new() { Name = "notes", Label = SchemaFormText.From("Notes") }] }] })
            .Add(c => c.InitialValues, new Dictionary<string, object?> { ["title"] = "Leak", ["primaryAsset"] = "Beta", ["notes"] = "" })
            .Add(c => c.RecordCreateCapabilities, new Dictionary<string, RecordCreateCapability> { ["primaryAsset"] = Granted })
            .Add(c => c.OnRecordCreate, request =>
            {
                host!.Requests.Add(request);
                var outcome = new TaskCompletionSource<RecordCreateOutcome>();
                host.Outcomes.Enqueue(outcome);
                return outcome.Task;
            })
            .Add(c => c.OnValuesChange, EventCallback.Factory.Create<IReadOnlyDictionary<string, object?>>(this, values => host!.Changes.Add(Flatten(values))))
            .Add(c => c.OnSubmit, values =>
            {
                host!.Submits.Add(Flatten(values));
                return ValueTask.FromResult(submit?.Invoke());
            }));
        host = new Host { Form = cut };
        cut.Find("input[name='title']").Input("Pump overheats");
        cut.Find("input[name='notes']").Input("Check bearings");
        return host;
    }

    private static void ChooseCreate(Host host, string text)
    {
        host.Picker.Input(text);
        host.Form.Find($"[data-hl-action]").Click();
    }

    private static Task CompleteAsync(Host host, RecordCreateOutcome outcome)
        => host.Form.InvokeAsync(() => host.Outcomes.Dequeue().SetResult(outcome));

    [Fact]
    public async Task CR1_Created_selects_the_new_record_keeps_both_edits_reports_the_change_and_submits_nothing()
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        Assert.Equal(new RecordCreateRequest("primaryAsset", "facility.asset", "Pump 7"), Assert.Single(host.Requests));
        Assert.Contains("Creating asset 'Pump 7'…", host.Statuses);
        Assert.Equal(Edited, host.Changes[^1]);
        await CompleteAsync(host, RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        host.Form.WaitForAssertion(() => Assert.Equal(EditedWithCreated, host.Changes[^1]));
        Assert.Empty(host.Submits);
        Assert.DoesNotContain(host.Statuses, status => status.StartsWith("Creat", StringComparison.Ordinal));
        Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value"));
        Assert.Equal("Pump overheats", host.Form.Find("input[name='title']").GetAttribute("value"));
        Assert.Equal("Check bearings", host.Form.Find("input[name='notes']").GetAttribute("value"));
        host.Form.Find("form").Submit();
        Assert.Equal(EditedWithCreated, Assert.Single(host.Submits));
    }

    [Theory]
    [InlineData("cancelled")]
    [InlineData("failed")]
    [InlineData("faulted")]
    public async Task CR2_Cancelled_or_failed_keeps_both_edits_and_selects_nothing(string ending)
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        var pending = host.Outcomes.Dequeue();
        await host.Form.InvokeAsync(() =>
        {
            if (ending == "cancelled") pending.SetResult(RecordCreateOutcome.Cancelled);
            else if (ending == "failed") pending.SetResult(RecordCreateOutcome.Failed);
            else pending.SetException(new InvalidOperationException("target save refused"));
        });
        host.Form.WaitForAssertion(() => Assert.DoesNotContain(host.Statuses, status => status.StartsWith("Creat", StringComparison.Ordinal)));
        Assert.Equal(Edited, host.Changes[^1]);
        Assert.Equal("Beta", host.Picker.GetAttribute("value"));
        host.Form.Find("form").Submit();
        Assert.Equal(Edited, Assert.Single(host.Submits));
    }

    [Fact]
    public async Task CR3_A_failed_submit_keeps_the_created_selection_says_the_target_exists_and_a_retry_sends_the_same_values()
    {
        var results = new Queue<SchemaFormValidationResult?>([
            new SchemaFormValidationResult(false, [new SchemaFormValidationError("/title", "Title is taken")]), null]);
        var host = SetUp(results.Dequeue);
        ChooseCreate(host, "Pump 7");
        await CompleteAsync(host, RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        host.Form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value")));
        Assert.DoesNotContain(host.Statuses, status => status.EndsWith("This record is not saved yet.", StringComparison.Ordinal));
        host.Form.Find("form").Submit();
        Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value"));
        Assert.Contains("Created asset 'Pump 7 (north)'. This record is not saved yet.", host.Statuses);
        host.Form.Find("form").Submit();
        Assert.Equal([EditedWithCreated, EditedWithCreated], host.Submits);
        Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value"));
        Assert.DoesNotContain(host.Statuses, status => status.EndsWith("This record is not saved yet.", StringComparison.Ordinal));
    }

    [Fact]
    public async Task CR4_A_created_id_outside_the_permitted_values_is_selected_and_listed_once_with_its_display_text()
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        await CompleteAsync(host, RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        host.Form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value")));
        host.Picker.Input("Pump");
        var options = host.Form.FindAll("[role=option]");
        Assert.Equal(["✓Pump 7 (north)", "Create asset 'Pump'"], options.Select(option => option.TextContent.Trim()));
        Assert.Equal("true", options[0].GetAttribute("aria-selected"));
    }

    [Fact]
    public async Task CR4_A_created_id_already_permitted_is_selected_without_a_second_entry()
    {
        var host = SetUp();
        ChooseCreate(host, "Alp");
        await CompleteAsync(host, RecordCreateOutcome.Created("Alpha", "Alpha"));
        host.Form.WaitForAssertion(() => Assert.Equal("Alpha", host.Picker.GetAttribute("value")));
        host.Picker.Input("Al");
        Assert.Equal(["✓Alpha", "Create asset 'Al'"], host.Form.FindAll("[role=option]").Select(option => option.TextContent.Trim()));
    }

    [Fact]
    public async Task CR5_A_second_create_request_while_one_is_outstanding_raises_nothing_to_the_host()
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        ChooseCreate(host, "Pump 8");
        Assert.Single(host.Requests);
        await CompleteAsync(host, RecordCreateOutcome.Cancelled);
        host.Form.WaitForAssertion(() => Assert.DoesNotContain(host.Statuses, status => status.StartsWith("Creat", StringComparison.Ordinal)));
        ChooseCreate(host, "Pump 8");
        Assert.Equal([new RecordCreateRequest("primaryAsset", "facility.asset", "Pump 7"), new RecordCreateRequest("primaryAsset", "facility.asset", "Pump 8")], host.Requests);
    }

    [Fact]
    public async Task CR3_The_unsaved_note_follows_the_created_selection_and_stays_gone_once_the_record_saves()
    {
        var invalid = new SchemaFormValidationResult(false, [new SchemaFormValidationError("/title", "Title is taken")]);
        var results = new Queue<SchemaFormValidationResult?>([invalid, invalid, null, invalid]);
        var host = SetUp(results.Dequeue);
        const string note = "Created asset 'Pump 7 (north)'. This record is not saved yet.";
        ChooseCreate(host, "Pump 7");
        await CompleteAsync(host, RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        host.Form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value")));
        host.Form.Find("form").Submit();
        Assert.Contains(note, host.Statuses);
        host.Picker.Input("Al");
        Assert.Single(host.Form.FindAll("[role=option]"), option => option.TextContent.Trim() == "Alpha").Click();
        Assert.Equal(["notes=Check bearings", "primaryAsset=Alpha", "title=Pump overheats"], host.Changes[^1]);
        Assert.DoesNotContain(note, host.Statuses);
        host.Picker.Input("Pump");
        Assert.Single(host.Form.FindAll("[role=option]"), option => option.TextContent.Trim() == "Pump 7 (north)").Click();
        Assert.Equal(EditedWithCreated, host.Changes[^1]);
        host.Form.Find("form").Submit();
        Assert.Contains(note, host.Statuses);
        host.Form.Find("form").Submit();
        Assert.DoesNotContain(note, host.Statuses);
        host.Form.Find("form").Submit();
        Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value"));
        Assert.DoesNotContain(note, host.Statuses);
    }

    // Unblock items for platform #649. Oracles: ADR-0176 decision 9 and the slice's scope line 6, with literal values.
    private IRenderedComponent<HarborlineSchemaForm> RenderTwoPickers(Func<RecordCreateRequest, Task<RecordCreateOutcome>> create,
        Func<SchemaFormValidationResult?> submit)
        => Render<HarborlineSchemaForm>(p => p
            .Add(c => c.View, new SchemaFormView { FormId = "two-pickers", Version = "1", Sections = [
                new() { Id = "main", Title = SchemaFormText.From("Main"), Fields = [
                    new() { Name = "primaryAsset", Label = SchemaFormText.From("Asset"), ControlHint = "RecordPicker", PermittedValues = ["Alpha", "Beta"] },
                    new() { Name = "backupAsset", Label = SchemaFormText.From("Backup asset"), ControlHint = "RecordPicker", PermittedValues = ["Alpha", "Beta"] }] }] })
            .Add(c => c.InitialValues, new Dictionary<string, object?> { ["primaryAsset"] = "Beta", ["backupAsset"] = "Alpha" })
            .Add(c => c.RecordCreateCapabilities, new Dictionary<string, RecordCreateCapability> { ["primaryAsset"] = Granted, ["backupAsset"] = Granted })
            .Add(c => c.OnRecordCreate, create)
            .Add(c => c.OnSubmit, _ => ValueTask.FromResult(submit())));

    private static void ChooseCreateAt(IRenderedComponent<HarborlineSchemaForm> form, int picker, string text)
    {
        form.FindAll("[role=combobox]")[picker].Input(text);
        form.Find("[data-hl-action]").Click();
    }

    private sealed class PickerVisibilityRule(string? hiddenTarget) : ISchemaFormRuleGraph
    {
        public SchemaFormRuleEvaluation EvaluateInstance(SchemaFormRuleInstance instance) => new()
        {
            Visibility = hiddenTarget is null
                ? new Dictionary<string, SchemaFormVisibility>()
                : new Dictionary<string, SchemaFormVisibility> { [hiddenTarget] = new(Visible: false) },
        };
    }

    [Fact]
    public async Task CR1_Controlled_collection_replacements_keep_a_create_only_for_a_retained_row()
    {
        var removed = new TaskCompletionSource<RecordCreateOutcome>();
        var retained = new TaskCompletionSource<RecordCreateOutcome>();
        var outcomes = new Queue<TaskCompletionSource<RecordCreateOutcome>>([removed, retained]);
        var changes = new List<IReadOnlyDictionary<string, object?>>();
        var original = new Dictionary<string, object?> { ["asset"] = "Alpha" };
        var survivor = new Dictionary<string, object?> { ["asset"] = "Beta" };
        var added = new Dictionary<string, object?> { ["asset"] = "Alpha" };
        static IReadOnlyDictionary<string, object?> Values(params object?[] rows) =>
            new Dictionary<string, object?> { ["lines"] = rows };
        var picker = new SchemaFormField
        {
            Name = "asset", Label = SchemaFormText.From("Asset"),
            ControlHint = "RecordPicker", PermittedValues = ["Alpha", "Beta"],
        };
        var form = Render<HarborlineSchemaForm>(p => p
            .Add(c => c.View, new SchemaFormView { FormId = "controlled-rows", Version = "1", Sections = [
                new() { Id = "assets", Title = SchemaFormText.From("Assets"), Items = [
                    new SchemaFormCollectionItem("lines", [new SchemaFormFieldItem("asset", picker)])] },
            ] })
            .Add(c => c.Values, Values(original, survivor))
            .Add(c => c.RecordCreateCapabilities, new Dictionary<string, RecordCreateCapability> { ["asset"] = Granted })
            .Add(c => c.OnRecordCreate, _ => outcomes.Dequeue().Task)
            .Add(c => c.OnValuesChange, EventCallback.Factory.Create<IReadOnlyDictionary<string, object?>>(this, changes.Add))
            .Add(c => c.OnSubmit, _ => ValueTask.FromResult<SchemaFormValidationResult?>(null)));

        ChooseCreateAt(form, 0, "Pump 7");
        form.Render(p => p.Add(c => c.Values, Values(survivor)).Add(c => c.RuleGraph, new PickerVisibilityRule("section:assets")));
        form.Render(p => p.Add(c => c.RuleGraph, new PickerVisibilityRule(null)));
        await form.InvokeAsync(() => removed.SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)")));
        form.WaitForAssertion(() =>
        {
            Assert.Empty(changes);
            Assert.Equal("Beta", form.Find("[role=combobox]").GetAttribute("value"));
            Assert.Empty(form.FindAll("[role=status]"));
        });

        ChooseCreateAt(form, 0, "Pump 8");
        form.Render(p => p.Add(c => c.Values, Values(added, survivor)));
        var rows = form.FindAll("[data-testid='collection-lines-instance']");
        Assert.Null(rows[0].QuerySelector("[role=status]"));
        Assert.Equal("Creating asset 'Pump 8'…", rows[1].QuerySelector("[role=status]")?.TextContent.Trim());
        await form.InvokeAsync(() => retained.SetResult(RecordCreateOutcome.Created("asset-8", "Pump 8 (south)")));
        form.WaitForAssertion(() => Assert.Single(changes));
        var accepted = Assert.Single(changes);
        Assert.Collection(Assert.IsAssignableFrom<IEnumerable<object?>>(accepted["lines"]),
            first => Assert.Equal("Alpha", Assert.IsAssignableFrom<IReadOnlyDictionary<string, object?>>(first)["asset"] as string),
            second => Assert.Equal("asset-8", Assert.IsAssignableFrom<IReadOnlyDictionary<string, object?>>(second)["asset"] as string));
        form.Render(p => p.Add(c => c.Values, accepted));
        Assert.Equal("Alpha", form.FindAll("[role=combobox]")[0].GetAttribute("value"));
        Assert.Equal("Pump 8 (south)", form.FindAll("[role=combobox]")[1].GetAttribute("value"));
    }

    [Fact]
    public async Task CR3_Save_outcomes_update_only_created_targets_in_the_attempted_values()
    {
        var first = new TaskCompletionSource<RecordCreateOutcome>();
        var second = new TaskCompletionSource<RecordCreateOutcome>();
        var outcomes = new Queue<TaskCompletionSource<RecordCreateOutcome>>([first, second]);
        var invalid = new SchemaFormValidationResult(false, []);
        var submits = new Queue<SchemaFormValidationResult?>([invalid, null, invalid]);
        var form = RenderTwoPickers(_ => outcomes.Dequeue().Task, submits.Dequeue);
        const string firstNote = "Created asset 'Pump 7 (north)'. This record is not saved yet.";
        const string secondNote = "Created asset 'Pump 8 (south)'. This record is not saved yet.";
        string[] Statuses() => form.FindAll("[role=status]").Select(e => e.TextContent.Trim()).ToArray();

        ChooseCreateAt(form, 0, "Pump 7");
        await form.InvokeAsync(() => first.SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", form.FindAll("[role=combobox]")[0].GetAttribute("value")));
        form.Find("form").Submit();
        ChooseCreateAt(form, 1, "Pump 8");
        await form.InvokeAsync(() => second.SetResult(RecordCreateOutcome.Created("asset-8", "Pump 8 (south)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 8 (south)", form.FindAll("[role=combobox]")[1].GetAttribute("value")));
        Assert.Equal(firstNote, Assert.Single(Statuses()));

        form.FindAll("[role=combobox]")[1].Input("Al");
        Assert.Single(form.FindAll("[role=option]"), option => option.TextContent.Trim() == "Alpha").Click();
        form.Find("form").Submit();
        Assert.Empty(Statuses());
        form.FindAll("[role=combobox]")[1].Input("Pump");
        Assert.Single(form.FindAll("[role=option]"), option => option.TextContent.Trim() == "Pump 8 (south)").Click();
        form.Find("form").Submit();
        Assert.Equal(secondNote, Assert.Single(Statuses()));
        Assert.Empty(submits);
    }

    [Fact]
    public async Task CR1_Submit_waits_for_a_pending_create_and_sends_the_new_selection_on_explicit_submit()
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        Assert.True(host.Form.Find("button[type=submit]").HasAttribute("disabled"));
        host.Form.Find("form").Submit();
        Assert.Empty(host.Submits);
        await CompleteAsync(host, RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        host.Form.WaitForAssertion(() =>
        {
            Assert.Equal("Pump 7 (north)", host.Picker.GetAttribute("value"));
            Assert.False(host.Form.Find("button[type=submit]").HasAttribute("disabled"));
        });
        Assert.Empty(host.Submits);
        host.Form.Find("form").Submit();
        Assert.Equal(EditedWithCreated, Assert.Single(host.Submits));
    }

    [Fact]
    public async Task CR3_CR4_Collection_pickers_keep_their_own_options_after_row_and_visibility_changes()
    {
        var first = new TaskCompletionSource<RecordCreateOutcome>();
        var second = new TaskCompletionSource<RecordCreateOutcome>();
        var outcomes = new Queue<TaskCompletionSource<RecordCreateOutcome>>([first, second]);
        var submitted = new List<string?[]>();
        var pickerField = new SchemaFormField
        {
            Name = "asset", Label = SchemaFormText.From("Asset"),
            ControlHint = "RecordPicker", PermittedValues = ["Alpha", "Beta"],
        };
        var form = Render<HarborlineSchemaForm>(p => p
            .Add(c => c.View, new SchemaFormView { FormId = "collection-pickers", Version = "1", Sections = [
                new() { Id = "details", Title = SchemaFormText.From("Details"), Fields = [
                    new() { Name = "notes", Label = SchemaFormText.From("Notes") }] },
                new() { Id = "assets", Title = SchemaFormText.From("Assets"), Items = [
                    new SchemaFormCollectionItem("lines", [new SchemaFormFieldItem("asset", pickerField)])] },
            ] })
            .Add(c => c.InitialValues, new Dictionary<string, object?> { ["lines"] = new object?[]
            {
                new Dictionary<string, object?> { ["asset"] = "Alpha" },
                new Dictionary<string, object?> { ["asset"] = "Beta" },
                new Dictionary<string, object?> { ["asset"] = "Alpha" },
            } })
            .Add(c => c.RecordCreateCapabilities, new Dictionary<string, RecordCreateCapability> { ["asset"] = Granted })
            .Add(c => c.OnRecordCreate, _ => outcomes.Dequeue().Task)
            .Add(c => c.OnSubmit, values =>
            {
                var rows = Assert.IsAssignableFrom<IEnumerable<object?>>(values["lines"]);
                submitted.Add(rows.Select(row => Assert.IsAssignableFrom<IReadOnlyDictionary<string, object?>>(row)["asset"] as string).ToArray());
                return ValueTask.FromResult<SchemaFormValidationResult?>(
                    new(false, [new SchemaFormValidationError("/notes", "Notes are required")]));
            }));

        IElement Row(int index) => form.FindAll("[data-testid='collection-lines-instance']")[index];
        string? PickerValue(int index) => Row(index).QuerySelector("[role=combobox]")?.GetAttribute("value");
        void AssertSelections()
        {
            Assert.Equal("Pump 7 (north)", PickerValue(0));
            Assert.Equal("Pump 8 (south)", PickerValue(1));
        }

        ChooseCreateAt(form, 1, "Pump 7");
        await form.InvokeAsync(() => first.SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", PickerValue(1)));

        ChooseCreateAt(form, 2, "Pump 8");
        form.Find("button[aria-label='Remove Item 1']").Click();
        Assert.Equal("Creating asset 'Pump 8'…", Row(1).QuerySelector("[role=status]")?.TextContent.Trim());
        Assert.Null(Row(0).QuerySelector("[role=status]"));
        await form.InvokeAsync(() => second.SetResult(RecordCreateOutcome.Created("asset-8", "Pump 8 (south)")));
        form.WaitForAssertion(AssertSelections);
        form.Find("form").Submit();

        foreach (var target in new[] { "field:asset", "section:assets" })
        {
            form.Render(p => p.Add(c => c.RuleGraph, new PickerVisibilityRule(target)));
            Assert.Empty(form.FindAll("[role=combobox]"));
            Assert.Equal("Notes are required", form.Find("#notes-error").TextContent.Trim());
            form.Render(p => p.Add(c => c.RuleGraph, new PickerVisibilityRule(null)));
            AssertSelections();
            Assert.Equal("Created asset 'Pump 7 (north)'. This record is not saved yet.",
                Row(0).QuerySelector("[role=status]")?.TextContent.Trim());
            Assert.Equal("Created asset 'Pump 8 (south)'. This record is not saved yet.",
                Row(1).QuerySelector("[role=status]")?.TextContent.Trim());
        }

        form.Find("form").Submit();
        Assert.Equal(2, submitted.Count);
        Assert.All(submitted, ids => Assert.Collection(ids,
            firstId => Assert.Equal("asset-7", firstId),
            secondId => Assert.Equal("asset-8", secondId)));
    }

    [Theory]
    [InlineData("field:primaryAsset")]
    [InlineData("section:main")]
    public async Task CR1_Pending_create_selects_in_the_picker_that_returns_after_temporary_visibility_change(string hiddenTarget)
    {
        var outcome = new TaskCompletionSource<RecordCreateOutcome>();
        var requests = new List<RecordCreateRequest>();
        var form = RenderTwoPickers(request =>
        {
            requests.Add(request);
            return outcome.Task;
        }, () => null);
        const string primary = "[role=combobox][name=primaryAsset]";
        const string backup = "[role=combobox][name=backupAsset]";
        const string pending = "Creating asset 'Pump 7'…";

        ChooseCreateAt(form, 0, "Pump 7");
        Assert.Equal(pending, form.Find("[role=status]").TextContent.Trim());
        form.Render(p => p.Add(c => c.RuleGraph, new PickerVisibilityRule(hiddenTarget)));
        Assert.Empty(form.FindAll(primary));
        Assert.DoesNotContain(form.FindAll("[role=status]"), status => status.TextContent.Trim() == pending);
        form.Render(p => p.Add(c => c.RuleGraph, new PickerVisibilityRule(null)));
        Assert.Equal("Beta", form.Find(primary).GetAttribute("value"));
        Assert.Equal(pending, form.Find("[role=status]").TextContent.Trim());

        await form.InvokeAsync(() => outcome.SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", form.Find(primary).GetAttribute("value")));
        Assert.Equal("Alpha", form.Find(backup).GetAttribute("value"));
        Assert.Equal(new RecordCreateRequest("primaryAsset", "facility.asset", "Pump 7"), Assert.Single(requests));
        Assert.DoesNotContain(form.FindAll("[role=status]"), status => status.TextContent.Trim() == pending);
    }

    [Fact]
    public void CR5_The_pending_note_shows_on_the_field_that_raised_the_request_and_on_no_other()
    {
        var form = RenderTwoPickers(_ => new TaskCompletionSource<RecordCreateOutcome>().Task, () => null);
        ChooseCreateAt(form, 0, "Pump 7");
        Assert.Equal(["Creating asset 'Pump 7'…"], form.FindAll("[role=status]").Select(e => e.TextContent.Trim()));
    }

    [Fact]
    public async Task CR3_Once_the_record_saves_no_created_target_waits_on_it_even_when_an_earlier_one_had_already_been_saved()
    {
        var outcomes = new Queue<TaskCompletionSource<RecordCreateOutcome>>([new(), new()]);
        var pending = new Queue<TaskCompletionSource<RecordCreateOutcome>>(outcomes);
        var results = new Queue<SchemaFormValidationResult?>([null, null,
            new SchemaFormValidationResult(false, [new SchemaFormValidationError("/primaryAsset", "Asset is retired")])]);
        var form = RenderTwoPickers(_ => pending.Dequeue().Task, results.Dequeue);
        ChooseCreateAt(form, 0, "Pump 7");
        await form.InvokeAsync(() => outcomes.Dequeue().SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 7 (north)", form.FindAll("[role=combobox]")[0].GetAttribute("value")));
        form.Find("form").Submit();
        ChooseCreateAt(form, 1, "Pump 8");
        await form.InvokeAsync(() => outcomes.Dequeue().SetResult(RecordCreateOutcome.Created("asset-8", "Pump 8 (south)")));
        form.WaitForAssertion(() => Assert.Equal("Pump 8 (south)", form.FindAll("[role=combobox]")[1].GetAttribute("value")));
        form.Find("form").Submit();
        form.Find("form").Submit();
        Assert.Equal("Pump 7 (north)", form.FindAll("[role=combobox]")[0].GetAttribute("value"));
        Assert.DoesNotContain(form.FindAll("[role=status]"), e => e.TextContent.Trim().EndsWith("This record is not saved yet.", StringComparison.Ordinal));
    }

    [Fact]
    public void CR5_A_create_request_goes_to_the_handler_the_form_holds_now_not_the_one_it_was_first_given()
    {
        var second = new List<RecordCreateRequest>();
        var host = SetUp();
        host.Form.Render(p => p.Add(c => c.OnRecordCreate, request =>
        {
            second.Add(request);
            return Task.FromResult(RecordCreateOutcome.Cancelled);
        }));
        ChooseCreate(host, "Pump 7");
        Assert.Empty(host.Requests);
        Assert.Equal([new RecordCreateRequest("primaryAsset", "facility.asset", "Pump 7")], second);
    }

    [Fact]
    public void CR2_A_handler_that_throws_before_returning_is_a_failed_request_nothing_is_selected_and_the_next_request_is_raised()
    {
        var host = SetUp();
        var calls = 0;
        host.Form.Render(p => p.Add(c => c.OnRecordCreate, _ =>
        {
            calls++;
            throw new InvalidOperationException("target form unavailable");
        }));
        ChooseCreate(host, "Pump 7");
        ChooseCreate(host, "Pump 8");
        Assert.Equal(2, calls);
        Assert.Equal(Edited, host.Changes[^1]);
        Assert.Equal("Beta", host.Picker.GetAttribute("value"));
        Assert.Empty(host.Statuses);
    }

    [Fact]
    public async Task CR1_A_request_that_settles_after_the_form_is_disposed_reports_no_change_to_the_host()
    {
        var host = SetUp();
        ChooseCreate(host, "Pump 7");
        var outcome = host.Outcomes.Dequeue();
        var before = host.Changes.Count;
        await DisposeComponentsAsync();
        outcome.SetResult(RecordCreateOutcome.Created("asset-7", "Pump 7 (north)"));
        await Task.Yield();
        Assert.Equal(before, host.Changes.Count);
        Assert.DoesNotContain(EditedWithCreated, host.Changes);
    }
}
