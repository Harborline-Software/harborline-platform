using System.Text.Json;
using Harborline.Contracts.Fields;

namespace Harborline.Kernel.SchemaValidation.Records;

/// <summary>The authored identity, fields, and explicit Trait memberships of one Record Type definition.</summary>
/// <param name="RecordTypeId">The stable identity that scopes every field key.</param>
/// <param name="Fields">The fields owned by this Record Type.</param>
/// <param name="Traits">The exact Trait revisions and their slot-to-field bindings.</param>
/// <param name="RetentionClockFieldId">
/// The field whose date starts the type's retention clock (records-ck-2 <c>retention_clock_field_id</c>), named
/// by its <c>field_key</c> since a field's identity is scoped by this type. The type still owns the retention
/// policy; the field only supplies the clock (records-ck-21, ADR 0095 ruling 3).
/// </param>
public sealed record RecordTypeDefinition(
    string RecordTypeId,
    IReadOnlyList<FieldDefinition> Fields,
    IReadOnlyList<TraitReference>? Traits = null,
    string? RetentionClockFieldId = null);

/// <summary>An authored Record Type field whose stable identity is its containing type and key.</summary>
/// <param name="FieldKey">The field's stable key within its record type.</param>
/// <param name="DisplayName">The author-facing label; not an identity.</param>
/// <param name="Binding">The field-runtime kind and constraint floor, including the one value domain.</param>
/// <param name="Governance">
/// The field's governance members (records-ck-13): created from its kind's defaults and editable afterwards.
/// </param>
/// <param name="DefaultsProvenance">
/// The kind revision whose creation defaults were materialized into this field, once (records-ck-38). Absent
/// until the field is first created through <see cref="RecordFieldDefaults"/>.
/// </param>
/// <param name="Reference">
/// Makes the field a reference to other records (records-ck-10..12; ADR-0026). A reference field has no
/// field-kind binding: its value is a qualified record reference, never a scalar.
/// </param>
public sealed record FieldDefinition(
    string FieldKey,
    string DisplayName,
    FieldBindingDefinition? Binding = null,
    FieldGovernanceDefinition? Governance = null,
    FieldKindDefaultProvenance? DefaultsProvenance = null,
    RecordReferenceDefinition? Reference = null)
{
    /// <summary>
    /// The row declaration that makes this field a Structured List. Exclusive with <see cref="Binding"/> and
    /// <see cref="Reference"/>; absent on every other field.
    /// </summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public StructuredListDeclaration? StructuredList { get; init; }
    /// <summary>
    /// The Rules expression over the record that requires this field when true (records-ck-8, records-ck-42).
    /// Absent on a new field; attachment evidence conditions have no implicit default.
    /// </summary>
    public JsonElement? RequiredCondition { get; init; }

    /// <summary>
    /// How an offline conflict on this field is settled (records-ck-16, L1011), declared independently of network
    /// conditions. Null means <see cref="FieldConflictPolicy.Ask"/>, the default. This is the declaration only: raising and
    /// settling the conflict belongs to the offline runtime (records-eng-25).
    /// </summary>
    public FieldConflictPolicy? ConflictPolicy { get; init; }

    /// <summary>
    /// The one domain role that may write this field (records-ck-14, L075, L1008): the only place read and write diverge
    /// on one field. Null declares no divergence. This is the declaration only: publication and installation resolve the
    /// name against the role vocabulary, and enforcing it belongs to the write path.
    /// </summary>
    public string? WriteRoleId { get; init; }

    /// <summary>
    /// The named calculation that derives this field (ADR 0124 decision 1, DES-0030 field-runtime-ck-4), by exact name,
    /// version and digest, never inlined (DES-0018 rules-ck-23). Null declares an ordinary field. The write fills a derived
    /// field in its mutate stage, before validation, replacing any supplied value: nobody edits a derived value.
    /// </summary>
    public FieldCalculationPin? Calculation { get; init; }
}

/// <summary>
/// The row declaration of a Structured List field (DES-0030 section 2.1): a bounded collection of typed composite
/// rows owned by one parent record. Each stored row is a JSON object carrying <see cref="RowIdentityKey"/> beside
/// its part keys.
/// </summary>
/// <param name="Constraints">The collection's own bound: its minimum and finite maximum row count, with no value domain.</param>
/// <param name="Parts">
/// The parts each row carries, keyed uniquely within the row: a scalar part carries its binding, and a typed
/// reference part a single-valued reference. A part is never itself a Structured List.
/// </param>
public sealed record StructuredListDeclaration(FieldConstraintDefinition Constraints, IReadOnlyList<FieldDefinition> Parts)
{
    /// <summary>The reserved member of each stored row that carries its identity, unique within the parent field.</summary>
    public const string RowIdentityKey = "id";
}

/// <summary>The exact pin of the named calculation that derives a field (DES-0018 rules-ck-23). Nothing floats.</summary>
/// <param name="Name">The calculation's name.</param>
/// <param name="Version">The calculation's exact version.</param>
/// <param name="Digest">The digest of the calculation's canonical expression.</param>
public sealed record FieldCalculationPin(string Name, string Version, string Digest);

/// <summary>
/// The sealed conflict-policy vocabulary of a field (DES-0004 section 1, records-ck-16, L1011). There is deliberately no
/// last-write-wins member: an offline conflict is never resolved by timestamp order.
/// </summary>
public enum FieldConflictPolicy
{
    /// <summary><c>ask</c>, the default: the conflict is raised for a person to settle.</summary>
    Ask,
    /// <summary><c>additive</c>: both offline contributions are kept.</summary>
    Additive,
    /// <summary><c>latest_observation</c>: the value observed latest in the real world wins, not the latest write.</summary>
    LatestObservation,
}

