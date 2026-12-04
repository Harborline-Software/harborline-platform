using System.Text;
using System.Text.Json;
using Harborline.Contracts.Fields;
using Harborline.Foundation.FieldRuntime;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Kernel.SchemaValidation.Tests;

// T-1252, DES-0030 section 2.1 and the ticket Log's 2026-12-01 declaration ruling. Every expected code, pointer and
// verdict below is a literal written from that ruling and RFC 6901, never read back from the compiler or the registry.
public sealed class RecordsStructuredListTests
{
    private const string List = "/fields/0/structured_list";

    private static readonly FieldConstraintDefinition TwoRows = new(false, 0, 2, [], null);

    private static FieldBindingDefinition Text(FieldConstraintDefinition constraints, string kind = "text")
        => new(new(kind, "1", new Dictionary<string, string>()), constraints);

    private static FieldDefinition Role() => new("role", "Role",
        Text(new(true, 1, 1, [], new(LiteralValues: ["assignee", "requester"]))));

    private static FieldDefinition Party(ReferenceCardinality? cardinality = ReferenceCardinality.One, bool parent = false)
        => new("party", "Party", Reference: new("party.person", null, cardinality, ReferenceDeleteBehavior.Block, Parent: parent));

    private static FieldDefinition Note() => new("note", "Note", Text(new(false, 0, 1, [], null)));

    private static FieldDefinition Rows(FieldConstraintDefinition constraints, params FieldDefinition[] parts)
        => new("relatedParty", "Related party") { StructuredList = new(constraints, parts) };

    private static FieldKindRuntime Kinds() => new(new FieldKindRegistry([
        new("text", "1", null),
        new("attachment", "1", null, FieldScalarValueShape.ContentReference),
        new("name", "1", new(true, false, false, null)),
    ]), 100);

    private static RecordTypeSchemaCompiler Compiler(FieldKindRuntime kinds)
        => new(fieldKindRuntime: kinds, valueDomainAdmission: new SharedValueDomainAdmission());

    private static FieldDefinition Declaration(string name) => name switch
    {
        "with-binding" => Rows(TwoRows, Role(), Party()) with { Binding = Text(new(false, 0, 1, [], null)) },
        "with-reference" => Rows(TwoRows, Role(), Party()) with
        {
            Reference = new("party.person", null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block),
        },
        "no-constraints" => new("relatedParty", "Related party") { StructuredList = new(null!, [Role(), Party()]) },
        "no-maximum" => Rows(new(false, 0, null, [], null), Role(), Party()),
        "value-domain" => Rows(new(false, 0, 2, [], new(LiteralValues: ["a"])), Role(), Party()),
        "read-roles" => Rows(new(false, 0, 2, ["auditor"], null), Role(), Party()),
        "negative-minimum" => Rows(new(false, -1, 2, [], null), Role(), Party()),
        "negative-maximum" => Rows(new(false, 0, -1, [], null), Role(), Party()),
        "maximum-below-minimum" => Rows(new(false, 3, 2, [], null), Role(), Party()),
        "required-with-no-room" => Rows(new(true, 0, 0, [], null), Role(), Party()),
        "no-parts" => Rows(TwoRows),
        "null-parts" => new("relatedParty", "Related party") { StructuredList = new(TwoRows, null!) },
        "blank-part-key" => Rows(TwoRows, Role() with { FieldKey = " " }, Party()),
        "reserved-part-key" => Rows(TwoRows, Role() with { FieldKey = "id" }, Party()),
        "duplicate-part-key" => Rows(TwoRows, Role(), Party() with { FieldKey = "role" }),
        "nested-list" => Rows(TwoRows, Rows(TwoRows, Role()) with { FieldKey = "inner" }, Party()),
        "untyped-part" => Rows(TwoRows, new FieldDefinition("role", "Role"), Party()),
        "part-binding-and-reference" => Rows(TwoRows, Role(), Party() with { Binding = Text(new(false, 0, 1, [], null)) }),
        "part-reference-many" => Rows(TwoRows, Role(), Party(ReferenceCardinality.Many)),
        "part-reference-no-cardinality" => Rows(TwoRows, Role(), Party(null)),
        "part-reference-parent" => Rows(TwoRows, Role(), Party(parent: true)),
        "part-reference-type-and-class" => Rows(TwoRows, Role(), Party() with
        {
            Reference = new("party.person", "party", ReferenceCardinality.One, ReferenceDeleteBehavior.Block),
        }),
        "part-reference-no-target" => Rows(TwoRows, Role(), Party() with
        {
            Reference = new(null, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block),
        }),
        "part-reference-cardinality-undefined" => Rows(TwoRows, Role(), Party((ReferenceCardinality)99)),
        "part-reference-no-on-delete" => Rows(TwoRows, Role(), Party() with
        {
            Reference = new("party.person", null, ReferenceCardinality.One, null),
        }),
        "part-reference-on-delete-undefined" => Rows(TwoRows, Role(), Party() with
        {
            Reference = new("party.person", null, ReferenceCardinality.One, (ReferenceDeleteBehavior)99),
        }),
        "part-reference-blank-trait" => Rows(TwoRows, Role(), Party() with
        {
            Reference = new("party.person", null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, " "),
        }),
        "part-governance" => Rows(TwoRows, Role() with { Governance = new(false, false, false, null) }, Party()),
        "part-defaults-provenance" => Rows(TwoRows, Role() with { DefaultsProvenance = new("text", "1") }, Party()),
        "part-required-condition" => Rows(TwoRows,
            Role() with { RequiredCondition = JsonDocument.Parse("""{"==":[1,1]}""").RootElement }, Party()),
        "part-conflict-policy" => Rows(TwoRows, Role() with { ConflictPolicy = FieldConflictPolicy.Additive }, Party()),
        "part-write-role" => Rows(TwoRows, Role() with { WriteRoleId = "dispatcher" }, Party()),
        "part-calculation" => Rows(TwoRows, Role() with { Calculation = new("total", "1.0.0", "sha256:00") }, Party()),
        "part-read-roles" => Rows(TwoRows, new FieldDefinition("role", "Role", Text(new(true, 1, 1, ["auditor"], null))), Party()),
        "part-count-empty" => Rows(TwoRows, new FieldDefinition("role", "Role", Text(new(false, 2, 1, [], null))), Party()),
        "part-kind-parameter" => Rows(TwoRows, new FieldDefinition("role", "Role", new(
            new("text", "1", new Dictionary<string, string> { ["bogus"] = "1" }), new(true, 1, 1, [], null))), Party()),
        "part-attachment" => Rows(TwoRows, new FieldDefinition("evidence", "Evidence",
            Text(new(false, 0, null, [], null), "attachment")), Party()),
        "list-required-condition-boolean" => Rows(TwoRows, Role(), Party()) with
        {
            RequiredCondition = JsonDocument.Parse("true").RootElement,
        },
        _ => throw new ArgumentOutOfRangeException(nameof(name), name, "Unknown declaration."),
    };

