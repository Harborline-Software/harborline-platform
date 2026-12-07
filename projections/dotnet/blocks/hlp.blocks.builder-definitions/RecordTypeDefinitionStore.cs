using System.Text;
using System.Text.Json;
using Harborline.Contracts.Authorization;
using Harborline.Contracts.Fields;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.RuleEngine.Compilation;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>A new Record Type as its author describes it. The caller never supplies its id.</summary>
/// <param name="Tenant">The owning tenant.</param>
/// <param name="Section">The catalogue section that scopes the minted id.</param>
/// <param name="Name">The author-facing name the id is derived from.</param>
/// <param name="Version">The first draft's semantic version.</param>
/// <param name="Fields">The fields owned by the type.</param>
/// <param name="Contract">The authored definition contract version.</param>
/// <param name="Traits">The exact Trait revisions and their slot bindings.</param>
/// <param name="RetentionClockFieldId">The <c>field_key</c> of the field whose date starts the retention clock.</param>
/// <param name="ClassId">The type's one Class, required before publication.</param>
/// <param name="RecordClass">Reference, master or transactional, required before publication.</param>
/// <param name="PackageId">The owning package, required before publication.</param>
/// <param name="Requires">The declared package dependencies, each <c>pack-key@interfaceVersion</c>.</param>
/// <param name="Exposes">The target-side declaration, when other packages may reference the type.</param>
/// <param name="CreationGate">The type's creation gate; absent is <c>form_only</c> (records-ck-22).</param>
/// <param name="CreationRoleId">For a <c>role</c> gate, the one creation role (decision D1).</param>
public sealed record NewRecordType(
    string Tenant,
    string Section,
    string Name,
    string Version,
    IReadOnlyList<FieldDefinition> Fields,
    DefinitionContractVersion? Contract,
    IReadOnlyList<TraitReference>? Traits = null,
    string? RetentionClockFieldId = null,
    string? ClassId = null,
    RecordClass? RecordClass = null,
    string? PackageId = null,
    IReadOnlyList<RecordsRequirement>? Requires = null,
    RecordsExposure? Exposes = null,
    RecordCreationGate? CreationGate = null,
    string? CreationRoleId = null)
{
    /// <summary>The authored amendment constraint; null takes the reason-required default on creation only.</summary>
    public RecordAmendmentPolicy? AmendmentPolicy { get; init; }

    /// <summary>The authored history declaration; null takes <c>enabled</c> on creation only.</summary>
    public RecordHistoryPolicy? HistoryPolicy { get; init; }

    /// <summary>The type's category tags (records-ck-23); null or empty means none.</summary>
    public IReadOnlyList<string>? Categories { get; init; }
}

/// <summary>A created Record Type draft and the id the authoring boundary minted for it.</summary>
public sealed record RecordTypeDraft(string RecordTypeId, DefinitionRevision Revision);

/// <summary>A published Record Type and the schema its records validate against.</summary>
/// <param name="Revision">The published catalogue revision.</param>
/// <param name="Schema">The registered schema compiled from exactly the published body.</param>
public sealed record RecordTypePublication(DefinitionRevision Revision, Schema Schema)
{
    /// <summary>
    /// Advisory policy warnings computed from the published body by <see cref="RecordTypeDefinitionStore.PublishAsync"/>,
    /// including on replay. Empty for <see cref="RecordTypeDefinitionStore.ResolvePublishedSchemaAsync"/>: binding is not
    /// publication. Warnings are never refusals or authoring diagnostics.
    /// </summary>
    public IReadOnlyList<RecordTypePolicyWarning> PolicyWarnings { get; init; } = [];
}

/// <summary>One advisory publication warning, independent of admission and its refusal report.</summary>
/// <param name="Code">The stable warning code.</param>
/// <param name="Pointer">The RFC 6901 pointer of the unset policy.</param>
public sealed record RecordTypePolicyWarning(string Code, string Pointer)
{
    /// <summary>The attachment field named by a store-limit warning.</summary>
    public string? FieldKey { get; init; }
    /// <summary>The pack's unchanged byte limit.</summary>
    public long? DeclaredLimitBytes { get; init; }
    /// <summary>The installing store's byte limit.</summary>
    public long? StoreLimitBytes { get; init; }
}

/// <summary>The Records installation verdict, with advisory warnings separate from refusals.</summary>
public sealed record RecordTypeInstallReport(DefinitionAdmissionPhase Stage, IReadOnlyList<DefinitionRefusal> Refusals)
{
    /// <summary>Advisories that do not refuse installation or rewrite the pack.</summary>
    public IReadOnlyList<RecordTypePolicyWarning> Warnings { get; init; } = [];
    /// <summary>Projects the unchanged shared refusal envelope for consumers that need only admission.</summary>
    public static implicit operator DefinitionRefusalReport(RecordTypeInstallReport report) => new(report.Stage, report.Refusals);
}

/// <summary>
/// Current-state content and publication-readiness diagnostics for one Record Type body, computed by
/// <see cref="RecordTypeDefinitionStore.PreflightAsync"/> without writing anything (T-618). It is not a publication
/// verdict: it carries no revision, replay, expected-revision or head fence, receipt or authorization.
/// </summary>
/// <param name="Document">The canonical materialized document; null when the run stops before kind defaults apply.</param>
/// <param name="Refusals">Every computable refusal in stage order, the first occurrence per code, pointer and target.</param>
/// <param name="JsonSchemaText">The draft schema when the body compiles, even beside other refusals; never registered.</param>
/// <param name="Warnings">The publication-warning preview; never refusals.</param>
public sealed record RecordTypePreflight(RecordTypeDocument? Document, IReadOnlyList<DefinitionRefusal> Refusals,
    string? JsonSchemaText, IReadOnlyList<RecordTypePolicyWarning> Warnings)
{
    /// <summary>The stage every refusal is reported at: publication.</summary>
    public DefinitionAdmissionPhase Stage => DefinitionAdmissionPhase.Publish;
}

/// <summary>
/// Composes Records admission (DES-0015) with the shared versioned-definition store under
/// <see cref="DefinitionKind.Records"/> (T-615). It is the production authoring boundary for Record Types:
/// <see cref="CreateDraftAsync"/> mints each id from a section and a name, and every later save names an id
/// that boundary minted. The catalogue key is the tenant and the <c>record_type_id</c>; the immutable version
/// id is the definition's semantic version. This type adds no second catalogue.
/// </summary>
/// <remarks>
/// The store's own validator (<see cref="Admission"/>) is synchronous and structural. The schema compile is
/// asynchronous because the field runtime proves trait-slot narrowing, so this type runs it before handing a
/// snapshot to the store, fenced on the same expected revision the store commits at. Every refusal, structural
/// or compiled, is raised before the store or the schema registry changes. Publication registers the compiled
/// schema before the store makes the version visible, so a published version always has its schema.
/// </remarks>
public sealed class RecordTypeDefinitionStore
{
    private readonly IVersionedDefinitionStore _store;
    private readonly RecordTypeSchemaCompiler _compiler;
    private readonly RecordFieldDefaults _defaults;
    private readonly ISchemaRegistry _registry;
    private readonly DefinitionContractWindow _window;
    private readonly FieldDomainScope? _fieldDomainScope;
    private readonly RoleVocabulary? _roles;

    /// <summary>
    /// Wraps a host's shared store. The host registers <see cref="Admission"/> for
    /// <see cref="DefinitionKind.Records"/> with the same validator the compiler uses. <paramref name="roles"/> is Access's
    /// role vocabulary a <c>role</c> gate's <c>creation_role_id</c> (decision D1) and each field's <c>write_role_id</c>
    /// (records-ck-14) resolve through at publication; absent, publishing a role-gated type refuses
    /// <c>records.creation_role.unknown</c>, publishing a type with a field write role refuses
    /// <c>records.write_role.unknown</c>, and diagnostics skip the check.
    /// </summary>
    public RecordTypeDefinitionStore(IVersionedDefinitionStore store, RecordTypeSchemaCompiler compiler,
        RecordFieldDefaults defaults, ISchemaRegistry registry, DefinitionContractWindow window,
        FieldDomainScope? fieldDomainScope = null, RoleVocabulary? roles = null)
    {
        ArgumentNullException.ThrowIfNull(store);
        ArgumentNullException.ThrowIfNull(compiler);
        ArgumentNullException.ThrowIfNull(defaults);
        _defaults = defaults;
        ArgumentNullException.ThrowIfNull(registry);
        ArgumentNullException.ThrowIfNull(window);
        _store = store;
        _compiler = compiler;
        _registry = registry;
        _window = window;
        _fieldDomainScope = fieldDomainScope;
        _roles = roles;
    }