/// <summary>How many records one reference value names.</summary>
public enum ReferenceCardinality
{
    /// <summary>At most one target record.</summary>
    One,
    /// <summary>Any number of target records.</summary>
    Many,
}

/// <summary>What happens to referring records when a target record is deleted (its tombstone is written).</summary>
public enum ReferenceDeleteBehavior
{
    /// <summary>The delete is refused while referring records exist.</summary>
    Block,
    /// <summary>The reference is cleared.</summary>
    Orphan,
    /// <summary>The referring records are deleted too.</summary>
    Cascade,
}

/// <summary>
/// A record reference: a real foreign key to records of exactly one target Record Type, of one target Class or of one
/// target Trait, whose membership is derived (records-ck-10, records-ck-46; ADR-0026; ADR-0054; ADR-0207 decision 4; L091,
/// L1424). Its stored value is qualified, carrying the target's type with its id (L1426). Cardinality and delete behaviour
/// are declared, never defaulted.
/// </summary>
/// <param name="TargetTypeId">The one target Record Type; exclusive with the Class and Trait targets.</param>
/// <param name="TargetClassId">The one target Class; exclusive with the type and Trait targets.</param>
/// <param name="Cardinality">One or many target records.</param>
/// <param name="OnDelete">Block, orphan or cascade, applied when a target's tombstone is written (DES-0046).</param>
/// <param name="RequiredTraitId">
/// A Trait every target must declare (records-ck-11, records-auth-15): a requirement on the named target, not a
/// third target kind (owner ruling 2026-10-07).
/// </param>
/// <param name="Parent">Marks this reference as the type's one hierarchy edge (records-ck-12; L092).</param>
/// <param name="Pin">
/// For a target in another package only: the sealed cross-package pin (records-ck-41). Authoring writes it from
/// current state, publication refuses unless it still matches, and installation checks it against the pinned
/// dependency closure.
/// </param>
/// <param name="TargetTraitId">
/// The one target Trait (records-ck-46; ADR-0207 decision 4); exclusive with the type and Class targets. A record satisfies
/// it when its concrete Record Type declares the Trait in the current catalogue, checked at write time. Publication and
/// installation refuse it until ADR-0207 decision 9's tests pass (T-615/trait-target-resolution-and-history).
/// </param>
public sealed record RecordReferenceDefinition(
    string? TargetTypeId,
    string? TargetClassId,
    ReferenceCardinality? Cardinality,
    ReferenceDeleteBehavior? OnDelete,
    string? RequiredTraitId = null,
    bool Parent = false,
    RecordReferencePin? Pin = null,
    string? TargetTraitId = null);

/// <summary>
/// One sealed cross-package edge (records-ck-41): the target's package, definition id, exact published version and
/// algorithm-qualified body digest, and the interface version at which the target declared itself exposed. The source
/// side's declaration is the referencing definition's own envelope <c>requires</c> entry, in the same signed body.
/// </summary>
public sealed record RecordReferencePin(string PackageId, string DefinitionId, string Version, string Digest, int InterfaceVersion);

/// <summary>
/// Materializes a field kind's creation defaults into each newly created bound field (DES-0015 records-ck-38,
/// ADR 0095 ruling 3). A field is new until it carries <see cref="FieldDefinition.DefaultsProvenance"/>: this
/// fills its absent governance from the bound kind's defaults and stamps that kind revision as provenance.
/// A field that already carries provenance is left exactly as authored, so the defaults apply once and an
/// edit survives every later save, including a change of kind, which the compile then re-binds.
/// </summary>
public sealed class RecordFieldDefaults
{
    private readonly IFieldKindRuntime _kinds;

    /// <summary>Creates a materializer that reads defaults from the admitted field kinds.</summary>
    public RecordFieldDefaults(IFieldKindRuntime kinds)
    {
        ArgumentNullException.ThrowIfNull(kinds);
        _kinds = kinds;
    }

    /// <summary>
    /// Returns the definition with defaults materialized into every new bound field. A field whose kind does
    /// not resolve is left unchanged for the compile to refuse with its own pointer.
    /// </summary>
    public RecordTypeDefinition Materialize(RecordTypeDefinition definition)
    {
        ArgumentNullException.ThrowIfNull(definition);
        var fields = (definition.Fields ?? []).Select((field, index) => Materialize(field, index)).ToArray();
        return definition with { Fields = fields };
    }

    private FieldDefinition Materialize(FieldDefinition field, int index)
    {
        if (field.DefaultsProvenance is not null || field.Binding is null)
        {
            return field;
        }

        AdmittedFieldKind kind;
        try
        {
            kind = _kinds.Bind(field.Binding.Kind, $"/fields/{index}/binding/kind").Kind;
        }
        catch (FieldAdmissionException)
        {
            return field;
        }

        return field with
        {
            Governance = field.Governance ?? kind.GovernanceDefaults,
            DefaultsProvenance = new(kind.KindId, kind.Version),
        };
    }
}

/// <summary>A versioned Trait revision that declares the slots a member Record Type may bind.</summary>
/// <param name="TraitId">The stable Trait identity.</param>
/// <param name="Version">The immutable Trait revision required by a member type.</param>
/// <param name="Slots">The slots declared by this exact Trait revision.</param>
public sealed record TraitDefinition(string TraitId, string Version, IReadOnlyList<TraitSlotDefinition> Slots);

/// <summary>A qualified Trait field slot and the constraint floor every binding must satisfy.</summary>
/// <param name="SlotKey">The stable slot key within the Trait identity.</param>
/// <param name="Constraints">The field constraints supplied by the Trait revision.</param>
/// <param name="Required">Whether a member type must bind this slot before publication.</param>
/// <param name="BlocksRelease">Whether an absent binding of this required slot refuses release with the <c>records.trait.blocking_slot_unbound</c> code (records-auth-35) rather than <c>records.trait.required_slot_unbound</c>.</param>
public sealed record TraitSlotDefinition(
    string SlotKey,
    FieldConstraintDefinition Constraints,
    bool Required,
    bool BlocksRelease);

