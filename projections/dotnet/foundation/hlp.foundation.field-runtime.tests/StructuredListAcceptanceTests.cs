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

    private static async Task<bool> ValidAsync(InMemorySchemaRegistry registry, Schema schema, string rows)
        => (await registry.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes("{\"relatedParty\":" + rows + "}"))).IsValid;

    [Fact]
    public async Task Declared_bound_admits_two_typed_rows_and_refuses_three_without_truncation()
    {
        var (registry, schema) = await CompileAsync();
        Assert.True(await ValidAsync(registry, schema, $"[{First},{Second}]"));
        var over = $"[{First},{Second},{Third}]";
        Assert.False(await ValidAsync(registry, schema, over));
        using var input = JsonDocument.Parse(over);
        Assert.Equal(3, input.RootElement.GetArrayLength());
        Assert.Equal("row-3", input.RootElement[2].GetProperty("id").GetString());
    }

    [Fact]
    public async Task Duplicate_row_identity_in_one_parent_field_is_refused()
    {
        var (registry, schema) = await CompileAsync();
        Assert.True(await ValidAsync(registry, schema, $"[{First},{Second}]"));
        const string duplicate = """{"id":"row-1","role":"requester","party":{"type":"party.person","id":"person-2"}}""";
        Assert.False(await ValidAsync(registry, schema, $"[{First},{duplicate}]"));
    }

    [Fact]
    public async Task Reordering_rows_keeps_ids_and_values_when_array_positions_change()
    {
        var (registry, schema) = await CompileAsync();
        var reordered = $"[{Second},{First}]";
        Assert.True(await ValidAsync(registry, schema, $"[{First},{Second}]"));
        Assert.True(await ValidAsync(registry, schema, reordered));
        using var after = JsonDocument.Parse(reordered);
        Assert.Equal("row-2", after.RootElement[0].GetProperty("id").GetString());
        Assert.Equal("requester", after.RootElement[0].GetProperty("role").GetString());
        Assert.Equal("person-2", after.RootElement[0].GetProperty("party").GetProperty("id").GetString());
        Assert.Equal("row-1", after.RootElement[1].GetProperty("id").GetString());
        Assert.Equal("assignee", after.RootElement[1].GetProperty("role").GetString());
        Assert.Equal("person-1", after.RootElement[1].GetProperty("party").GetProperty("id").GetString());
    }
}
