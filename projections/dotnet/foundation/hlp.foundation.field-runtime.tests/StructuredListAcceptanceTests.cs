using System.Text;
using System.Text.Json;
using Harborline.Contracts.Fields;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Foundation.FieldRuntime.Tests;

public sealed class StructuredListAcceptanceTests
{
    private const string First = """{"id":"row-1","role":"assignee","party":{"type":"party.person","id":"person-1"}}""";
    private const string Second = """{"id":"row-2","role":"requester","party":{"type":"party.person","id":"person-2"}}""";
    private const string Third = """{"id":"row-3","role":"requester","party":{"type":"party.person","id":"person-3"}}""";

    // T-1252 owner ruling: a Records-owned row declaration with a finite collection bound.
    private static FieldDefinition RelatedParty() => new("relatedParty", "Related party")
    {
        StructuredList = new(new(false, 0, 2, [], null), [
            new("role", "Role", new(new("text", "1", new Dictionary<string, string>()),
                new(true, 1, 1, [], new(LiteralValues: ["assignee", "requester"])))),
            new("party", "Party", Reference: new("party.person", null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
        ])
    };

    private static async Task<(InMemorySchemaRegistry Registry, Schema Schema)> CompileAsync()
    {
        var kinds = new FieldKindRuntime(new FieldKindRegistry([new("text", "1", null)]));
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
        var result = await new RecordTypeSchemaCompiler(fieldKindRuntime: kinds, valueDomainAdmission: new SharedValueDomainAdmission()).CompileAndRegisterAsync(
            new("ticket", [RelatedParty()]), null, registry);
        Assert.Empty(result.Refusals);
        return (registry, Assert.IsType<Schema>(result.Schema));
    }

    // Each refusal as (code, pointer); an admitted value has none. Every expected pair in this class is a literal.
    private static async Task<(string? Code, string Pointer)[]> ErrorsAsync(InMemorySchemaRegistry registry, Schema schema, string rows)
    {
        var result = await registry.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes("{\"relatedParty\":" + rows + "}"));
        Assert.Equal(result.Errors.Count == 0, result.IsValid);
        return result.Errors.Select(error => (error.Code, error.JsonPointer)).Distinct().ToArray();
    }

    private static (string Code, string Pointer)[] Duplicates(string value, string pointer = "/f")
    {
        using var document = JsonDocument.Parse(value);
        return new FieldKindRuntime(new FieldKindRegistry([])).ValidateRowIdentities(document.RootElement, pointer)
            .Select(refusal => (refusal.Code, refusal.JsonPointer)).ToArray();
    }

    [Fact]
    public async Task Declared_bound_admits_two_typed_rows_and_refuses_three()
    {
        var (registry, schema) = await CompileAsync();
        Assert.Empty(await ErrorsAsync(registry, schema, $"[{First},{Second}]"));
        // The whole value is refused at the field; that nothing is stored is proved through a Records write
        // (RecordStructuredListWriteTests in hlp.blocks.builder-definitions.tests).
        Assert.Equal([("maxItems", "/relatedParty")], await ErrorsAsync(registry, schema, $"[{First},{Second},{Third}]"));
    }

    [Fact]
    public async Task Duplicate_row_identity_in_one_parent_field_is_refused()
    {
        var (registry, schema) = await CompileAsync();
        Assert.Empty(await ErrorsAsync(registry, schema, $"[{First},{Second}]"));
        const string duplicate = """{"id":"row-1","role":"requester","party":{"type":"party.person","id":"person-2"}}""";
        Assert.Equal([("field.value_duplicate", "/relatedParty/1/id")], await ErrorsAsync(registry, schema, $"[{First},{duplicate}]"));
    }

    [Fact]
    public void Each_repeat_of_a_row_identity_is_refused_at_its_own_row()
    {
        using var rows = JsonDocument.Parse("""[{"id":"a"},{"id":"b"},{"id":"a"},{"id":"a"}]""");

        var refusals = new FieldKindRuntime(new FieldKindRegistry([])).ValidateRowIdentities(rows.RootElement, "/relatedParty");

        Assert.Equal([
            new FieldRefusal("field.value_duplicate", "/relatedParty/2/id", "Row identities must be unique within the field."),
            new FieldRefusal("field.value_duplicate", "/relatedParty/3/id", "Row identities must be unique within the field."),
        ], refusals);
    }

    [Theory]
    [InlineData("""{"id":"a"}""")]
    [InlineData("\"a\"")]
    [InlineData("null")]
    [InlineData("[]")]
    [InlineData("""[{"id":"a"},{"id":"b"}]""")]
    // Identity is compared ordinally, so case and surrounding space make different rows.
    [InlineData("""[{"id":"a"},{"id":"A"},{"id":" a"}]""")]
    // The schema refuses a row that is not an object or whose id is absent or not a string; identity ignores it.
    [InlineData("""["a","a",{"id":1},{"id":1},{},{},{"id":null},{"id":null},[{"id":"a"}],[{"id":"a"}]]""")]
    public void A_value_without_a_repeated_string_identity_has_no_identity_refusal(string value)
        => Assert.Empty(Duplicates(value));

    [Fact]
    public void A_row_identity_refusal_counts_every_array_position_before_it()
        => Assert.Equal([("field.value_duplicate", "/watcher/4/id")],
            Duplicates("""["a",{"id":1},{"id":"a"},{},{"id":"a"}]""", "/watcher"));

    // Row order carries no identity: either order of the same rows is admitted. That a reordered write stores each
    // row's id and values unchanged is proved through a Records write (RecordStructuredListWriteTests).
    [Fact]
    public async Task Rows_are_admitted_in_either_order()
    {
        var (registry, schema) = await CompileAsync();
        Assert.Empty(await ErrorsAsync(registry, schema, $"[{First},{Second}]"));
        Assert.Empty(await ErrorsAsync(registry, schema, $"[{Second},{First}]"));
    }
}