/// <summary>An exact Trait revision selected by a Record Type and its explicit slot bindings.</summary>
/// <param name="TraitId">The selected Trait identity.</param>
/// <param name="Version">The selected immutable Trait revision.</param>
/// <param name="SlotBindings">The authored mapping from qualified Trait slots to Record Type fields.</param>
public sealed record TraitReference(
    string TraitId,
    string Version,
    IReadOnlyList<TraitSlotBinding> SlotBindings)
{
    /// <summary>
    /// For a Trait of another package only: the sealed <c>records-ck-41</c> pin of the joined revision (records-ck-45; ADR-0207
    /// decisions 5 and 6), whose interface version is the exposure that allows outside implementation. It proves what was
    /// joined; the Trait's own declaration is still what permits the join.
    /// </summary>
    public RecordReferencePin? Pin { get; init; }
}

/// <summary>One explicit mapping from a Trait Slot to a field owned by the containing Record Type.</summary>
/// <param name="SlotKey">The selected Trait Slot key.</param>
/// <param name="FieldKey">The Record Type field key that fulfils the slot.</param>
public sealed record TraitSlotBinding(string SlotKey, string FieldKey);

/// <summary>Resolves an exact Trait revision without selecting a latest revision or an alternate identity.</summary>
public interface IRecordTraitSource
{
    /// <summary>Returns the requested exact Trait revision, or null when that revision is unavailable.</summary>
    TraitDefinition? Resolve(string traitId, string version);
}

/// <summary>Validates the Records identity contract before a definition can mutate the schema registry.</summary>
public sealed class RecordsIntentValidator
{
    private readonly IRecordTraitSource? _traitSource;

    /// <summary>Creates an intent validator that resolves Trait revisions through the supplied source.</summary>
    public RecordsIntentValidator(IRecordTraitSource? traitSource = null)
    {
        _traitSource = traitSource;
    }

    /// <summary>Returns every identity refusal for a candidate and its optional preceding version.</summary>
    public IReadOnlyList<FieldRefusal> Validate(
        RecordTypeDefinition candidate,
        RecordTypeDefinition? previousVersion)
    {
        ArgumentNullException.ThrowIfNull(candidate);

        var refusals = new List<FieldRefusal>();
        if (string.IsNullOrWhiteSpace(candidate.RecordTypeId))
        {
            refusals.Add(new(
                "records.identity.record_type_id_required",
                "/record_type_id",
                "record_type_id is required."));
        }

        if (previousVersion is not null && !string.Equals(
                candidate.RecordTypeId,
                previousVersion.RecordTypeId,
                StringComparison.Ordinal))
        {
            refusals.Add(new(
                "records.identity.record_type_id_immutable",
                "/record_type_id",
                "record_type_id cannot change within one definition's version history."));
        }

        var fieldKeys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (field, index) in (candidate.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (string.IsNullOrWhiteSpace(field.FieldKey))
            {
                refusals.Add(new(
                    "records.identity.field_key_required",
                    $"/fields/{index}/field_key",
                    "field_key is required."));
                continue;
            }

            if (!fieldKeys.Add(field.FieldKey))
            {
                refusals.Add(new(
                    "records.identity.duplicate_field_key",
                    $"/fields/{index}/field_key",
                    "field_key must be unique within its record type."));
            }
        }

        ValidateTraitBindings(candidate, fieldKeys, refusals);
        ValidateReferences(candidate, refusals);
        ValidateStructuredLists(candidate, refusals);

        return refusals;
    }