    // The five refusals the ruling names come first; the rest refuse what the ruling does not admit, so an undeclared
    // shape never publishes with a member the write and read paths would ignore.
    [Theory]
    [InlineData("with-binding", "records.structured_list.binding_conflict", List)]
    [InlineData("with-reference", "records.structured_list.reference_conflict", List)]
    [InlineData("no-maximum", "records.structured_list.bound_required", List + "/constraints/maximum_count")]
    [InlineData("no-constraints", "records.structured_list.bound_required", List + "/constraints/maximum_count")]
    [InlineData("value-domain", "records.structured_list.value_domain_forbidden", List + "/constraints/value_domain")]
    [InlineData("nested-list", "records.structured_list.nested", List + "/parts/0/structured_list")]
    [InlineData("duplicate-part-key", "records.structured_list.duplicate_part_key", List + "/parts/1/field_key")]
    [InlineData("read-roles", "records.structured_list.read_roles_unsupported", List + "/constraints/read_role_ids")]
    [InlineData("negative-minimum", "field.constraint_intersection_empty", List + "/constraints")]
    [InlineData("negative-maximum", "field.constraint_intersection_empty", List + "/constraints")]
    [InlineData("maximum-below-minimum", "field.constraint_intersection_empty", List + "/constraints")]
    [InlineData("required-with-no-room", "field.constraint_intersection_empty", List + "/constraints")]
    [InlineData("no-parts", "records.structured_list.parts_required", List + "/parts")]
    [InlineData("null-parts", "records.structured_list.parts_required", List + "/parts")]
    [InlineData("blank-part-key", "records.identity.field_key_required", List + "/parts/0/field_key")]
    [InlineData("reserved-part-key", "records.structured_list.part_key_reserved", List + "/parts/0/field_key")]
    [InlineData("untyped-part", "records.structured_list.part_untyped", List + "/parts/0")]
    [InlineData("part-binding-and-reference", "records.reference.binding_conflict", List + "/parts/1/reference")]
    [InlineData("part-reference-many", "records.structured_list.reference_cardinality", List + "/parts/1/reference/cardinality")]
    [InlineData("part-reference-no-cardinality", "records.reference.cardinality_required", List + "/parts/1/reference/cardinality")]
    [InlineData("part-reference-parent", "records.structured_list.reference_parent", List + "/parts/1/reference/parent")]
    // A part's reference takes the refusals a field's own reference takes, at the part's pointer.
    [InlineData("part-reference-type-and-class", "records.reference.target_ambiguous", List + "/parts/1/reference")]
    [InlineData("part-reference-no-target", "records.reference.target_ambiguous", List + "/parts/1/reference")]
    [InlineData("part-reference-cardinality-undefined", "records.reference.cardinality_invalid", List + "/parts/1/reference/cardinality")]
    [InlineData("part-reference-no-on-delete", "records.reference.on_delete_required", List + "/parts/1/reference/on_delete")]
    [InlineData("part-reference-on-delete-undefined", "records.reference.on_delete_invalid", List + "/parts/1/reference/on_delete")]
    [InlineData("part-reference-blank-trait", "records.reference.trait_invalid", List + "/parts/1/reference/required_trait_id")]
    [InlineData("part-governance", "records.structured_list.part_member_unsupported", List + "/parts/0/governance")]
    [InlineData("part-defaults-provenance", "records.structured_list.part_member_unsupported", List + "/parts/0/defaults_provenance")]
    [InlineData("part-required-condition", "records.structured_list.part_member_unsupported", List + "/parts/0/required_condition")]
    [InlineData("part-conflict-policy", "records.structured_list.part_member_unsupported", List + "/parts/0/conflict_policy")]
    [InlineData("part-write-role", "records.structured_list.part_member_unsupported", List + "/parts/0/write_role_id")]
    [InlineData("part-calculation", "records.structured_list.part_member_unsupported", List + "/parts/0/calculation")]
    [InlineData("part-read-roles", "records.structured_list.read_roles_unsupported", List + "/parts/0/binding/constraints/read_role_ids")]
    [InlineData("part-count-empty", "field.constraint_intersection_empty", List + "/parts/0/binding/constraints")]
    [InlineData("part-kind-parameter", "field.kind_parameter_unknown", List + "/parts/0/binding/kind/parameters/bogus")]
    [InlineData("part-attachment", "records.structured_list.attachment_part", List + "/parts/0/binding/kind")]
    [InlineData("list-required-condition-boolean", "field.required_condition_invalid", "/fields/0/required_condition")]
    public async Task A_declaration_the_ruling_does_not_admit_is_refused_at_admission(string declaration, string code, string pointer)
    {
        var draft = await Compiler(Kinds()).CompileAsync(new("ticket", [Declaration(declaration)]), null);

        Assert.Null(draft.JsonSchemaText);
        Assert.Equal([(code, pointer)], draft.Refusals.Select(refusal => (refusal.Code, refusal.JsonPointer)));
    }

