using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Contracts.Forms;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>T-1317 G4: a capture surface's definition draft is pruned by the form, admitted by its kind, and refused as a ValidationResult.</summary>
public sealed class DefinitionDraftWriteTests
{
    private const string Form = "booking.resource.form";

    [Fact]
    public async Task A_form_for_another_kind_is_refused_before_evaluation()
    {
        var form = new PruningForm();
        var store = new RecordingStore("booking.resource");
        using var candidate = JsonDocument.Parse("{}");

        var result = await new DefinitionDraftWrite(form, [store]).WriteAsync(new("booking.resource", "north-berth", null, "reports.definition.form", candidate));

        Assert.False(result.Validation.IsValid);
        Assert.Equal(("/formId", "definition.draft.form_mismatch"), (Assert.Single(result.Validation.Errors).JsonPointer, result.Validation.Errors[0].Code.Value));
        Assert.Equal(0, form.Calls);
        Assert.Null(store.Received);
    }

    [Fact]
    public void Empty_refusal_reasons_are_rejected()
    {
        Assert.Throws<ArgumentException>(() => DefinitionDraftWrite.ToValidationResult(DefinitionAdmissionPhase.Author, []));
    }

    [Fact]
    public async Task The_pruned_candidate_reaches_the_kind_with_its_expected_revision_and_the_new_revision_comes_back()
    {
        var store = new RecordingStore("booking.resource") { Revision = "9007199254740994" };
        var write = new DefinitionDraftWrite(new PruningForm("pool_size"), [store]);
        using var candidate = JsonDocument.Parse("""{"name":"North berth","capacity_kind":"exclusive","pool_size":4}""");

        var result = await write.WriteAsync(new("booking.resource", "north-berth", "9007199254740993", Form, candidate));

        Assert.True(result.Validation.IsValid);
        Assert.Equal("9007199254740994", result.Revision);
        Assert.Equal(("north-berth", "9007199254740993", """{"name":"North berth","capacity_kind":"exclusive"}"""), store.Received);
    }

    [Fact]
    public async Task A_form_refusal_stops_the_write_before_admission()
    {
        var store = new RecordingStore("booking.resource");
        var refusal = new ValidationError { JsonPointer = "/name", Message = "Required.", Kind = ValidationErrorKind.Schema, Code = "required" };
        var write = new DefinitionDraftWrite(new PruningForm(refused: refusal), [store]);
        using var candidate = JsonDocument.Parse("""{}""");

        var result = await write.WriteAsync(new("booking.resource", "north-berth", "1", Form, candidate));

        Assert.False(result.Validation.IsValid);
        Assert.Same(refusal, Assert.Single(result.Validation.Errors));
        Assert.Null(result.Revision);
        Assert.Null(store.Received);
    }

    [Fact]
    public async Task The_admission_refusal_envelope_maps_to_a_located_validation_result()
    {
        var detail = new JsonObject { ["minimum"] = 1, ["unit"] = "seat" };
        var store = new RecordingStore("booking.resource")
        {
            Refusal = new DefinitionRefusalException(DefinitionAdmissionPhase.Author,
            [
                new("booking.resource.pool_size_without_pool", "/capacity/pool_size") { Detail = detail },
                new("definition.reference.unresolved", "/availability_source", "/definitions/calendar.harbor"),
            ]),
        };
        var write = new DefinitionDraftWrite(new PruningForm(), [store]);
        using var candidate = JsonDocument.Parse("""{"capacity":{"pool_size":0}}""");

        var result = await write.WriteAsync(new("booking.resource", "north-berth", "7", Form, candidate));

        Assert.False(result.Validation.IsValid);
        Assert.Null(result.Revision);
        Assert.Collection(result.Validation.Errors,
            first =>
            {
                Assert.Equal(("/capacity/pool_size", "booking.resource.pool_size_without_pool", ValidationErrorKind.Schema), (first.JsonPointer, first.Code.Value, first.Kind));
                Assert.Equal("booking.resource.pool_size_without_pool", first.Message);
                Assert.Equal(new Dictionary<string, string> { ["stage"] = "author", ["minimum"] = "1", ["unit"] = "seat" }, first.Params.Value);
                Assert.False(first.Target.HasValue);
            },
            second =>
            {
                Assert.Equal(("/availability_source", "definition.reference.unresolved"), (second.JsonPointer, second.Code.Value));
                Assert.Equal("/definitions/calendar.harbor", second.Target.Value);
                Assert.Equal(new Dictionary<string, string> { ["stage"] = "author" }, second.Params.Value);
            });
    }