    // records-ck-10..12: a reference names exactly one target, declares its cardinality and delete behaviour, and a
    // type has at most one parent edge, which names one parent. Whether a target is published, and whether a
    // target type declares the required trait, needs the catalogue and is checked at publication.
    private static void ValidateReferences(RecordTypeDefinition candidate, List<FieldRefusal> refusals)
    {
        var parents = 0;
        foreach (var (field, index) in (candidate.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (field.Reference is not { } reference)
            {
                continue;
            }

            var pointer = $"/fields/{index}/reference";
            ValidateReference(reference, field.Binding is not null, pointer, refusals);
            if (!reference.Parent)
            {
                continue;
            }

            if (++parents > 1)
            {
                refusals.Add(new("records.reference.parent_ambiguous", pointer + "/parent",
                    "A Record Type has at most one hierarchy edge."));
            }

            if (reference.Cardinality == ReferenceCardinality.Many)
            {
                refusals.Add(new("records.reference.parent_cardinality", pointer + "/cardinality",
                    "A hierarchy edge names exactly one parent."));
            }
        }
    }

    // The checks every reference declaration takes, whether it is a field's or a Structured List row part's.
    private static void ValidateReference(
        RecordReferenceDefinition reference, bool bound, string pointer, List<FieldRefusal> refusals)
    {
        if (bound)
        {
            refusals.Add(new("records.reference.binding_conflict", pointer,
                "A reference field's value is a record reference, so it has no field-kind binding."));
        }

        if (RecordReferenceEligibility.TargetKinds(reference) != 1)
        {
            refusals.Add(new("records.reference.target_ambiguous", pointer,
                "A reference names exactly one target type, one target class or one target trait."));
        }

        if (reference.Cardinality is null)
        {
            refusals.Add(new("records.reference.cardinality_required", pointer + "/cardinality",
                "A reference declares whether it names one record or many."));
        }
        else if (!Enum.IsDefined(reference.Cardinality.Value))
        {
            refusals.Add(new("records.reference.cardinality_invalid", pointer + "/cardinality",
                "A reference cardinality is one or many."));
        }

        if (reference.OnDelete is null)
        {
            refusals.Add(new("records.reference.on_delete_required", pointer + "/on_delete",
                "A reference declares block, orphan or cascade."));
        }
        else if (!Enum.IsDefined(reference.OnDelete.Value))
        {
            refusals.Add(new("records.reference.on_delete_invalid", pointer + "/on_delete",
                "A reference delete behaviour is block, orphan or cascade."));
        }

        if (reference.RequiredTraitId is { } trait && string.IsNullOrWhiteSpace(trait))
        {
            refusals.Add(new("records.reference.trait_invalid", pointer + "/required_trait_id",
                "A required trait names a Trait."));
        }
    }

    // T-1252, DES-0030 section 2.1 (ticket Log, 2026-12-01): a Structured List is a field with no binding and no
    // reference that declares a finite row bound and its row parts. A part is a scalar binding or a single typed
    // reference; anything else the ruling does not admit is refused here, so no declared member is silently ignored
    // by the write or read paths.
    private static void ValidateStructuredLists(RecordTypeDefinition candidate, List<FieldRefusal> refusals)
    {
        foreach (var (field, index) in (candidate.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (field.StructuredList is not { } list)
            {
                continue;
            }

            var pointer = $"/fields/{index}/structured_list";
            if (field.Binding is not null)
            {
                refusals.Add(new("records.structured_list.binding_conflict", pointer,
                    "A Structured List's value is its rows, so the field has no field-kind binding."));
            }

            if (field.Reference is not null)
            {
                refusals.Add(new("records.structured_list.reference_conflict", pointer,
                    "A Structured List's value is its rows, so the field is not itself a reference."));
            }

            ValidateRowBound(list.Constraints, pointer + "/constraints", refusals);
            if (list.Parts is not { Count: > 0 } parts)
            {
                refusals.Add(new("records.structured_list.parts_required", pointer + "/parts",
                    "A Structured List declares at least one row part."));
                continue;
            }

            var partKeys = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (part, partIndex) in parts.Select((part, partIndex) => (part, partIndex)))
            {
                ValidateRowPart(part, partKeys, $"{pointer}/parts/{partIndex}", refusals);
            }
        }
    }

    private static void ValidateRowBound(FieldConstraintDefinition? constraints, string pointer, List<FieldRefusal> refusals)
    {
        if (constraints?.MaximumCount is null)
        {
            refusals.Add(new("records.structured_list.bound_required", pointer + "/maximum_count",
                "A Structured List declares a finite maximum row count."));
        }

        if (constraints is null)
        {
            return;
        }

        if (constraints.ValueDomain is not null)
        {
            refusals.Add(new("records.structured_list.value_domain_forbidden", pointer + "/value_domain",
                "A Structured List's constraints bound its rows; each part declares its own value domain."));
        }

        if (constraints.ReadRoleIds is { Count: > 0 })
        {
            refusals.Add(new(RowReadRoles, pointer + "/read_role_ids", RowReadRolesMessage));
        }

        RecordTypeSchemaCompiler.Multiplicity(constraints, pointer, refusals);
    }

    private const string RowReadRoles = "records.structured_list.read_roles_unsupported";
    private const string RowReadRolesMessage = "A Structured List and its row parts declare no read roles.";

    private static void ValidateRowPart(FieldDefinition part, HashSet<string> partKeys, string pointer, List<FieldRefusal> refusals)
    {
        if (string.IsNullOrWhiteSpace(part.FieldKey))
        {
            refusals.Add(new("records.identity.field_key_required", pointer + "/field_key", "field_key is required."));
        }
        else if (string.Equals(part.FieldKey, StructuredListDeclaration.RowIdentityKey, StringComparison.Ordinal))
        {
            refusals.Add(new("records.structured_list.part_key_reserved", pointer + "/field_key",
                "A row's id member is its row identity, so no part takes that key."));
        }
        else if (!partKeys.Add(part.FieldKey))
        {
            refusals.Add(new("records.structured_list.duplicate_part_key", pointer + "/field_key",
                "A part key must be unique within its row."));
        }

        foreach (var (member, declared) in new[]
        {
            ("governance", part.Governance is not null),
            ("defaults_provenance", part.DefaultsProvenance is not null),
            ("required_condition", part.RequiredCondition is not null),
            ("conflict_policy", part.ConflictPolicy is not null),
            ("write_role_id", part.WriteRoleId is not null),
            ("calculation", part.Calculation is not null),
        })
        {
            if (declared)
            {
                refusals.Add(new("records.structured_list.part_member_unsupported", pointer + "/" + member,
                    "A row part declares only its key, its display name and its binding or reference."));
            }
        }

        if (part.StructuredList is not null)
        {
            refusals.Add(new("records.structured_list.nested", pointer + "/structured_list",
                "A row part may not itself be a Structured List."));
        }
        else if (part.Binding is null && part.Reference is null)
        {
            refusals.Add(new("records.structured_list.part_untyped", pointer,
                "A row part carries a field-kind binding or a typed reference."));
        }

        if (part.Binding?.Constraints?.ReadRoleIds is { Count: > 0 })
        {
            refusals.Add(new(RowReadRoles, pointer + "/binding/constraints/read_role_ids", RowReadRolesMessage));
        }

        if (part.Reference is not { } reference)
        {
            return;
        }

        ValidateReference(reference, part.Binding is not null, pointer + "/reference", refusals);
        if (reference.Cardinality == ReferenceCardinality.Many)
        {
            refusals.Add(new("records.structured_list.reference_cardinality", pointer + "/reference/cardinality",
                "A row's reference part names exactly one record."));
        }

        if (reference.Parent)
        {
            refusals.Add(new("records.structured_list.reference_parent", pointer + "/reference/parent",
                "A hierarchy edge is a field of the Record Type, never a row part."));
        }
    }

    internal TraitDefinition? ResolveTrait(string traitId, string version)
        => _traitSource?.Resolve(traitId, version);

    private void ValidateTraitBindings(
        RecordTypeDefinition candidate,
        IReadOnlySet<string> fieldKeys,
        List<FieldRefusal> refusals)
    {
        // A qualified slot is (trait id, slot key), so a second reference to the same Trait may not bind it again.
        var qualifiedBoundSlots = new HashSet<(string TraitId, string SlotKey)>();
        foreach (var (reference, traitIndex) in (candidate.Traits ?? []).Select((trait, index) => (trait, index)))
        {
            var traitPointer = $"/traits/{traitIndex}";
            var definition = _traitSource?.Resolve(reference.TraitId, reference.Version);
            if (definition is null)
            {
                refusals.Add(new(
                    "records.trait.version_unresolved",
                    traitPointer,
                    "The selected Trait identity and version are not available."));
                continue;
            }

            var slots = definition.Slots ?? [];
            var declaredSlots = new HashSet<string>(slots.Select(slot => slot.SlotKey), StringComparer.Ordinal);
            var bindings = reference.SlotBindings ?? [];
            var boundSlots = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (binding, bindingIndex) in bindings.Select((binding, index) => (binding, index)))
            {
                var bindingPointer = traitPointer + "/slot_bindings/" + bindingIndex;
                if (!boundSlots.Add(binding.SlotKey) || !qualifiedBoundSlots.Add((reference.TraitId, binding.SlotKey)))
                {
                    refusals.Add(new(
                        "records.trait.slot_binding_ambiguous",
                        bindingPointer + "/slot_key",
                        "A Trait Slot can bind to only one Record Type field."));
                }
                if (!declaredSlots.Contains(binding.SlotKey))
                {
                    refusals.Add(new(
                        "records.trait.slot_unknown",
                        bindingPointer + "/slot_key",
                        "The binding names no Slot in the selected Trait revision."));
                }
                if (!fieldKeys.Contains(binding.FieldKey))
                {
                    refusals.Add(new(
                        "records.trait.field_unresolved",
                        bindingPointer + "/field_key",
                        "The binding must name a field owned by this Record Type."));
                }
            }

            foreach (var slot in slots.Where(slot => slot.Required && !boundSlots.Contains(slot.SlotKey)))
            {
                refusals.Add(new(
                    slot.BlocksRelease ? "records.trait.blocking_slot_unbound" : "records.trait.required_slot_unbound",
                    traitPointer + "/slot_bindings",
                    "A required Trait Slot must bind to a Record Type field before publication."));
            }
        }
    }
}