    [Fact]
    public async Task Every_refusal_of_one_declaration_is_reported_together_at_its_own_field_index()
    {
        var plain = new FieldDefinition("summary", "Summary");
        var broken = Rows(new(false, 0, null, [], new(LiteralValues: ["a"])), Role(), Party() with { FieldKey = "role" })
            with { Binding = Text(new(false, 0, 1, [], null)) };

        var draft = await Compiler(Kinds()).CompileAsync(new("ticket", [plain, broken]), null);

        Assert.Null(draft.JsonSchemaText);
        Assert.Equal(
        [
            ("records.structured_list.binding_conflict", "/fields/1/structured_list"),
            ("records.structured_list.bound_required", "/fields/1/structured_list/constraints/maximum_count"),
            ("records.structured_list.value_domain_forbidden", "/fields/1/structured_list/constraints/value_domain"),
            ("records.structured_list.duplicate_part_key", "/fields/1/structured_list/parts/1/field_key"),
        ], draft.Refusals.Select(refusal => (refusal.Code, refusal.JsonPointer)));
    }

    // The intent validator alone refuses the declaration, so a caller's structural admission needs no field runtime.
    [Fact]
    public void The_intent_validator_refuses_a_malformed_declaration_without_a_field_runtime()
    {
        var refusals = new RecordsIntentValidator().Validate(new("ticket", [Declaration("no-maximum")]), null);

        var refusal = Assert.Single(refusals);
        Assert.Equal("records.structured_list.bound_required", refusal.Code);
        Assert.Equal("/fields/0/structured_list/constraints/maximum_count", refusal.JsonPointer);
        Assert.Equal("A Structured List declares a finite maximum row count.", refusal.Message);
    }