    /// <summary>
    /// The store validator for <see cref="DefinitionKind.Records"/>: the body parses as a Record Type, its
    /// contract is inside the window, it names the catalogue's tenant (Author and Publish; an installing host
    /// supplies its own tenant), its id is the catalogue key and is scoped by its section, and the Records
    /// identity rules hold. It never resolves a schema or touches a registry.
    /// </summary>
    public static DefinitionAdmission Admission(DefinitionContractWindow window, RecordsIntentValidator validator)
    {
        ArgumentNullException.ThrowIfNull(window);
        ArgumentNullException.ThrowIfNull(validator);
        return (document, phase) => Fenced(Structural(document, phase, window, validator), phase);
    }

    /// <summary>
    /// The store validator for <see cref="DefinitionKind.Records"/> over stored Traits (T-615/trait-definition-store; ADR-0207
    /// decision 1), which a host registers among the store's catalogue admissions in place of <see cref="Admission"/>. It
    /// applies the same rules, resolving each declared Trait through a <see cref="StoredTraitSource"/> over the store's own read of
    /// the document's tenant, so a Trait not published at exactly the declared version refuses
    /// <c>records.trait.version_unresolved</c>. At publication a Trait of another package refuses
    /// <c>records.trait.cross_package_join</c> (records-ck-45): every entry path, wrapper or raw store, is refused.
    /// </summary>
    public static DefinitionCatalogueAdmission CatalogueAdmission(DefinitionContractWindow window)
    {
        ArgumentNullException.ThrowIfNull(window);
        return (document, phase, resolvePublished) =>
        {
            var traits = new StoredTraitSource(document.Key.Tenant, resolvePublished);
            return Fenced(Structural(document, phase, window, new RecordsIntentValidator(traits), traits, pins: true), phase);
        };
    }

    /// <summary>
    /// The store's dependency derivation for <see cref="DefinitionKind.Records"/> (DES-0004 §2; L769), which the host
    /// registers beside <see cref="Admission"/>. A published Record Type depends on its Class (<c>class_id</c>), on each
    /// Trait revision it declares (<c>traits</c>), on each reference's one target (<c>reference_target_type_id</c> or
    /// <c>reference_target_class_id</c>), and on a reference's required Trait (<c>reference_trait_id</c>). A pinned
    /// cross-package reference, and a pinned join of another package's Trait (records-ck-45), is
    /// <see cref="DefinitionDependencyKind.Declared"/> at its pinned version, since publication admits it only where the
    /// envelope requires the package and the target exposes itself; every other edge is
    /// <see cref="DefinitionDependencyKind.Derived"/>. A required Trait is pinned to the revision a target type declares and
    /// is unpinned on a Class target, whose members are checked per record. The edge set is definition grain: repeats collapse.
    /// A Class or target type with no published head refuses <c>records.class.unresolved</c> or
    /// <c>records.reference.target_unresolved</c>, and a target type that does not declare a required Trait refuses
    /// <c>records.reference.trait_absent</c>, each at the referencing member; a declared Trait was resolved by admission.
    /// </summary>
    public static DefinitionDependencyDerivation Dependencies { get; } = DeriveDependencies;

    private static IReadOnlyList<DefinitionDependency> DeriveDependencies(DefinitionDocument published,
        Func<DefinitionKey, DefinitionRevision?> publishedHead)
    {
        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(published.BodyJson));
        var tenant = published.Key.Tenant;
        var from = new CatalogueDefinitionReference(CatalogueDefinitionType.RecordType, published.Key.DefinitionId, published.Version);
        var edges = new List<DefinitionDependency>();
        var refusals = new List<DefinitionRefusal>();
        void Edge(string type, string id, string? version, DefinitionDependencyKind kind, string reason)
            => edges.Add(new(from, new(type, id, version), kind, reason));