/// <summary>The result of compiling one Record Type grammar to a registered schema.</summary>
public sealed record RecordTypeSchemaCompilation(Schema? Schema, IReadOnlyList<FieldRefusal> Refusals);

/// <summary>
/// The result of compiling one Record Type grammar without registering it: the draft 2020-12 schema text the
/// registry would derive its content-addressed identity from, or every refusal and no text.
/// </summary>
public sealed record RecordTypeSchemaDraft(string? JsonSchemaText, IReadOnlyList<FieldRefusal> Refusals);

/// <summary>Compiles admitted Record Type grammar to a draft 2020-12 JSON Schema document.</summary>
public sealed class RecordTypeSchemaCompiler
{
    private readonly RecordsIntentValidator _intentValidator;
    private readonly IFieldKindRuntime? _fieldKindRuntime;
    private readonly IValueDomainAdmission? _valueDomainAdmission;
    private readonly IFieldDomainRuntime? _fieldDomainRuntime;

    /// <summary>Creates a compiler using the supplied identity validator and field-runtime admission.</summary>
    public RecordTypeSchemaCompiler(
        RecordsIntentValidator? intentValidator = null,
        IFieldKindRuntime? fieldKindRuntime = null,
        IValueDomainAdmission? valueDomainAdmission = null,
        IFieldDomainRuntime? fieldDomainRuntime = null)
    {
        _intentValidator = intentValidator ?? new RecordsIntentValidator();
        _fieldKindRuntime = fieldKindRuntime;
        _valueDomainAdmission = valueDomainAdmission;
        _fieldDomainRuntime = fieldDomainRuntime;
    }

    /// <summary>The identity validator this compiler runs first, so a caller's structural admission applies the same rules.</summary>
    public RecordsIntentValidator IntentValidator => _intentValidator;

    // T-615/trait-definition-store: the same field runtimes over another identity validator, so the Records store can
    // resolve one tenant's published Trait revisions for a single compile without changing this shared instance.
    internal RecordTypeSchemaCompiler WithIntentValidator(RecordsIntentValidator intentValidator)
        => new(intentValidator, _fieldKindRuntime, _valueDomainAdmission, _fieldDomainRuntime);

    /// <summary>
    /// Validates a candidate before registering its derived schema. Refused candidates never mutate the registry.
    /// </summary>
    public async ValueTask<RecordTypeSchemaCompilation> CompileAndRegisterAsync(
        RecordTypeDefinition candidate,
        RecordTypeDefinition? previousVersion,
        ISchemaRegistry schemaRegistry,
        FieldDomainScope? fieldDomainScope = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(candidate);
        ArgumentNullException.ThrowIfNull(schemaRegistry);

        var draft = await CompileAsync(candidate, previousVersion, fieldDomainScope, cancellationToken);
        if (draft.JsonSchemaText is null)
        {
            return new(null, draft.Refusals);
        }

        var schema = await schemaRegistry.RegisterAsync(draft.JsonSchemaText, cancellationToken: cancellationToken);
        return new(schema, []);
    }