    // Row identity is the field runtime's check, so a compiler without one refuses the declaration rather than
    // emitting a schema no registry could enforce.
    [Fact]
    public async Task A_structured_list_is_refused_without_the_field_runtime_that_checks_row_identity()
    {
        var draft = await new RecordTypeSchemaCompiler().CompileAsync(new("ticket", [Rows(TwoRows, Party())]), null);

        Assert.Null(draft.JsonSchemaText);
        Assert.Equal([("records.field.runtime_required", List)], draft.Refusals.Select(refusal => (refusal.Code, refusal.JsonPointer)));
    }

    [Fact]
    public void The_ruled_related_party_declaration_passes_the_intent_validator()
        => Assert.Empty(new RecordsIntentValidator().Validate(new("ticket", [Rows(TwoRows, Role(), Party(), Note())]), null));

    // A part reference names one type or one class, and may require a trait of it (records-ck-10), as a field's does.
    [Theory]
    [InlineData("party.person", null, null)]
    [InlineData("party.person", null, "contactable")]
    [InlineData(null, "party", null)]
    [InlineData(null, "party", "contactable")]
    public void A_part_reference_to_one_type_or_one_class_passes_the_intent_validator(string? type, string? @class, string? trait)
    {
        var party = Party() with
        {
            Reference = new(type, @class, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, trait),
        };

        Assert.Empty(new RecordsIntentValidator().Validate(new("ticket", [Rows(TwoRows, Role(), party)]), null));
    }

    // Ruling 2026-12-01 names a text part for relatedParty.role. A kind's governance values are creation defaults for a
    // Records field (records-ck-13, records-ck-38), editable afterwards, so they neither bar the kind from a row part
    // nor materialize into the part, which declares no governance of its own.
    [Fact]
    public async Task A_part_may_bind_a_kind_that_carries_governance_defaults_and_takes_none_of_them()
    {
        var kinds = Kinds();
        var list = Rows(TwoRows, new FieldDefinition("role", "Role", Text(new(true, 1, 1, [], null), "name")), Party());
        var governed = new FieldDefinition("owner", "Owner", Text(new(false, 0, 1, [], null), "name"));

        var materialized = new RecordFieldDefaults(kinds).Materialize(new("ticket", [list, governed]));
        var draft = await Compiler(kinds).CompileAsync(materialized, null);

        Assert.Empty(draft.Refusals.Select(refusal => (refusal.Code, refusal.JsonPointer)));
        Assert.NotNull(draft.JsonSchemaText);
        var part = materialized.Fields[0].StructuredList!.Parts[0];
        Assert.Null(part.Governance);
        Assert.Null(part.DefaultsProvenance);
        Assert.Null(materialized.Fields[0].Governance);
        Assert.Equal(new FieldGovernanceDefinition(true, false, false, null), materialized.Fields[1].Governance);
    }

    private const string One = """{"id":"row-1","role":"assignee","party":{"type":"party.person","id":"person-1"}}""";
    private const string Two = """{"id":"row-2","role":"requester","party":{"type":"party.person","id":"person-2"}}""";
    private const string Three = """{"id":"row-3","role":"requester","party":{"type":"party.person","id":"person-3"}}""";

    private static async Task<(string Code, string Pointer)[]> ErrorsAsync(FieldDefinition[] fields, string body)
    {
        var kinds = Kinds();
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
        var compiled = await Compiler(kinds).CompileAndRegisterAsync(new("ticket", fields), null, registry);
        Assert.Empty(compiled.Refusals);
        var validation = await registry.ValidateAsync(compiled.Schema!.Id, Encoding.UTF8.GetBytes(body));
        Assert.Equal(validation.Errors.Count == 0, validation.IsValid);
        return validation.Errors.Select(error => (error.Code ?? "(no code)", error.JsonPointer)).Distinct().ToArray();
    }

    private static Task<(string Code, string Pointer)[]> ErrorsAsync(string body, FieldConstraintDefinition? constraints = null)
        => ErrorsAsync([Rows(constraints ?? TwoRows, Role(), Party(), Note())], body);