        if (publishedHead(ClassDefinitionStore.KeyOf(tenant, document.ClassId!)) is null)
            refusals.Add(new("records.class.unresolved", "/class_id"));
        else
            Edge(CatalogueDefinitionType.Class, document.ClassId!, null, DefinitionDependencyKind.Derived, "class_id");
        foreach (var trait in document.Traits ?? [])
            Edge(CatalogueDefinitionType.Trait, trait.TraitId, trait.Version,
                trait.Pin is null ? DefinitionDependencyKind.Derived : DefinitionDependencyKind.Declared, "traits");
        // Plain locals rather than `is not { } x` pattern variables keep each statement independently mutable. Admission has
        // already refused a body without fields (records.document_invalid at /fields).
        foreach (var (reference, pointer) in ReferenceSites(document))
        {
            var target = TargetOf(reference);
            var typeTarget = target.Kind == DefinitionKind.Records;
            var self = typeTarget && StringComparer.Ordinal.Equals(target.Id, document.RecordTypeId);
            var head = publishedHead(new(tenant, target.Kind, target.Id));
            if (!self && head is null)
            {
                refusals.Add(new("records.reference.target_unresolved", pointer + "/" + target.Member));
                continue;
            }
            Edge(target.CatalogueType, target.Id, reference.Pin?.Version,
                reference.Pin is null ? DefinitionDependencyKind.Derived : DefinitionDependencyKind.Declared, "reference_" + target.Member);
            var required = reference.RequiredTraitId;
            if (required is null)
                continue;
            if (!typeTarget)
            {
                Edge(CatalogueDefinitionType.Trait, required, null, DefinitionDependencyKind.Derived, "reference_trait_id");
                continue;
            }
            var declared = (self ? document.Traits : RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(head!.Document.BodyJson)).Traits)
                ?.FirstOrDefault(trait => StringComparer.Ordinal.Equals(trait.TraitId, required));
            if (declared is null)
                refusals.Add(new("records.reference.trait_absent", pointer + "/required_trait_id"));
            else
                Edge(CatalogueDefinitionType.Trait, required, declared.Version, DefinitionDependencyKind.Derived, "reference_trait_id");
        }
        if (refusals.Count > 0)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, refusals);
        return edges.Distinct().ToArray();
    }

    // T-1252: a Structured List row part's reference is an edge of the type as a field's own is. Each is reported at its
    // own declaration, in declaration order; a part of a part is not read, because admission refuses a nested list. It
    // tolerates a null field, part or part list, since the install refusal path reads a body admission has just refused.
    private static IEnumerable<(RecordReferenceDefinition Reference, string Pointer)> ReferenceSites(RecordTypeDocument document)
    {
        foreach (var (field, index) in (document.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (field?.Reference is { } reference)
                yield return (reference, $"/fields/{index}/reference");
            if (field?.StructuredList is not { } list)
                continue;
            foreach (var (part, partIndex) in (list.Parts ?? []).Select((part, partIndex) => (part, partIndex)))
                if (part?.Reference is { } partReference)
                    yield return (partReference, $"/fields/{index}/structured_list/parts/{partIndex}/reference");
        }
    }

    // records-ck-10, records-ck-46: a reference's one target, as its member name, catalogue type and definition kind. A
    // reference naming no target or several (target_ambiguous) reads as its type target; admission has refused it.
    private static (string Id, string Member, string CatalogueType, DefinitionKind Kind) TargetOf(RecordReferenceDefinition reference)
        => !string.IsNullOrWhiteSpace(reference.TargetClassId)
            ? (reference.TargetClassId!, "target_class_id", CatalogueDefinitionType.Class, DefinitionKind.Classes)
            : !string.IsNullOrWhiteSpace(reference.TargetTraitId)
                ? (reference.TargetTraitId!, "target_trait_id", CatalogueDefinitionType.Trait, DefinitionKind.Traits)
                : (reference.TargetTypeId ?? "", "target_type_id", CatalogueDefinitionType.RecordType, DefinitionKind.Records);

    // records-ck-46; ADR-0207 decisions 4 and 9: a Trait target is grammar a draft may hold, but publication and installation
    // refuse it until T-615/trait-target-resolution-and-history lifts this, after every decision 9 proof passes. The write check
    // beneath it is built; nothing can publish a definition that reaches it.
    private static IEnumerable<DefinitionRefusal> TraitTargetRefusals(RecordTypeDocument? document)
        => document is null ? [] : ReferenceSites(document)
            .Where(site => site.Reference.TargetTraitId is not null)
            .Select(site => new DefinitionRefusal("records.reference.trait_target_unavailable", site.Pointer + "/target_trait_id"));

    // The store's registered admission: Structural, plus the Trait-target refusal at every phase but authoring, so a raw store
    // publish or install is refused as the wrapper's is.
    private static IReadOnlyList<DefinitionRefusal> Fenced((RecordTypeDocument? Parsed, IReadOnlyList<DefinitionRefusal> Refusals) structural,
        DefinitionAdmissionPhase phase)
        => phase == DefinitionAdmissionPhase.Author ? structural.Refusals : [.. structural.Refusals, .. TraitTargetRefusals(structural.Parsed)];

    /// <summary>The shared-store key for one tenant's Record Type.</summary>
    public static DefinitionKey KeyOf(string tenant, string recordTypeId) => new(tenant, DefinitionKind.Records, recordTypeId);

    /// <summary>
    /// The authoring boundary that creates a Record Type (L102, DES-0015 K5). It mints the id as
    /// <c>section.name-slug</c>, so the same name in two sections is two types, and refuses
    /// <c>records.identity.record_type_id_collision</c> when the section already holds that id rather than
    /// sequencing a near-duplicate. A replay of the same request returns the original draft. Only this creation path
    /// supplies an absent amendment or history policy (reason required and history enabled, ADR-0097).
    /// </summary>
    public async ValueTask<RecordTypeDraft> CreateDraftAsync(NewRecordType request, string requestId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var recordTypeId = RecordsCatalogueIdentity.Mint(request.Section, request.Name);
        var document = Materialize(new RecordTypeDocument(
            new(request.Tenant, request.Section, request.Contract, request.PackageId, request.Requires, request.Exposes),
            request.Name!, recordTypeId, request.Fields, request.Traits, request.RetentionClockFieldId,
            request.ClassId, request.RecordClass, request.CreationGate, request.CreationRoleId)
        {
            AmendmentPolicy = request.AmendmentPolicy ?? new(true),
            HistoryPolicy = request.HistoryPolicy ?? RecordHistoryPolicy.Enabled,
            Categories = request.Categories,
        });
        var candidate = await AdmitAsync(Catalogue(document, recordTypeId, request.Version), DefinitionAdmissionPhase.Author,
            cancellationToken).ConfigureAwait(false);
        return new(recordTypeId, await RecordsCatalogueIdentity.CreateAsync(_store, candidate.Document, requestId,
            "record_type_id", cancellationToken).ConfigureAwait(false));
    }

    /// <summary>
    /// Saves a draft of the Record Type <paramref name="recordTypeId"/>, which the authoring boundary must
    /// already have minted: an id with no catalogue stream, constructed by a client, refuses
    /// <c>records.identity.record_type_id_unminted</c>. A body naming any other id refuses
    /// <c>records.identity.record_type_id_immutable</c>; a different id is a different definition. An omitted policy carries
    /// forward the latest stream revision's declaration. A legacy stream without one remains absent; save never defaults.
    /// </summary>
    public async ValueTask<DefinitionRevision> SaveDraftAsync(string recordTypeId, RecordTypeDocument document,
        string version, long expectedRevision, string requestId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(document);
        var materialized = Materialize(document);
        var catalogue = Catalogue(materialized, recordTypeId, version);
        var candidate = await AdmitAsync(catalogue, DefinitionAdmissionPhase.Author, cancellationToken).ConfigureAwait(false);
        var history = await _store.ListHistoryAsync(catalogue.Key, cancellationToken).ConfigureAwait(false);
        if (history.Count == 0)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Author,
                [new("records.identity.record_type_id_unminted", "/record_type_id")]);
        if (materialized.AmendmentPolicy is null || materialized.HistoryPolicy is null)
        {
            // At an accepted fresh save the expected revision is the latest. For an exact retry after later saves,
            // use that original observation so policy carry-forward cannot change the replay payload. Any stale
            // non-replay is still refused by the shared store's fence, before it can overwrite a newer declaration.
            var observed = history.LastOrDefault(revision => revision.Revision == expectedRevision) ?? history[^1];
            var latest = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(observed.Document.BodyJson));
            // Only policies change here; the grammar above is already compiled. The shared store re-admits the final
            // body and fences it at expectedRevision, so a concurrent policy change cannot be silently overwritten.
            candidate.Document = Catalogue(materialized with
            {
                AmendmentPolicy = materialized.AmendmentPolicy ?? latest.AmendmentPolicy,
                HistoryPolicy = materialized.HistoryPolicy ?? latest.HistoryPolicy,
            }, recordTypeId, version);
        }
        return await _store.SaveDraftAsync(candidate.Document, expectedRevision, requestId, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Compiles the stored version, registers exactly the compiled schema, then immutably publishes it. A registry
    /// failure (a fault, cancellation, or a schema over the registry's size limit) therefore leaves nothing
    /// published. Registration is content-addressed and idempotent, so a replay re-registers harmlessly. A stale
    /// <paramref name="expectedRevision"/> refuses before registration; one that goes stale between that check and
    /// the store's own fence is still refused by the store, leaving at most an unreferenced registered schema. The
    /// store commits only at <paramref name="expectedRevision"/>, so the published body is the one compiled.
    /// Referenced published heads are fenced atomically at that commit. A head that changes after schema
    /// registration refuses publication and may leave an unreferenced content-addressed schema. Exact request
    /// replays recover the committed body and original target observations before consulting live heads.
    /// </summary>
    public async ValueTask<RecordTypePublication> PublishAsync(string tenant, string recordTypeId, string version,
        long expectedRevision, string requestId, CancellationToken cancellationToken = default)
    {
        var key = KeyOf(tenant, recordTypeId);
        var replay = await _store.GetPublicationReplayAsync(key, version, expectedRevision, requestId, cancellationToken)
            .ConfigureAwait(false);
        if (replay is not null)
        {
            // Conditions are observations belonging to the first committed operation, not new input
            // from a retry. Recover its immutable body before consulting any live target catalogue.
            var replayAdmission = await AdmitAsync(replay.Document, DefinitionAdmissionPhase.Publish, cancellationToken)
                .ConfigureAwait(false);
            var replaySchema = await _registry.RegisterAsync(replayAdmission.JsonSchemaText, cancellationToken: cancellationToken)
                .ConfigureAwait(false);
            return new(replay, replaySchema) { PolicyWarnings = PublicationPolicyWarnings(replay.Document) };
        }
        var history = await _store.ListHistoryAsync(key, cancellationToken).ConfigureAwait(false);
        var source = history.LastOrDefault(revision => revision.Document.VersionId == version)
            ?? throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("definition.not_found", "/versionId")]);

        var admitted = await AdmitAsync(source.Document, DefinitionAdmissionPhase.Publish, cancellationToken, publishing: true)
            .ConfigureAwait(false);
        // The registered validator cannot see other definitions, so this boundary resolves the type's catalogue
        // edges before the store publishes: its home (records-ck-18) and every reference target (records-ck-10).
        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(source.Document.BodyJson));
        var conditions = new List<DefinitionPublishedHeadCondition>();
        var unresolved = await ResolveCatalogueEdgesAsync(tenant, document, cancellationToken, conditions, publishing: true).ConfigureAwait(false);
        if (unresolved.Count > 0)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, unresolved);
        // A published source is a replay, which the store answers from its record at any revision.
        if (source.Status != DefinitionStatus.Published && history[^1].Revision != expectedRevision)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("definition.revision_conflict", "/expectedRevision")]);
        var schema = await _registry.RegisterAsync(admitted.JsonSchemaText, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        try
        {
            var published = await _store.PublishAsync(key, version, expectedRevision, requestId, conditions, cancellationToken)
                .ConfigureAwait(false);
            return new(published, schema) { PolicyWarnings = PublicationPolicyWarnings(published.Document) };
        }
        catch (DefinitionRefusalException refused) when (refused.Refusals.Any(item => item.Code == "definition.published_head_conflict"))
        {
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, refused.Refusals.Select(item =>
                item.Code == "definition.published_head_conflict" ? new DefinitionRefusal("records.reference.pin_stale", item.Pointer) : item).ToArray());
        }
    }

    /// <summary>
    /// Authoring diagnostics (records-ck-41): every catalogue-edge refusal publication would raise against current state,
    /// a Trait join's permission and pin (records-ck-45) included, reported at the Author stage without writing anything.
    /// </summary>
    public async ValueTask<DefinitionRefusalReport> DiagnoseAsync(string tenant, RecordTypeDocument document,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(document);
        var refusals = await ResolveCatalogueEdgesAsync(tenant, document, cancellationToken).ConfigureAwait(false);
        refusals.AddRange(TraitTargetRefusals(document));
        if (document.Traits is { Count: > 0 } declared && !string.IsNullOrWhiteSpace(tenant))
            refusals.AddRange(CrossPackageTraits(document,
                await StoredTraitSource.LoadAsync(_store, tenant, declared, cancellationToken).ConfigureAwait(false), pins: true));
        return new(DefinitionAdmissionPhase.Author, refusals);
    }

    /// <summary>
    /// The no-write preview (T-618): every refusal publication would raise for <paramref name="document"/> against current
    /// state, with the draft schema and the publication warnings, and nothing written, registered or published. Each
    /// stage runs only when its prerequisite holds: typed completeness and canonical form, the envelope's presence and
    /// tenant, kind defaults, Publish-phase structure, then the draft compile, the catalogue edges and the warnings. It
    /// takes no record type id, so the catalogue identity checks of <see cref="SaveDraftAsync"/> stay outside it. A blank
    /// tenant, a null document and a field domain scope for another tenant are caller or host faults, thrown before any
    /// read; the host validates the tenant and binds the role vocabulary to it. Dependency faults and cancellation propagate.
    /// </summary>
    public async ValueTask<RecordTypePreflight> PreflightAsync(string tenant, RecordTypeDocument document,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenant);
        ArgumentNullException.ThrowIfNull(document);
        if (_fieldDomainScope is { } scope && !StringComparer.Ordinal.Equals(scope.Tenant.Value, tenant))
            throw new InvalidOperationException("The store's field domain scope belongs to another tenant.");

        if (RecordTypeDefinitionJson.FirstMissing(document) is { } missing)
            return Stopped(new("records.document_invalid", missing));
        // The canonical serializer also throws ArgumentException for kind parameter keys that differ only by case.
        try { RecordTypeDefinitionJson.SerializeCanonical(document); }
        catch (Exception exception) when (exception is JsonException or ArgumentException)
        {
            return Stopped(new("records.document_invalid", ""));
        }
        if (document.Envelope is null)
            return Stopped(new("records.envelope_required", "/envelope"));
        if (!StringComparer.Ordinal.Equals(document.Envelope.Tenant, tenant))
            return Stopped(new("definition.catalogue_mismatch", "/envelope/tenant"));

        var materialized = Materialize(document);
        // Only its key and body are read; this candidate is never returned, stored, registered or used as an identity.
        var candidate = new DefinitionDocument(KeyOf(tenant, materialized.RecordTypeId ?? ""), "", "",
            Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(materialized)));
        var (compiler, traits) = await WithStoredTraitsAsync(tenant, materialized.Traits?.ToArray(), cancellationToken).ConfigureAwait(false);
        var structural = Structural(candidate, DefinitionAdmissionPhase.Publish, _window, compiler.IntentValidator, traits, pins: true);
        if (structural.Parsed is not { } parsed)
            return new(materialized, Distinct(structural.Refusals), null, []);
        var draft = await compiler.CompileAsync(parsed.ToDefinition(), previousVersion: null, _fieldDomainScope,
            cancellationToken).ConfigureAwait(false);
        var edges = await ResolveCatalogueEdgesAsync(tenant, EdgeLookup(parsed), cancellationToken, publishing: true)
            .ConfigureAwait(false);
        return new(parsed, Distinct(structural.Refusals
                .Concat(draft.Refusals.Select(refusal => new DefinitionRefusal(refusal.Code, refusal.JsonPointer)))
                .Concat(edges)),
            draft.JsonSchemaText, PublicationPolicyWarnings(candidate));

        static RecordTypePreflight Stopped(DefinitionRefusal refusal) => new(null, [refusal], null, []);
    }

    // T-618: publication never resolves the edges of a body admission refused, so the preview resolves only what such a
    // body soundly reaches. A blank class, a reference not naming exactly one target (target_ambiguous) and a blank
    // required trait (trait_invalid) are dropped from this lookup copy instead of resolved against an invented target.
    // Field and part indices and every other member stay, so each pointer is the candidate's own. A Structured List row
    // part's reference is dropped on the same terms (T-1252).
    private static RecordTypeDocument EdgeLookup(RecordTypeDocument document) => document with
    {
        ClassId = string.IsNullOrWhiteSpace(document.ClassId) ? null : document.ClassId,
        Fields = (document.Fields ?? []).Select(field => LookupReference(field.StructuredList is not { } list ? field
            : field with { StructuredList = list with { Parts = list.Parts.Select(LookupReference).ToArray() } })).ToArray(),
    };

    private static FieldDefinition LookupReference(FieldDefinition field) => field.Reference is not { } reference ? field
        : RecordReferenceEligibility.TargetKinds(reference) != 1
            ? field with { Reference = null }
            : reference.RequiredTraitId is { } trait && string.IsNullOrWhiteSpace(trait)
                ? field with { Reference = reference with { RequiredTraitId = null } }
                : field;

    // T-618: the first occurrence of each refusal across and within the preview's stages. The compile re-runs the identity
    // rules Structural already ran; a Target keeps target-bearing refusals at one pointer apart.
    internal static IReadOnlyList<DefinitionRefusal> Distinct(IEnumerable<DefinitionRefusal> refusals)
        => refusals.DistinctBy(refusal => (refusal.Code, refusal.Pointer, refusal.Target)).ToArray();

    /// <summary>
    /// Writes each cross-package reference's pin from current state (records-ck-41): the target's package, id, published
    /// version, body digest and exposed interface version. A same-package reference loses any pin; a target that is
    /// unpublished or unexposed gets none, for publication to refuse. The author saves the result as a draft, and
    /// publication seals it by refusing any pin that no longer matches. A Structured List row part's reference is pinned
    /// as a field's own is (T-1252). A declared Trait of another package is pinned the same way at its exact declared
    /// revision, only when that Trait's exposure allows outside implementation (records-ck-45); any other join loses its pin.
    /// </summary>
    public async ValueTask<RecordTypeDocument> PinReferencesAsync(string tenant, RecordTypeDocument document,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(document);
        var fields = new List<FieldDefinition>();
        foreach (var field in document.Fields ?? [])
        {
            var pinned = await PinAsync(tenant, document, field, cancellationToken).ConfigureAwait(false);
            if (pinned.StructuredList is not { } list)
            {
                fields.Add(pinned);
                continue;
            }
            var parts = new List<FieldDefinition>();
            foreach (var part in list.Parts)
                parts.Add(await PinAsync(tenant, document, part, cancellationToken).ConfigureAwait(false));
            fields.Add(pinned with { StructuredList = list with { Parts = parts } });
        }
        var traits = document.Traits is { Count: > 0 } declared && !string.IsNullOrWhiteSpace(tenant)
            ? await StoredTraitSource.LoadAsync(_store, tenant, declared, cancellationToken).ConfigureAwait(false)
            : null;
        return document with
        {
            Fields = fields,
            Traits = document.Traits?.Select(trait => trait is null ? trait! : trait with { Pin = TraitPin(document, trait, traits) }).ToArray(),
        };
    }

    // records-ck-45: the join's pin from the exact published revision it declares, never a head.
    private static RecordReferencePin? TraitPin(RecordTypeDocument document, TraitReference trait, StoredTraitSource? traits)
        => traits?.Published(trait.TraitId, trait.Version) is { } stored
            && stored.Document.Envelope is { Exposes: { Implementable: true } exposes } envelope
            && !SamePackage(document.Envelope, envelope)
            ? new(envelope.PackageId ?? "", stored.Revision.Document.Key.DefinitionId, stored.Revision.Document.Version,
                CatalogueFieldSource.DigestOf(stored.Revision), exposes.InterfaceVersion)
            : null;

    private async ValueTask<FieldDefinition> PinAsync(string tenant, RecordTypeDocument document, FieldDefinition field,
        CancellationToken cancellationToken)
    {
        if (field.Reference is not { } reference)
            return field;
        var target = await TargetAsync(tenant, document, reference, cancellationToken).ConfigureAwait(false);
        var pin = target is { Revision: { } revision, Envelope.Exposes: { } exposes }
            && !SamePackage(document.Envelope, target.Envelope)
            ? new RecordReferencePin(target.Envelope.PackageId!, revision.Document.Key.DefinitionId, revision.Document.Version,
                CatalogueFieldSource.DigestOf(revision), exposes.InterfaceVersion)
            : null;
        return field with { Reference = reference with { Pin = pin } };
    }

    private async ValueTask<List<DefinitionRefusal>> ResolveCatalogueEdgesAsync(string tenant, RecordTypeDocument document,
        CancellationToken cancellationToken, List<DefinitionPublishedHeadCondition>? conditions = null, bool publishing = false)
    {
        var refusals = new List<DefinitionRefusal>();
        if (document.ClassId is { } classId
            && await _store.GetPublishedHeadAsync(ClassDefinitionStore.KeyOf(tenant, classId), cancellationToken).ConfigureAwait(false) is null)
            refusals.Add(new("records.class.unresolved", "/class_id"));
        refusals.AddRange(RoleRefusals(document, publishing));
        foreach (var (reference, pointer) in ReferenceSites(document))
        {
            if (publishing && reference.TargetTraitId is not null)
                refusals.Add(new("records.reference.trait_target_unavailable", pointer + "/target_trait_id"));
            var target = await TargetAsync(tenant, document, reference, cancellationToken).ConfigureAwait(false);
            if (target is null)
            {
                refusals.Add(new("records.reference.target_unresolved", pointer + "/" + TargetOf(reference).Member));
                continue;
            }

            if (target.Revision is { } observed)
                conditions?.Add(new(observed.Document.Key, observed.Revision, pointer));

            // A required trait is checked against a target type; Class and Trait membership is derived (ADR-0054;
            // records-ck-46), so a Class or Trait target's trait is checked per record at write time.
            if (reference.RequiredTraitId is { } trait && target.Traits is { } traits
                && !traits.Any(declared => StringComparer.Ordinal.Equals(declared.TraitId, trait)))
                refusals.Add(new("records.reference.trait_absent", pointer + "/required_trait_id"));
            refusals.AddRange(CrossPackage(document, reference.Pin, target, pointer));
        }
        return refusals;
    }

    // records-ck-41 / records-auth-38: an edge into another package needs this definition's requires entry for that
    // package, the target's exposure at the same interface version, and a pin equal to the target's current published
    // version, digest and exposure. An edge inside one package carries no pin.
    // The shared K9 check reports at the author stage; Records raises its refusals at its own stage. A Trait join of another
    // package carries the same pin (records-ck-45).
    private static IEnumerable<DefinitionRefusal> CrossPackage(RecordTypeDocument document, RecordReferencePin? referencePin,
        EdgeTarget target, string pointer)
    {
        if (SamePackage(document.Envelope, target.Envelope))
        {
            if (referencePin is not null)
                yield return new("records.reference.pin_unexpected", pointer + "/pin");
            yield break;
        }

        var requires = (document.Envelope?.Requires ?? [])
            .Select(requirement => RecordsRequirement.TryParse(requirement?.Capability, out var package, out var version)
                ? (Package: package, Version: version) : (Package: "", Version: 0))
            .Where(requirement => requirement.Package.Length > 0)
            .ToArray();
        var targetPackage = target.Envelope.PackageId ?? "";
        var revision = target.Revision;
        var current = revision is null ? null
            : new CrossPackageEndpoint(targetPackage, revision.Document.Key.DefinitionId, revision.Document.Version, CatalogueFieldSource.DigestOf(revision));
        if (referencePin is not { } pin)
        {
            yield return new("records.reference.pin_required", pointer + "/pin");
            yield break;
        }

        var report = CrossPackageEdges.Check(requires.Select(requirement => requirement.Package),
            [new(pointer, new(document.Envelope?.PackageId ?? "", document.RecordTypeId, "", ""),
                new(pin.PackageId, pin.DefinitionId, pin.Version, pin.Digest))],
            target.Envelope.Exposes is null || current is null ? [] : [new(targetPackage, [current])],
            "records.reference.dependency_undeclared", "records.reference.not_exposed", "records.reference.pin_stale");
        foreach (var refusal in report.Refusals)
            yield return refusal;
        if (report.Refusals.Count > 0)
            yield break;

        if (!StringComparer.Ordinal.Equals(pin.PackageId, targetPackage) || pin.InterfaceVersion != target.Envelope.Exposes!.InterfaceVersion)
            yield return new("records.reference.pin_stale", pointer);
        else if (!requires.Any(requirement => requirement.Package == targetPackage && requirement.Version == pin.InterfaceVersion))
            yield return new("records.reference.interface_incompatible", pointer);
    }

    private static bool SamePackage(RecordsDefinitionEnvelope? source, RecordsDefinitionEnvelope target)
        => StringComparer.Ordinal.Equals(source?.PackageId ?? "", target.PackageId ?? "");

    // The target's published head, its envelope, and for a type target its declared traits. A self-reference resolves
    // to the type being authored, which has no published revision of its own to pin and is always in its own package.
    private async ValueTask<EdgeTarget?> TargetAsync(string tenant, RecordTypeDocument document, RecordReferenceDefinition reference,
        CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(reference.TargetClassId))
        {
            var head = await _store.GetPublishedHeadAsync(ClassDefinitionStore.KeyOf(tenant, reference.TargetClassId), cancellationToken).ConfigureAwait(false);
            return head is null ? null
                : new(head, RecordsJson.Deserialize<ClassDocument>(Encoding.UTF8.GetBytes(head.Document.BodyJson)).Envelope, null);
        }
        if (!string.IsNullOrWhiteSpace(reference.TargetTraitId))
        {
            var head = await _store.GetPublishedHeadAsync(TraitDefinitionStore.KeyOf(tenant, reference.TargetTraitId), cancellationToken).ConfigureAwait(false);
            return head is null ? null
                : new(head, RecordsJson.Deserialize<TraitDocument>(Encoding.UTF8.GetBytes(head.Document.BodyJson)).Envelope, null);
        }
        if (string.IsNullOrWhiteSpace(reference.TargetTypeId))
        {
            cancellationToken.ThrowIfCancellationRequested();
            return null;
        }
        if (StringComparer.Ordinal.Equals(reference.TargetTypeId, document.RecordTypeId))
            return new(null, document.Envelope, document.Traits ?? []);
        var typeHead = await _store.GetPublishedHeadAsync(KeyOf(tenant, reference.TargetTypeId!), cancellationToken).ConfigureAwait(false);
        if (typeHead is null)
            return null;
        var type = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(typeHead.Document.BodyJson));
        return new(typeHead, type.Envelope, type.Traits ?? []);
    }

    private sealed record EdgeTarget(DefinitionRevision? Revision, RecordsDefinitionEnvelope Envelope, IReadOnlyList<TraitReference>? Traits);

    // D1: a role gate's one creation role, and each field's write role (records-ck-14), resolve through Access's role
    // vocabulary. Publication and installation fail closed without the vocabulary; a supplied vocabulary is honoured in
    // diagnostics too (layout-auth-23's pattern). The bind path never re-runs this, so a later vocabulary change cannot
    // make an already published type unbindable.
    private IEnumerable<DefinitionRefusal> RoleRefusals(RecordTypeDocument document, bool required)
    {
        if (_roles is null && !required)
            yield break;
        if (RecordCreationPolicy.Of(document) is { Gate: RecordCreationGate.Role, RoleId: { } roleId }
            && !string.IsNullOrWhiteSpace(roleId) && !IsDefinedRole(roleId))
            yield return new("records.creation_role.unknown", "/creation_role_id");
        // A blank creation role is records.creation_role.required instead; a write role has no gate to require it, so a
        // blank one is undefined like any other.
        foreach (var (field, index) in (document.Fields ?? []).Select((field, index) => (field, index)))
            if (field is { WriteRoleId: { } writeRoleId } && !IsDefinedRole(writeRoleId))
                yield return new("records.write_role.unknown", $"/fields/{index}/write_role_id");
    }

    // A creation or write role is a domain role name, as Records names read roles (RoleReference.Domain); an unresolvable
    // or malformed one is undefined.
    private bool IsDefinedRole(string roleId)
    {
        try
        {
            return _roles?.Resolve(RoleReference.Domain(roleId)) is not null;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }

    /// <summary>Copies a published body into a new draft version through the shared store.</summary>
    public ValueTask<DefinitionRevision> RestoreAsDraftAsync(string tenant, string recordTypeId, string sourceVersion,
        string draftVersion, long expectedRevision, string requestId, CancellationToken cancellationToken = default)
        => _store.RestoreAsDraftAsync(KeyOf(tenant, recordTypeId), sourceVersion, draftVersion, draftVersion,
            expectedRevision, requestId, cancellationToken);

    /// <summary>Returns the highest published version of a Record Type, or null when none is published.</summary>
    public async ValueTask<RecordTypeDocument?> GetPublishedHeadAsync(string tenant, string recordTypeId,
        CancellationToken cancellationToken = default)
    {
        var head = await _store.GetPublishedHeadAsync(KeyOf(tenant, recordTypeId), cancellationToken).ConfigureAwait(false);
        return head is null ? null : RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(head.Document.BodyJson));
    }

    /// <summary>
    /// The one governing creation policy (decision D1) of the published <paramref name="version"/>, or of the published head
    /// when it is null; null when that version, or any version, is not published. It reads the catalogue on every call and
    /// caches nothing. A host's decider adapter reads it to decide a typed <c>records:write</c> create on the head (the role
    /// gate's creation role), and a host's Forms policy reader reads it to admit a form's record type target. It parses
    /// the stored body only; admission and the schema are the bind path's.
    /// </summary>
    public async ValueTask<RecordCreationPolicy?> GetCreationPolicyAsync(string tenant, string recordTypeId,
        string? version = null, CancellationToken cancellationToken = default)
    {
        var key = KeyOf(tenant, recordTypeId);
        var published = version is null
            ? await _store.GetPublishedHeadAsync(key, cancellationToken).ConfigureAwait(false)
            : await _store.ResolvePublishedAsync(new DefinitionBinding(key, version), cancellationToken).ConfigureAwait(false);
        return published is null ? null
            : RecordCreationPolicy.Of(RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(published.Document.BodyJson)));
    }

    /// <summary>
    /// The record write path's bind (T-616; DES-0015 records-eng-1, RW-3, RW-6): the published <paramref name="version"/>,
    /// or the published head when it is null, and the schema compiled from exactly that body, registered as publication
    /// registers it (content-addressed, so a repeat registers nothing new). Null when that version, or any version, is not
    /// published. It reads the catalogue on every call and caches nothing, so a newer publication governs the next unpinned
    /// write. A published body that no longer admits refuses by <see cref="DefinitionRefusalException"/>. This bind result
    /// always has empty <see cref="RecordTypePublication.PolicyWarnings"/>; warnings belong only to publication.
    /// </summary>
    public async ValueTask<RecordTypePublication?> ResolvePublishedSchemaAsync(string tenant, string recordTypeId,
        string? version = null, CancellationToken cancellationToken = default)
    {
        var key = KeyOf(tenant, recordTypeId);
        var head = version is null
            ? await _store.GetPublishedHeadAsync(key, cancellationToken).ConfigureAwait(false)
            : await _store.ResolvePublishedAsync(new DefinitionBinding(key, version), cancellationToken).ConfigureAwait(false);
        if (head is null) return null;
        var admitted = await AdmitAsync(head.Document, DefinitionAdmissionPhase.Publish, cancellationToken).ConfigureAwait(false);
        var schema = await _registry.RegisterAsync(admitted.JsonSchemaText, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new(head, schema);
    }

    internal sealed record RecordTemporalPublication(RecordTypePublication Publication, bool PolicyEnabled);

    internal async ValueTask<RecordTemporalPublication?> ResolveTemporalPublicationAsync(string tenant, string recordTypeId,
        string? version = null, CancellationToken cancellationToken = default)
    {
        var publication = await ResolvePublishedSchemaAsync(tenant, recordTypeId, version, cancellationToken).ConfigureAwait(false);
        if (publication is null) return null;
        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication.Revision.Document.BodyJson));
        return new(publication, document.AmendmentPolicy is { ReasonRequired: true, Mode: RecordAmendmentMode.Supersession }
            && document.HistoryPolicy == RecordHistoryPolicy.Enabled);
    }

    /// <summary>
    /// Binds a stored row's exact published version and schema. Only the current compilation or the explicitly
    /// versioned pre-T616 scalar projection of that same admitted immutable body can match. This read-only binding
    /// never changes the row, publication or write resolver; arbitrary registry membership proves no binding.
    /// Current admission still governs historical bodies; a body it now refuses cannot bind. The definition digest
    /// hashes only BodyJson, so identical bodies at distinct published versions are not independently distinguished
    /// by that digest or compiled schema; this resolver proves the requested version exists, not its original provenance.
    /// Registers current first on every call. Only its successful nonmatch permits the explicit legacy candidate;
    /// either failure or cancellation stops. At most two external registrations may remain after a refused read.
    /// </summary>
    /// <param name="tenant">The host-bound tenant.</param>
    /// <param name="recordTypeId">The stored Record Type identity.</param>
    /// <param name="version">The row's exact non-null published version, never the current head.</param>
    /// <param name="storedSchema">The original schema identity retained by the row and receipt.</param>
    /// <param name="cancellationToken">Cancellation for exact resolution, admission and registration.</param>
    public async ValueTask<RecordTypePublication?> ResolveStoredPublishedSchemaAsync(string tenant, string recordTypeId,
        string version, SchemaId storedSchema, CancellationToken cancellationToken = default)
        => await ResolveStoredSchemaAsync(tenant, recordTypeId, version, null, storedSchema, cancellationToken).ConfigureAwait(false);

    internal ValueTask<RecordTypePublication?> ResolveBoundStoredPublishedSchemaAsync(string tenant, string recordTypeId,
        string publicationVersionId, string version, SchemaId storedSchema, CancellationToken cancellationToken)
        => ResolveStoredSchemaAsync(tenant, recordTypeId, publicationVersionId, version, storedSchema, cancellationToken);

    private async ValueTask<RecordTypePublication?> ResolveStoredSchemaAsync(string tenant, string recordTypeId,
        string versionId, string? expectedLabel, SchemaId storedSchema, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(versionId);
        var key = KeyOf(tenant, recordTypeId);
        var revision = await _store.ResolvePublishedAsync(new DefinitionBinding(key, versionId),
            cancellationToken).ConfigureAwait(false);
        if (revision is null) return null;
        if (revision.Status != DefinitionStatus.Published) return null;
        if (revision.Document.Key != key || revision.Document.VersionId != versionId
            || (expectedLabel is not null && revision.Document.Version != expectedLabel))
            throw new InvalidDataException("The record's publication identity does not match its published version.");
        var admitted = await AdmitAsync(revision.Document, DefinitionAdmissionPhase.Publish, cancellationToken).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        var current = await _registry.RegisterAsync(admitted.JsonSchemaText, cancellationToken: cancellationToken).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        if (current.Id == storedSchema) return new(revision, current);
        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(revision.Document.BodyJson));
        var predecessor = await admitted.Compiler.CompilePreT616ScalarForStoredReadAsync(document.ToDefinition(), null,
            _fieldDomainScope, cancellationToken).ConfigureAwait(false);
        if (predecessor.JsonSchemaText is null)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish,
                predecessor.Refusals.Select(refusal => new DefinitionRefusal(refusal.Code, refusal.JsonPointer)));
        cancellationToken.ThrowIfCancellationRequested();
        var legacy = await _registry.RegisterAsync(predecessor.JsonSchemaText, cancellationToken: cancellationToken).ConfigureAwait(false);
        cancellationToken.ThrowIfCancellationRequested();
        if (legacy.Id == storedSchema) return new(revision, legacy);
        throw new InvalidDataException("The record's schema identity does not match its published version.");
    }

    /// <summary>
    /// The installation gate (records-ck-41): Install-phase admission and the schema compile over an exported entry, a
    /// role gate's creation role and each field's write role resolved through the store's role vocabulary (fails closed
    /// without one, as publication does; <c>records.creation_role.unknown</c>, <c>records.write_role.unknown</c>), then
    /// every reference checked against what the installing host was
    /// handed, never its live catalogue. An unpinned
    /// reference must target a definition the same pack ships; a pinned one needs this definition's <c>requires</c> entry
    /// at the pin's interface version and must equal the exposure its pinned dependency closure declares. A declared Trait
    /// (records-ck-45) either ships in the pack or carries such a pin, at the revision it joins, to an exposure the closure
    /// declares implementable; otherwise it refuses <c>records.trait.cross_package_join</c> or the pin's own code. Every refusal
    /// comes back together and nothing is written, so a host installs the edge set whole or not at all.
    /// </summary>
    public async ValueTask<RecordTypeInstallReport> AdmitInstallAsync(string tenant, RecordTypeDefinitionPackageEntry entry,
        RecordsInstallClosure closure, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(entry);
        ArgumentNullException.ThrowIfNull(closure);
        var document = new DefinitionDocument(KeyOf(tenant, entry.DefinitionId), entry.Version, entry.Version,
            Encoding.UTF8.GetString(entry.Content.Payload.Span));
        try
        {
            await AdmitAsync(document, DefinitionAdmissionPhase.Install, cancellationToken).ConfigureAwait(false);
        }
        catch (DefinitionRefusalException refused)
        {
            return new(refused.Stage, refused.Refusals.Concat(InstallTraits(document.BodyJson, closure))
                .Concat(TraitTargetRefusals(ParsedOrNull(document.BodyJson))).ToArray());
        }
        var parsed = RecordTypeDefinitionJson.Deserialize(entry.Content.Payload.Span);
        // F5: a pack cannot install a role-gated type whose creation role this host's vocabulary does not define: a gate
        // nothing can satisfy is worse than an open one (ADR 0043). Each field's write role resolves the same way.
        return new(DefinitionAdmissionPhase.Install, RoleRefusals(parsed, required: true).Concat(InstallEdges(parsed, closure))
            .Concat(InstallTraits(document.BodyJson, closure)).Concat(TraitTargetRefusals(parsed)).ToArray())
        { Warnings = AttachmentWarnings(parsed) };
    }

    private static IEnumerable<DefinitionRefusal> InstallEdges(RecordTypeDocument document, RecordsInstallClosure closure)
    {
        foreach (var (reference, pointer) in ReferenceSites(document))
        {
            var (targetId, member, _, targetKind) = TargetOf(reference);
            if (reference.Pin is not { } pin)
            {
                // An edge inside the pack: its target ships beside it, or is this type itself.
                if (!(targetKind == DefinitionKind.Records && StringComparer.Ordinal.Equals(targetId, document.RecordTypeId))
                    && !closure.PackDefinitions.Contains(new InstallDefinitionTarget(targetKind, targetId)))
                    yield return new("records.reference.target_unresolved", pointer + "/" + member);
                continue;
            }

            foreach (var refusal in InstallPin(document, pin, targetKind, targetId, null, pointer, closure))
                yield return refusal;
        }
    }

    // records-ck-41: a pinned edge against the exposure the pack's pinned dependency closure declares, never the node's
    // catalogue. A Trait join (records-ck-45, joinedVersion set) must also pin the exact revision it joins, and the declared
    // exposure must allow outside implementation: a pin that matches it exactly is still refused when it does not, because
    // a pin proves what was joined and is not permission to implement. A closure declaring one target twice differently is
    // changed; identical repeats collapse.
    private static IEnumerable<DefinitionRefusal> InstallPin(RecordTypeDocument document, RecordReferencePin pin, DefinitionKind targetKind,
        string targetId, string? joinedVersion, string pointer, RecordsInstallClosure closure)
    {
        if (StringComparer.Ordinal.Equals(pin.PackageId, document.Envelope?.PackageId ?? ""))
        {
            yield return new("records.reference.pin_unexpected", pointer + "/pin");
            yield break;
        }
        if (!StringComparer.Ordinal.Equals(pin.DefinitionId, targetId)
            || (joinedVersion is not null && !StringComparer.Ordinal.Equals(pin.Version, joinedVersion)))
        {
            yield return new("records.reference.pin_stale", pointer);
            yield break;
        }
        var requires = (document.Envelope?.Requires ?? [])
            .Select(requirement => RecordsRequirement.TryParse(requirement?.Capability, out var package, out var version)
                ? (Package: package, Version: version) : (Package: "", Version: 0))
            .ToArray();
        if (!requires.Any(requirement => requirement.Package == pin.PackageId))
            yield return new("records.reference.dependency_undeclared", pointer);
        else if (!requires.Any(requirement => requirement.Package == pin.PackageId && requirement.Version == pin.InterfaceVersion))
            yield return new("records.reference.interface_incompatible", pointer);

        var declared = closure.Exposures.Where(exposure =>
            StringComparer.Ordinal.Equals(exposure?.PackageId, pin.PackageId) && exposure!.Kind == targetKind
            && StringComparer.Ordinal.Equals(exposure.DefinitionId, pin.DefinitionId)).Distinct().ToArray();
        var join = joinedVersion is not null;
        var expected = new PinnedExposure(pin.PackageId, targetKind, pin.DefinitionId, pin.Version, pin.Digest, pin.InterfaceVersion)
            { Implementable = join };
        if (declared.Length == 0)
            yield return new("records.reference.closure_missing", pointer + "/pin");
        else if (declared.Length > 1 || declared[0] with { Implementable = join } != expected)
            yield return new("records.reference.closure_changed", pointer + "/pin");
        else if (join && !declared[0].Implementable)
            yield return new("records.trait.cross_package_join", pointer);
    }

    // Returns the compiler it admitted with, which holds this call's stored Traits, so a later compile of the same body
    // resolves them too.
    // Only a real publication (publishing) checks a Trait join's pin against the live catalogue, as RoleRefusals is only
    // required there: the bind path re-checks the join's permission but never its pin.
    private async ValueTask<(DefinitionDocument Document, string JsonSchemaText, RecordTypeSchemaCompiler Compiler)> AdmitAsync(
        DefinitionDocument document, DefinitionAdmissionPhase phase, CancellationToken cancellationToken, bool publishing = false)
    {
        // Installation is checked against what the pack ships, never the node's live catalogue, so it reads no stored Trait.
        var (compiler, traits) = phase == DefinitionAdmissionPhase.Install
            ? (_compiler, null)
            : await WithStoredTraitsAsync(document.Key.Tenant, DeclaredTraits(document.BodyJson), cancellationToken).ConfigureAwait(false);
        var structural = Structural(document, phase, _window, compiler.IntentValidator, traits, publishing);
        if (structural.Refusals.Count > 0)
            throw new DefinitionRefusalException(phase, structural.Refusals);
        var draft = await compiler.CompileAsync(structural.Parsed!.ToDefinition(), previousVersion: null,
            _fieldDomainScope, cancellationToken).ConfigureAwait(false);
        if (draft.JsonSchemaText is null)
            throw new DefinitionRefusalException(phase, draft.Refusals.Select(refusal => new DefinitionRefusal(refusal.Code, refusal.JsonPointer)));
        return (document, draft.JsonSchemaText, compiler);
    }

    // T-615/trait-definition-store: the compiler for one call, resolving each declared Trait from this tenant's published
    // revisions in the shared store first and from the compiler's own composed source second. Every stored Trait is read
    // here, asynchronously, before admission runs, so the synchronous Trait source never waits on the store.
    private async ValueTask<(RecordTypeSchemaCompiler Compiler, StoredTraitSource? Traits)> WithStoredTraitsAsync(string tenant,
        IReadOnlyList<TraitReference?>? declared, CancellationToken cancellationToken)
    {
        if (declared is not { Count: > 0 } || string.IsNullOrWhiteSpace(tenant))
            return (_compiler, null);
        var traits = await StoredTraitSource.LoadAsync(_store, tenant, declared, cancellationToken).ConfigureAwait(false);
        return (_compiler.WithIntentValidator(new RecordsIntentValidator(new StoredFirst(traits, _compiler.IntentValidator))), traits);
    }

    private static TraitReference[]? DeclaredTraits(string? bodyJson) => ParsedOrNull(bodyJson)?.Traits?.ToArray();

    private static RecordTypeDocument? ParsedOrNull(string? bodyJson)
    {
        try { return RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(bodyJson ?? "")); }
        catch (JsonException) { return null; } // Structural refuses the body itself.
    }

    private sealed class StoredFirst(StoredTraitSource stored, RecordsIntentValidator composed) : IRecordTraitSource
    {
        public TraitDefinition? Resolve(string traitId, string version)
            => stored.Resolve(traitId, version) ?? composed.ResolveTrait(traitId, version);
    }

    // records-ck-45 (ADR-0207 decisions 5 and 6): a published Record Type joins a Trait of another package only when that
    // Trait's own exposure declares it implementable, and then only under the records-ck-41 pin of the exact revision it
    // joins: package, id, version, digest and exposed interface version, checked as a cross-package reference's pin is. A pin
    // is never permission, so a Trait without the declaration refuses records.trait.cross_package_join whatever it carries.
    // Only a stored Trait names its package; one with no envelope is treated as another package's without the declaration.
    // The pin is checked only with pins set (publication, its preview and diagnostics); the bind path keeps the permission
    // half alone, since an installed join's pin was sealed against its producer's catalogue, whose Trait digest differs.
    private static IEnumerable<DefinitionRefusal> CrossPackageTraits(RecordTypeDocument document, StoredTraitSource traits, bool pins)
    {
        foreach (var (trait, index) in (document.Traits ?? []).Select((trait, index) => (trait, index)))
        {
            if (trait is null || traits.Published(trait.TraitId, trait.Version) is not { } stored)
                continue;
            var pointer = $"/traits/{index}";
            if (stored.Document.Envelope is not { } envelope
                || (!SamePackage(document.Envelope, envelope) && envelope.Exposes is not { Implementable: true }))
            {
                yield return new("records.trait.cross_package_join", pointer);
                continue;
            }
            if (!pins)
                continue;
            foreach (var refusal in CrossPackage(document, trait.Pin, new(stored.Revision, envelope, null), pointer))
                yield return refusal;
        }
    }

    // records-ck-45 at installation, from what the pack was handed and never the node's catalogue: an unpinned Trait must
    // ship in the pack itself, and a pinned one must equal the implementable exposure its pinned dependency closure
    // declares. Each is refused whatever else admission found.
    private static IEnumerable<DefinitionRefusal> InstallTraits(string bodyJson, RecordsInstallClosure closure)
    {
        if (ParsedOrNull(bodyJson) is not { } document)
            yield break;
        foreach (var (trait, index) in (document.Traits ?? []).Select((trait, index) => (trait, index)))
        {
            if (trait?.TraitId is not { } traitId)
                continue;
            var pointer = $"/traits/{index}";
            if (trait.Pin is not { } pin)
            {
                if (!closure.PackDefinitions.Contains(new InstallDefinitionTarget(DefinitionKind.Traits, traitId)))
                    yield return new("records.trait.cross_package_join", pointer);
                continue;
            }
            foreach (var refusal in InstallPin(document, pin, DefinitionKind.Traits, traitId, trait.Version ?? "", pointer, closure))
                yield return refusal;
        }
    }

    private static (RecordTypeDocument? Parsed, IReadOnlyList<DefinitionRefusal> Refusals) Structural(
        DefinitionDocument document, DefinitionAdmissionPhase phase, DefinitionContractWindow window,
        RecordsIntentValidator validator, StoredTraitSource? traits = null, bool pins = false)
    {
        RecordTypeDocument parsed;
        try { parsed = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(document.BodyJson ?? "")); }
        catch (JsonException) { return (null, [new("records.document_invalid", "")]); }
        if (RecordTypeDefinitionJson.FirstMissing(parsed) is { } missing)
            return (null, [new("records.document_invalid", missing)]);

        if (parsed.Envelope is null)
            return (null, [new("records.envelope_required", "/envelope")]);

        var refusals = new List<DefinitionRefusal>(RecordsCatalogueIdentity.CheckEnvelope(
            parsed.Envelope, parsed.Name, parsed.RecordTypeId, "record_type_id", document.Key, phase, window));
        refusals.AddRange(validator.Validate(parsed.ToDefinition(), previousVersion: null)
            .Select(refusal => new DefinitionRefusal(refusal.Code, refusal.JsonPointer)));
        refusals.AddRange(EvidenceConditionRefusals(parsed));
        // A draft may still be choosing its home and its data category; a published type has exactly one of each
        // (records-ck-17, records-ck-18, records-auth-1), with no default (DES-0046 ck-1, ADR 0025).
        if (phase != DefinitionAdmissionPhase.Author)
        {
            if (string.IsNullOrWhiteSpace(parsed.ClassId))
                refusals.Add(new("records.class.required", "/class_id"));
            if (parsed.RecordClass is null)
                refusals.Add(new("records.record_class.required", "/record_class"));
            // D1: a role gate names its one creation role, and no other gate names one. A draft may still be choosing.
            var creation = RecordCreationPolicy.Of(parsed);
            if (creation.Gate == RecordCreationGate.Role && string.IsNullOrWhiteSpace(creation.RoleId))
                refusals.Add(new("records.creation_role.required", "/creation_role_id"));
            else if (creation.Gate != RecordCreationGate.Role && creation.RoleId is not null)
                refusals.Add(new("records.creation_role.unexpected", "/creation_role_id"));
        }
        if (phase == DefinitionAdmissionPhase.Publish && traits is not null)
            refusals.AddRange(CrossPackageTraits(parsed, traits, pins));
        return (parsed, refusals);
    }

    // content-store-cc-2: every write binds an evidence condition through the shared Rules compiler, so admission binds
    // the same rule first. A condition that cannot compile refuses here, at every phase, instead of publishing a type
    // whose every write is body_invalid. The kernel compiler already refuses a non-object condition at this pointer.
    private static IEnumerable<DefinitionRefusal> EvidenceConditionRefusals(RecordTypeDocument document)
    {
        var recordTypeId = string.IsNullOrWhiteSpace(document.RecordTypeId) ? "record" : document.RecordTypeId;
        foreach (var (field, index) in (document.Fields ?? []).Select((field, index) => (field, index)))
        {
            if (field.RequiredCondition is not { ValueKind: JsonValueKind.Object } condition) continue;
            DefinitionRefusal? refusal = null;
            try { _ = RecordWriteOperation.BindEvidenceRule(recordTypeId, field.FieldKey, condition, hasEvidence: false); }
            catch (Exception invalid) when (invalid is ArgumentException or RuleCompilationException)
            { refusal = new("field.required_condition_invalid", $"/fields/{index}/required_condition"); }
            if (refusal is not null) yield return refusal;
        }
    }

    // The creation path for fields: a field saved for the first time takes its kind's defaults here, before
    // admission, so the stored draft already carries them with their provenance (records-ck-38).
    private RecordTypeDocument Materialize(RecordTypeDocument document)
        => document with { Fields = _defaults.Materialize(document.ToDefinition()).Fields };

    private static DefinitionDocument Catalogue(RecordTypeDocument document, string recordTypeId, string version)
    {
        try
        {
            return new(KeyOf(document.Envelope?.Tenant ?? "", recordTypeId), version, version,
                Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(document)));
        }
        catch (JsonException)
        {
            // Typed callers can supply an unsupported enum or constraint as well as raw JSON callers. Both have the
            // same document-invalid refusal, before the catalogue or registry can change.
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Author, [new("records.document_invalid", "")]);
        }
    }

    private IReadOnlyList<RecordTypePolicyWarning> AttachmentWarnings(RecordTypeDocument document)
    {
        var warnings = new List<RecordTypePolicyWarning>();
        foreach (var (field, index) in (document.Fields ?? []).Select((field, index) => (field, index)))
            if (field.Binding is { } binding && BindOrNull(binding.Kind, $"/fields/{index}/binding/kind")
                is ICompiledAttachmentFieldKind { LimitAboveStore: true } attachment)
                warnings.Add(new("content.field-limit-above-store", $"/fields/{index}/binding/kind/parameters/item_limit_bytes")
                { FieldKey = field.FieldKey, DeclaredLimitBytes = attachment.DeclaredLimitBytes, StoreLimitBytes = attachment.EffectiveLimitBytes });
        return warnings;
    }

    // A kind that does not bind is the compile's refusal to report; the warning preview never throws over it (T-618).
    private ICompiledFieldKind? BindOrNull(FieldKindReference kind, string pointer)
    {
        try { return _compiler.FieldKinds?.Bind(kind, pointer); }
        catch (FieldAdmissionException) { return null; }
    }

    private IReadOnlyList<RecordTypePolicyWarning> PublicationPolicyWarnings(DefinitionDocument document)
    {
        using var body = JsonDocument.Parse(document.BodyJson);
        var warnings = new List<RecordTypePolicyWarning>();
        if (!body.RootElement.TryGetProperty("retention_policy", out var retention) || retention.ValueKind == JsonValueKind.Null)
            warnings.Add(new("records.retention.unset", "/retention_policy"));
        warnings.AddRange(AttachmentWarnings(RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(document.BodyJson))));
        return warnings;

    }

}