    internal IFieldKindRuntime? FieldKinds => _fieldKindRuntime;

    /// <summary>
    /// Validates and compiles a candidate without touching any registry, so an admission can collect every
    /// refusal before the caller commits anything. Registering the returned text yields the same schema
    /// identity <see cref="CompileAndRegisterAsync"/> would.
    /// </summary>
    public async ValueTask<RecordTypeSchemaDraft> CompileAsync(
        RecordTypeDefinition candidate,
        RecordTypeDefinition? previousVersion,
        FieldDomainScope? fieldDomainScope = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(candidate);

        var refusals = new List<FieldRefusal>(_intentValidator.Validate(candidate, previousVersion));
        // C:/Projects/Harborline/harborline-control/designs/DES-0015-records/design.md:102 (records-ck-37)
        // requires a shared field to satisfy every bound slot's admitted intersection.
        // C:/Projects/Harborline/harborline-control/designs/DES-0015-records/design.md:104 (records-ck-39)
        // permits narrowing a slot floor but forbids widening its domain.
        await NarrowTraitBindingsAsync(candidate, fieldDomainScope, refusals, cancellationToken).ConfigureAwait(false);
        var properties = new Dictionary<string, object>(StringComparer.Ordinal);
        var required = new List<string>();
        var boundKinds = new Dictionary<string, AdmittedFieldKind>(StringComparer.Ordinal);
        foreach (var (field, index) in (candidate.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (field.StructuredList is { } list)
            {
                RequireConditionExpression(field, index, refusals);
                if (ProjectRows(list, $"/fields/{index}/structured_list", refusals) is { } rows)
                {
                    properties.Add(field.FieldKey, rows.Schema);
                    if (rows.Required)
                    {
                        required.Add(field.FieldKey);
                    }
                }
                continue;
            }
            var compiledField = BindField(field.Binding, $"/fields/{index}/binding", refusals);
            // The count bounds do not depend on the kind, so an unbound or invalid kind still reports them;
            // CompileAsync collects every refusal. They follow the binding's own refusals, as before.
            var bounds = field.Binding?.Constraints;
            var minimum = Multiplicity(bounds, $"/fields/{index}/binding/constraints", refusals);

            // records-ck-8: every field's condition is an expression, bound or not.
            RequireConditionExpression(field, index, refusals);

            if (compiledField.HasValue)
            {
                // A plain local keeps the attachment admission branches independently mutable.
                var compiled = compiledField.Value;
                if (compiled.Kind.ValueShape == FieldScalarValueShape.ContentReference && bounds?.MaximumCount is not null)
                    refusals.Add(new("field.attachment_count_cap", $"/fields/{index}/binding/constraints/maximum_count",
                        "Attachment fields are many-valued without a count cap."));
                boundKinds.TryAdd(field.FieldKey, compiled.Kind);
                var constraints = field.Binding!.Constraints;
                if (refusals.Count == 0)
                {
                    properties.Add(field.FieldKey, ValueShapes(compiled, constraints, minimum));
                    if (minimum > 0)
                    {
                        required.Add(field.FieldKey);
                    }
                }
            }
            else if (field.Binding is null && refusals.Count == 0)
            {
                properties.Add(field.FieldKey, field.Reference is { } reference
                    ? ReferenceSchema(reference)
                    : new Dictionary<string, string> { ["type"] = "string" });
            }
        }

        ValidateRetentionClock(candidate, boundKinds, refusals);

        if (refusals.Count != 0)
        {
            return new(null, refusals.AsReadOnly());
        }

        var document = new Dictionary<string, object>
        {
            ["$schema"] = "https://json-schema.org/draft/2020-12/schema",
            ["type"] = "object",
            ["properties"] = properties,
            ["additionalProperties"] = false,
        };
        // Do not change the compiled bytes of a type containing only unbound/reference fields.
        if (required.Count > 0)
        {
            document["required"] = required;
        }
        return new(JsonSerializer.Serialize(document), []);
    }

    // The declared count bounds admit at least one value count, or the declaration is refused where it stands.
    internal static int Multiplicity(FieldConstraintDefinition? bounds, string pointer, List<FieldRefusal> refusals)
    {
        var minimum = bounds is null ? 0 : Math.Max(bounds.MinimumCount, bounds.Required ? 1 : 0);
        if (bounds is not null && (bounds.MinimumCount < 0 || bounds.MaximumCount < 0
            || bounds.MaximumCount < minimum))
        {
            refusals.Add(new(
                "field.constraint_intersection_empty",
                pointer,
                "The declared field multiplicity has no permitted value count."));
        }

        return minimum;
    }

    private static void RequireConditionExpression(FieldDefinition field, int index, List<FieldRefusal> refusals)
    {
        if (field.RequiredCondition is { ValueKind: not JsonValueKind.Object })
            refusals.Add(new("field.required_condition_invalid", $"/fields/{index}/required_condition",
                "A required condition is a Rules expression, never a boolean."));
    }

    // IFieldDomainRuntime counts absence/null as zero, a scalar as one and an array by its length. Keep the
    // admitted kind executable on every original scalar. A field and a Structured List row part share this
    // projection, so the schema and the write-time domain check agree on a part as they do on a field.
    private static Dictionary<string, object> ValueShapes(
        (object Schema, AdmittedFieldKind Kind) compiled, FieldConstraintDefinition constraints, int minimum)
    {
        var shapes = new List<object>();
        if (compiled.Kind.ValueShape != FieldScalarValueShape.ContentReference
            && minimum <= 1 && (constraints.MaximumCount is null || constraints.MaximumCount >= 1))
        {
            shapes.Add(compiled.Schema);
        }
        var repeated = new Dictionary<string, object>
        {
            ["type"] = "array",
            ["items"] = compiled.Schema,
            ["minItems"] = minimum,
        };
        if (constraints.MaximumCount is { } maximum)
        {
            repeated["maxItems"] = maximum;
        }
        shapes.Add(repeated);
        if (minimum == 0 && compiled.Kind.ValueShape != FieldScalarValueShape.ContentReference)
        {
            shapes.Add(new Dictionary<string, string> { ["type"] = "null" });
        }
        return new Dictionary<string, object> { ["anyOf"] = shapes };
    }

    // T-1252, DES-0030 section 2.1: the stored value is an array of row objects. Each row carries the reserved
    // identity member beside its part keys, the declared bound is the array's own, and the field runtime refuses a
    // repeated identity because uniqueItems compares whole rows. Returns nothing while any refusal stands.
    private (Dictionary<string, object> Schema, bool Required)? ProjectRows(
        StructuredListDeclaration list, string pointer, List<FieldRefusal> refusals)
    {
        if (_fieldKindRuntime is not IStructuredListRuntime)
        {
            refusals.Add(new("records.field.runtime_required", pointer,
                "A Structured List requires the field runtime to refuse a repeated row identity."));
        }

        var rowProperties = new Dictionary<string, object>(StringComparer.Ordinal)
        {
            [StructuredListDeclaration.RowIdentityKey] = new Dictionary<string, object> { ["type"] = "string", ["minLength"] = 1 },
        };
        var rowRequired = new List<string> { StructuredListDeclaration.RowIdentityKey };
        foreach (var (part, partIndex) in (list.Parts ?? []).Select((part, partIndex) => (part, partIndex)))
        {
            var binding = $"{pointer}/parts/{partIndex}/binding";
            var bound = BindField(part.Binding, binding, refusals);
            var minimum = Multiplicity(part.Binding?.Constraints, binding + "/constraints", refusals);
            if (bound is { } compiled)
            {
                // Row-level attachments are deferred (DES-0030 section 2.1). A kind's governance values are creation
                // defaults for a Records field (records-ck-38); a part declares none, so they do not bar the kind.
                if (compiled.Kind.ValueShape == FieldScalarValueShape.ContentReference)
                    refusals.Add(new("records.structured_list.attachment_part", binding + "/kind",
                        "Row-level attachments are not admitted in a Structured List."));
                if (refusals.Count == 0)
                {
                    rowProperties.Add(part.FieldKey, ValueShapes(compiled, part.Binding!.Constraints, minimum));
                    if (minimum > 0)
                    {
                        rowRequired.Add(part.FieldKey);
                    }
                }
            }
            else if (part.Reference is { } reference && refusals.Count == 0)
            {
                // A reference part names one record in every row; the row is the party in its role.
                rowProperties.Add(part.FieldKey, ReferenceSchema(reference));
                rowRequired.Add(part.FieldKey);
            }
        }

        if (refusals.Count != 0)
        {
            return null;
        }

        var minimumRows = Math.Max(list.Constraints.MinimumCount, list.Constraints.Required ? 1 : 0);
        var rows = new Dictionary<string, object>
        {
            ["type"] = "array",
            [StructuredListIdentityKeyword.KeywordName] = true,
            ["minItems"] = minimumRows,
            ["maxItems"] = list.Constraints.MaximumCount!.Value,
            ["items"] = new Dictionary<string, object>
            {
                ["type"] = "object",
                ["properties"] = rowProperties,
                ["required"] = rowRequired,
                ["additionalProperties"] = false,
            },
        };
        return (rows, minimumRows > 0);
    }

    /// <summary>
    /// Reproduces only the scalar projection emitted by compiler 5ec3cf53 before the T616 multiplicity correction.
    /// Intended solely to bind an existing stored schema identity: current admission must still succeed, and callers
    /// must register the current candidate first and only after its successful nonmatch register this candidate,
    /// comparing the configured registry's returned opaque identity with the row's original identity (Q36).
    /// Writes and publications use CompileAsync.
    /// </summary>
    /// <param name="candidate">The exact immutable published definition being read.</param>
    /// <param name="previousVersion">The existing identity validator's previous-version context, when applicable.</param>
    /// <param name="fieldDomainScope">The real tenant/principal scope for Trait narrowing admission.</param>
    /// <param name="cancellationToken">Cancellation for current admission and Trait narrowing.</param>
    internal async ValueTask<RecordTypeSchemaDraft> CompilePreT616ScalarForStoredReadAsync(
        RecordTypeDefinition candidate, RecordTypeDefinition? previousVersion,
        FieldDomainScope? fieldDomainScope = null, CancellationToken cancellationToken = default)
    {
        var admitted = await CompileAsync(candidate, previousVersion, fieldDomainScope, cancellationToken).ConfigureAwait(false);
        if (admitted.JsonSchemaText is null) return admitted;

        // This is the complete known 5ec scalar projection, not a relaxation of current admission. In particular,
        // reference/unbound fields and field order keep their original representation and no required list existed.
        var refusals = new List<FieldRefusal>();
        var properties = new Dictionary<string, object>(StringComparer.Ordinal);
        foreach (var (field, index) in (candidate.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (BindField(field.Binding, $"/fields/{index}/binding", refusals) is { } compiled)
                properties.Add(field.FieldKey, compiled.Schema);
            else if (field.Binding is null)
                properties.Add(field.FieldKey, field.Reference is { } reference
                    ? ReferenceSchema(reference)
                    : new Dictionary<string, string> { ["type"] = "string" });
        }
        if (refusals.Count != 0) return new(null, refusals.AsReadOnly());
        var document = new Dictionary<string, object>
        {
            ["$schema"] = "https://json-schema.org/draft/2020-12/schema",
            ["type"] = "object",
            ["properties"] = properties,
            ["additionalProperties"] = false,
        };
        return new(JsonSerializer.Serialize(document), []);
    }

    // A field without a binding declares no constraint, so each member takes the absent meaning the
    // contract documents (Harborline.Contracts FieldDefinitions.cs FieldConstraintDefinition params):
    // not always required, no minimum, no finite maximum, no read roles, no value domain. The field
    // runtime then decides whether that widens the slot; Records never skips the proof.
    private static readonly FieldConstraintDefinition Unconstrained = new(false, 0, null, [], null);

    private async ValueTask NarrowTraitBindingsAsync(
        RecordTypeDefinition candidate,
        FieldDomainScope? fieldDomainScope,
        List<FieldRefusal> refusals,
        CancellationToken cancellationToken)
    {
        var fields = new Dictionary<string, FieldDefinition>(StringComparer.Ordinal);
        foreach (var field in candidate.Fields ?? [])
        {
            fields.TryAdd(field.FieldKey, field);
        }

        foreach (var (reference, traitIndex) in (candidate.Traits ?? []).Select((trait, index) => (trait, index)))
        {
            var trait = _intentValidator.ResolveTrait(reference.TraitId, reference.Version);
            if (trait is null)
            {
                continue;
            }

            foreach (var (binding, bindingIndex) in (reference.SlotBindings ?? []).Select((binding, index) => (binding, index)))
            {
                var slot = (trait.Slots ?? []).FirstOrDefault(candidateSlot => candidateSlot.SlotKey == binding.SlotKey);
                if (slot is null || !fields.TryGetValue(binding.FieldKey, out var field))
                {
                    continue;
                }

                var pointer = $"/traits/{traitIndex}/slot_bindings/{bindingIndex}";
                if (_fieldDomainRuntime is null || fieldDomainScope is null)
                {
                    refusals.Add(new(
                        "records.field.runtime_required",
                        pointer,
                        "A Trait Slot binding requires the field runtime and its domain scope to prove it does not widen the slot."));
                    continue;
                }

                try
                {
                    await _fieldDomainRuntime.NarrowAsync(
                        slot.Constraints,
                        field.Binding?.Constraints ?? Unconstrained,
                        fieldDomainScope,
                        pointer,
                        cancellationToken).ConfigureAwait(false);
                }
                catch (FieldAdmissionException exception)
                {
                    refusals.AddRange(exception.Refusals);
                }
            }
        }
    }

    // L1426 / ADR-0054: a stored reference is qualified, carrying the target's type with its id. A type-targeted
    // reference pins the type; a class or trait target admits any type here, and membership is checked at write time.
    private static object ReferenceSchema(RecordReferenceDefinition reference)
    {
        object type = string.IsNullOrWhiteSpace(reference.TargetTypeId)
            ? new Dictionary<string, object> { ["type"] = "string", ["minLength"] = 1 }
            : new Dictionary<string, object> { ["const"] = reference.TargetTypeId };
        var qualified = new Dictionary<string, object>
        {
            ["type"] = "object",
            ["properties"] = new Dictionary<string, object>
            {
                ["type"] = type,
                ["id"] = new Dictionary<string, object> { ["type"] = "string", ["minLength"] = 1 },
            },
            ["required"] = new[] { "type", "id" },
            ["additionalProperties"] = false,
        };
        return reference.Cardinality == ReferenceCardinality.Many
            ? new Dictionary<string, object> { ["type"] = "array", ["items"] = qualified }
            : qualified;
    }

    // records-ck-38 / ADR 0095 ruling 3: the clock field must be this type's own and its bound kind revision must
    // declare the retention_clock capability. Records checks the capability's presence only; the date/time
    // meaning belongs to the kind's schema.
    private static void ValidateRetentionClock(
        RecordTypeDefinition candidate,
        IReadOnlyDictionary<string, AdmittedFieldKind> boundKinds,
        List<FieldRefusal> refusals)
    {
        if (candidate.RetentionClockFieldId is not { } clock)
        {
            return;
        }

        if (!(candidate.Fields ?? []).Any(field => string.Equals(field.FieldKey, clock, StringComparison.Ordinal)))
        {
            refusals.Add(new(
                "records.retention.clock_field_unresolved",
                "/retention_clock_field_id",
                "The retention clock must name a field owned by this Record Type."));
            return;
        }

        if (!boundKinds.TryGetValue(clock, out var kind)
            || !(kind.Capabilities ?? []).Contains(FieldKindCapability.RetentionClock))
        {
            refusals.Add(new(
                "records.retention.clock_capability_absent",
                "/retention_clock_field_id",
                "The retention clock field's bound kind revision does not declare the retention_clock capability."));
        }
    }

    // The kind's schema and the value domain's source count are the field runtime's rules;
    // Records only routes each binding to them and keeps the authored pointer. An unbound field returns null.
    private (object Schema, AdmittedFieldKind Kind)? BindField(FieldBindingDefinition? binding, string pointer, List<FieldRefusal> refusals)
    {
        if (binding is null)
        {
            return null;
        }

        if (_fieldKindRuntime is null || _valueDomainAdmission is null)
        {
            refusals.Add(new(
                "records.field.runtime_required",
                pointer,
                "A bound field requires the field runtime to admit its kind and value domain."));
            return null;
        }

        if (binding.Constraints?.ValueDomain is { } domain)
        {
            refusals.AddRange(_valueDomainAdmission.Validate(domain, pointer + "/constraints/value_domain"));
        }

        try
        {
            var compiled = _fieldKindRuntime.Bind(binding.Kind, pointer + "/kind");
            return (compiled.JsonSchema, compiled.Kind);
        }
        catch (FieldAdmissionException exception)
        {
            refusals.AddRange(exception.Refusals);
            return null;
        }
    }
}