    [Theory]
    [InlineData("{}")]
    [InlineData("""{"relatedParty":[]}""")]
    [InlineData("""{"relatedParty":[""" + One + "]}")]
    [InlineData("""{"relatedParty":[""" + One + "," + Two + "]}")]
    [InlineData("""{"relatedParty":[""" + Two + "," + One + "]}")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","note":"called twice","party":{"type":"party.person","id":"person-1"}}]}""")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","note":null,"party":{"type":"party.person","id":"person-1"}}]}""")]
    public async Task Rows_within_the_declared_bound_and_shape_are_admitted(string body)
        => Assert.Empty(await ErrorsAsync(body));

    [Theory]
    // Acceptance 1: one row over the declared bound refuses at the collection; nothing is truncated to fit.
    [InlineData("""{"relatedParty":[""" + One + "," + Two + "," + Three + "]}", "maxItems", "/relatedParty")]
    // Acceptance 2: the repeated identity refuses at the repeating row's own id.
    [InlineData("""{"relatedParty":[""" + One + "," + One + "]}", "field.value_duplicate", "/relatedParty/1/id")]
    // The registry reports a member missing beneath an array item at the item that lacks it, as it does for a
    // many-valued reference; that item pointer is the row's.
    [InlineData("""{"relatedParty":null}""", "type", "/relatedParty")]
    [InlineData("""{"relatedParty":""" + One + "}", "type", "/relatedParty")]
    [InlineData("""{"relatedParty":["row-1"]}""", "type", "/relatedParty/0")]
    [InlineData("""{"relatedParty":[{"role":"assignee","party":{"type":"party.person","id":"person-1"}}]}""", "required", "/relatedParty/0")]
    [InlineData("""{"relatedParty":[{"id":"","role":"assignee","party":{"type":"party.person","id":"person-1"}}]}""", "minLength", "/relatedParty/0/id")]
    [InlineData("""{"relatedParty":[{"id":7,"role":"assignee","party":{"type":"party.person","id":"person-1"}}]}""", "type", "/relatedParty/0/id")]
    [InlineData("""{"relatedParty":[{"id":"row-1","party":{"type":"party.person","id":"person-1"}}]}""", "required", "/relatedParty/0")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee"}]}""", "required", "/relatedParty/0")]
    [InlineData("""{"relatedParty":[""" + One + """,{"id":"row-2","role":"requester","party":{"type":"eam.asset","id":"asset-1"}}]}""", "const", "/relatedParty/1/party/type")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","party":"person-1"}]}""", "type", "/relatedParty/0/party")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","party":{"type":"party.person"}}]}""", "required", "/relatedParty/0/party")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","party":{"type":"party.person","id":"person-1","name":"Ada"}}]}""", "additional-properties", "/relatedParty/0/party/name")]
    [InlineData("""{"relatedParty":[{"id":"row-1","role":"assignee","rank":1,"party":{"type":"party.person","id":"person-1"}}]}""", "additional-properties", "/relatedParty/0/rank")]
    public async Task A_row_or_collection_outside_the_declaration_is_refused_at_its_pointer(string body, string code, string pointer)
        => Assert.Equal([(code, pointer)], await ErrorsAsync(body));

    [Fact]
    public async Task A_part_value_of_the_wrong_scalar_shape_is_refused_at_the_part()
    {
        var errors = await ErrorsAsync("""{"relatedParty":[{"id":"row-1","role":3,"party":{"type":"party.person","id":"person-1"}}]}""");

        Assert.Equal(["/relatedParty/0/role"], errors.Select(error => error.Pointer).Distinct());
    }

    [Theory]
    [InlineData(false, 1, "{}", "required", "/relatedParty")]
    [InlineData(false, 1, """{"relatedParty":[]}""", "minItems", "/relatedParty")]
    [InlineData(true, 0, "{}", "required", "/relatedParty")]
    [InlineData(true, 0, """{"relatedParty":[]}""", "minItems", "/relatedParty")]
    public async Task A_declared_minimum_or_required_list_refuses_an_absent_or_empty_collection(
        bool required, int minimum, string body, string code, string pointer)
        => Assert.Equal([(code, pointer)], await ErrorsAsync(body, new(required, minimum, 2, [], null)));

    [Fact]
    public async Task Row_identity_is_unique_within_its_parent_field_only()
    {
        FieldDefinition[] fields =
        [
            Rows(TwoRows, Role(), Party()),
            Rows(TwoRows, Role(), Party()) with { FieldKey = "watcher" },
        ];

        Assert.Empty(await ErrorsAsync(fields, """{"relatedParty":[""" + One + """],"watcher":[""" + One + "]}"));
        Assert.Equal([("field.value_duplicate", "/watcher/1/id")],
            await ErrorsAsync(fields, """{"relatedParty":[""" + One + """],"watcher":[""" + One + "," + One + "]}"));
    }

    [Fact]
    public async Task A_type_without_a_structured_list_keeps_its_compiled_schema_bytes()
    {
        var draft = await Compiler(Kinds()).CompileAsync(new("ticket", [new("summary", "Summary")]), null);

        Assert.Equal(
            """{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","properties":{"summary":{"type":"string"}},"additionalProperties":false}""",
            draft.JsonSchemaText);
    }
}