    [Theory]
    [InlineData("x")]
    [InlineData("01")]
    [InlineData("-1")]
    [InlineData("9223372036854775808")]
    [InlineData("")]
    public async Task A_non_canonical_expected_revision_is_refused_without_evaluating(string revision)
    {
        var form = new PruningForm();
        var store = new RecordingStore("booking.resource");
        using var candidate = JsonDocument.Parse("""{}""");

        var result = await new DefinitionDraftWrite(form, [store]).WriteAsync(new("booking.resource", "north-berth", revision, Form, candidate));

        Assert.Equal(("/expectedRevision", "definition.draft.revision_not_canonical"), (Assert.Single(result.Validation.Errors).JsonPointer, result.Validation.Errors[0].Code.Value));
        Assert.Equal(0, form.Calls);
        Assert.Null(store.Received);
    }

    [Theory]
    [InlineData("0")]
    [InlineData("9223372036854775807")]
    public async Task Canonical_revision_boundaries_are_admitted(string revision)
    {
        var store = new RecordingStore("booking.resource");
        using var candidate = JsonDocument.Parse("{}");
        var result = await new DefinitionDraftWrite(new PruningForm(), [store]).WriteAsync(new("booking.resource", "north-berth", revision, Form, candidate));
        Assert.True(result.Validation.IsValid);
        Assert.Equal(revision, store.Received?.ExpectedRevision);
    }

    [Fact]
    public async Task An_unregistered_kind_is_refused_without_evaluating()
    {
        var form = new PruningForm();
        using var candidate = JsonDocument.Parse("""{}""");

        var result = await new DefinitionDraftWrite(form, [new RecordingStore("booking.resource")]).WriteAsync(new("reports.definition", "r", null, Form, candidate));

        Assert.Equal(("/kind", "definition.draft.kind_unknown"), (Assert.Single(result.Validation.Errors).JsonPointer, result.Validation.Errors[0].Code.Value));
        Assert.Equal(0, form.Calls);
    }

    private sealed class PruningForm(string? hidden = null, ValidationError? refused = null) : IDefinitionDraftForm
    {
        public int Calls { get; private set; }

        public ValueTask<DefinitionDraftCandidate> AcceptAsync(string formId, JsonDocument candidate, CancellationToken cancellationToken = default)
        {
            Calls++;
            var node = JsonNode.Parse(candidate.RootElement.GetRawText())!.AsObject();
            if (hidden is not null) node.Remove(hidden);
            var validation = refused is null
                ? new ValidationResult { IsValid = true, Errors = [] }
                : new ValidationResult { IsValid = false, Errors = [refused] };
            return ValueTask.FromResult(new DefinitionDraftCandidate(JsonDocument.Parse(node.ToJsonString()), validation));
        }
    }

    private sealed class RecordingStore(string kind) : IDefinitionDraftStore
    {
        public string Kind => kind;
        public string FormId => Form;
        public string Revision { get; init; } = "1";
        public DefinitionRefusalException? Refusal { get; init; }
        public (string Id, string? ExpectedRevision, string Body)? Received { get; private set; }

        public ValueTask<string> WriteDraftAsync(string id, string? expectedRevision, JsonElement body, CancellationToken cancellationToken = default)
        {
            Received = (id, expectedRevision, body.GetRawText());
            if (Refusal is not null) throw Refusal;
            return ValueTask.FromResult(Revision);
        }
    }
}
