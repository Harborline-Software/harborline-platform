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
}