/// <summary>A provider-neutral Record Type entry; publication lifecycle belongs to the shared catalogue.</summary>
/// <param name="DefinitionId">The section-scoped <c>record_type_id</c>.</param>
/// <param name="Version">The immutable published version.</param>
/// <param name="Content">The canonical definition bytes.</param>
public sealed record RecordTypeDefinitionPackageEntry(string DefinitionId, string Version, PlatformPackageContent Content)
{
    /// <summary>Gets the definition's archive namespace.</summary>
    public DefinitionKind Kind => DefinitionKind.Records;
    /// <summary>Gets the pack content kind: <c>AssetTypeDefinition</c> in the shipped register.</summary>
    public int ContentKind => 5;
    /// <summary>Gets the Records pillar.</summary>
    public int Primitive => 0;
}

/// <summary>Projects a published Record Type without owning persistence or publication state.</summary>
public static class RecordTypeDefinitionPackageExporter
{
    /// <summary>Projects one published revision. A draft or another kind's revision is refused, never exported.</summary>
    public static RecordTypeDefinitionPackageEntry Export(DefinitionRevision published)
    {
        ArgumentNullException.ThrowIfNull(published);
        if (published.Document.Key.Kind != DefinitionKind.Records || published.Status != DefinitionStatus.Published)
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish,
                [new("definition.published_version_required", "/versionId")]);
        return new(published.Document.Key.DefinitionId, published.Document.Version,
            PlatformPackageContent.PresentJson(Encoding.UTF8.GetBytes(published.Document.BodyJson)));
    }
}

/// <summary>A definition the installing pack ships, identified by its catalogue kind and id.</summary>
public sealed record InstallDefinitionTarget(DefinitionKind Kind, string DefinitionId);

/// <summary>
/// One exposure the pinned dependency closure declares (records-ck-41): a producer package's definition kind and id, at the exact
/// version and <c>sha256:</c> body digest its signed pack carries, exposed at an interface version.
/// </summary>
public sealed record PinnedExposure(string PackageId, DefinitionKind Kind, string DefinitionId, string Version, string Digest, int InterfaceVersion)
{
    /// <summary>
    /// The pinned Trait revision's own declaration that other packages may join it (<c>implementable</c>; records-ck-45). A
    /// Trait join installs only when it is set; it has no meaning for a reference target.
    /// </summary>
    public bool Implementable { get; init; }
}

/// <summary>
/// What an installing host hands the Records install gate: the definition kinds and ids the pack itself ships, and the exposures
/// declared by the exact producer versions in the pack's pinned dependency closure. It is read from the signed packs,
/// never from the node's live catalogue.
/// </summary>
public sealed record RecordsInstallClosure(IReadOnlyCollection<InstallDefinitionTarget> PackDefinitions, IReadOnlyList<PinnedExposure> Exposures);
