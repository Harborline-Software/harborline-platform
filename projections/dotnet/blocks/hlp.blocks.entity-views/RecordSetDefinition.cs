using System.Text.Json;
using System.Text.Json.Serialization;
using Harborline.Foundation.RuleEngine.References;

namespace Harborline.Blocks.EntityViews;

/// <summary>An exact Trait source revision and its body digest.</summary>
public sealed record RecordSetTraitSource(string Id, string Version, string Digest);

/// <summary>The authored source. Admission must require exactly one member.</summary>
public sealed record RecordSetSource(string? RecordType = null, RecordSetTraitSource? Trait = null);

/// <summary>A projected field, optionally qualified by its member Record Type.</summary>
public sealed record RecordSetProjection(string Field, string? RecordType = null);

/// <summary>A traversal along a reference field, with the referring type for a backward traversal.</summary>
public sealed record RecordSetTraversal(string Direction, string Field, string? ReferringType = null);

/// <summary>A named definition; this wire alone does not admit or execute it.</summary>
public sealed record RecordSetDefinition(string Tenant, string Id, string Name, RecordSetSource Source,
    IReadOnlyList<RecordSetProjection> Projection, IReadOnlyList<RecordSetTraversal> Traversals,
    IReadOnlyList<ViewSort> Order, ExactPin? Filter = null, int? ResultLimit = null, bool? AllowOrderOverride = null, string? PackageId = null);

/// <summary>The compact JSON wire for a record-set definition.</summary>
public static class RecordSetDefinitionJson
{
    private static readonly JsonSerializerOptions Options = CreateOptions();

    /// <summary>Writes a compact definition body.</summary>
    public static string Serialize(RecordSetDefinition definition) => JsonSerializer.Serialize(definition, Options);

    /// <summary>Reads a definition body, refusing malformed JSON and unknown or duplicate members.</summary>
    public static RecordSetDefinition Deserialize(string body)
    {
        var definition = JsonSerializer.Deserialize<RecordSetDefinition>(body, Options) ?? throw new JsonException("The record set is null.");
        CheckElements(definition.Projection, "projection");
        CheckElements(definition.Traversals, "traversals");
        CheckElements(definition.Order, "order");
        return definition;
    }

    private static void CheckElements<T>(IReadOnlyList<T> items, string name)
    {
        for (var i = 0; i < items.Count; i++)
            if (items[i] is null) throw new JsonException("Null collection element.", $"$.{name}[{i}]", null, null);
    }

    private sealed class StrictSortDirectionConverter : JsonConverter<ViewSortDirection>
    {
        public override ViewSortDirection Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => reader.TokenType == JsonTokenType.String ? reader.GetString() switch
        {
            "ascending" => ViewSortDirection.Ascending,
            "descending" => ViewSortDirection.Descending,
            _ => throw new JsonException("Invalid sort direction.")
        } : throw new JsonException("Invalid sort direction.");

        public override void Write(Utf8JsonWriter writer, ViewSortDirection value, JsonSerializerOptions options) => writer.WriteStringValue(value switch
        {
            ViewSortDirection.Ascending => "ascending",
            ViewSortDirection.Descending => "descending",
            _ => throw new JsonException("Invalid sort direction.")
        });
    }

    private static JsonSerializerOptions CreateOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            PropertyNameCaseInsensitive = false,
            NumberHandling = JsonNumberHandling.Strict,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
            AllowDuplicateProperties = false,
            RespectNullableAnnotations = true,
            RespectRequiredConstructorParameters = true,
            TypeInfoResolver = new System.Text.Json.Serialization.Metadata.DefaultJsonTypeInfoResolver
            {
                Modifiers = { type =>
                {
                    foreach (var property in type.Properties)
                        if (property.AssociatedParameter is { IsNullable: true }) property.IsRequired = false;
                } },
            },
        };
        options.Converters.Add(new StrictSortDirectionConverter());
        options.MakeReadOnly(populateMissingResolver: true);
        return options;
    }
}
