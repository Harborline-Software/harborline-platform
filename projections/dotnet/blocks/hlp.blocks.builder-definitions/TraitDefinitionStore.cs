using System.Text;
using System.Text.Json;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>
/// One authored Trait: a stored shape, a set of slots, that Record Types join by declaring an exact revision and binding
/// their own fields to its slots (DES-0015 records-ck-43; ADR-0207 decision 1). Its versions are immutable once published
/// and each carries the store's body digest.
/// </summary>
/// <param name="Envelope">The provider-neutral envelope.</param>
/// <param name="Name">The author-facing name; duplicates across sections are legal.</param>
/// <param name="TraitId">The section-scoped identity, immutable across every version of the definition.</param>
/// <param name="Slots">The slots this revision declares, each with the constraint floor a binding must satisfy.</param>
public sealed record TraitDocument(RecordsDefinitionEnvelope Envelope, string Name, string TraitId,
    IReadOnlyList<TraitSlotDefinition> Slots);

/// <summary>A new Trait as its author describes it. The caller never supplies its id.</summary>
public sealed record NewTrait(string Tenant, string Section, string Name, string Version, DefinitionContractVersion? Contract,
    IReadOnlyList<TraitSlotDefinition> Slots, string? PackageId = null, IReadOnlyList<RecordsRequirement>? Requires = null,
    RecordsExposure? Exposes = null);

/// <summary>
/// Composes Trait admission with the shared versioned-definition store under <see cref="DefinitionKind.Traits"/>
/// (T-615/trait-definition-store), beside <see cref="ClassDefinitionStore"/>. Ids are minted and scoped exactly as Record
/// Type and Class ids are. <see cref="StoredTraitSource"/> resolves the published revisions it stores.
/// </summary>
public sealed class TraitDefinitionStore
{
    private readonly IVersionedDefinitionStore _store;

    /// <summary>Wraps a host's shared store; the host registers <see cref="Admission"/> for <see cref="DefinitionKind.Traits"/>.</summary>
    public TraitDefinitionStore(IVersionedDefinitionStore store)
    {
        ArgumentNullException.ThrowIfNull(store);
        _store = store;
    }

    /// <summary>
    /// The store validator for <see cref="DefinitionKind.Traits"/>: the shared Records identity rules, a <c>trait_id</c>, and
    /// a slot list whose every slot names a key once and carries its constraints.
    /// </summary>
    public static DefinitionAdmission Admission(DefinitionContractWindow window)
    {
        ArgumentNullException.ThrowIfNull(window);
        return (document, phase) =>
        {
            TraitDocument parsed;
            try { parsed = Parse(document.BodyJson ?? ""); }
            catch (JsonException) { return [new("records.document_invalid", "")]; }
            var refusals = new List<DefinitionRefusal>(RecordsCatalogueIdentity.CheckEnvelope(
                parsed.Envelope, parsed.Name, parsed.TraitId, "trait_id", document.Key, phase, window));
            if (parsed.Envelope is null)
                return refusals;
            if (string.IsNullOrWhiteSpace(parsed.TraitId))
                refusals.Add(new("records.identity.trait_id_required", "/trait_id"));
            if (parsed.Slots is null)
            {
                refusals.Add(new("records.document_invalid", "/slots"));
                return refusals;
            }
            var keys = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (slot, index) in parsed.Slots.Select((slot, index) => (slot, index)))
            {
                var pointer = $"/slots/{index}";
                if (slot is null) refusals.Add(new("records.document_invalid", pointer));
                else if (slot.Constraints is null) refusals.Add(new("records.document_invalid", pointer + "/constraints"));
                else if (slot.Constraints.ReadRoleIds is null) refusals.Add(new("records.document_invalid", pointer + "/constraints/read_role_ids"));
                else if (string.IsNullOrWhiteSpace(slot.SlotKey)) refusals.Add(new("records.trait.slot_key_required", pointer + "/slot_key"));
                else if (!keys.Add(slot.SlotKey)) refusals.Add(new("records.trait.duplicate_slot_key", pointer + "/slot_key"));
            }
            return refusals;
        };
    }

    /// <summary>
    /// The store's dependency derivation for <see cref="DefinitionKind.Traits"/>: a Trait body references no other
    /// definition, so a published Trait depends on nothing. Record Types that join it depend on it.
    /// </summary>
    public static DefinitionDependencyDerivation Dependencies { get; } = (_, _) => [];

    /// <summary>The shared-store key for one tenant's Trait.</summary>
    public static DefinitionKey KeyOf(string tenant, string traitId) => new(tenant, DefinitionKind.Traits, traitId);

    /// <summary>Creates a Trait, minting <c>section.name-slug</c> and refusing a collision loudly.</summary>
    public ValueTask<DefinitionRevision> CreateDraftAsync(NewTrait request, string requestId,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(request);
        var traitId = RecordsCatalogueIdentity.Mint(request.Section, request.Name);
        return RecordsCatalogueIdentity.CreateAsync(_store,
            Catalogue(new(new(request.Tenant, request.Section, request.Contract, request.PackageId, request.Requires, request.Exposes),
                request.Name, traitId, request.Slots), traitId, request.Version),
            requestId, "trait_id", cancellationToken);
    }

    /// <summary>Saves a draft of a minted Trait; an id with no catalogue stream refuses <c>records.identity.trait_id_unminted</c>.</summary>
    public async ValueTask<DefinitionRevision> SaveDraftAsync(string traitId, TraitDocument document, string version,
        long expectedRevision, string requestId, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(document);
        var catalogue = Catalogue(document, traitId, version);
        await RecordsCatalogueIdentity.RequireMintedAsync(_store, catalogue.Key, "trait_id", cancellationToken).ConfigureAwait(false);
        return await _store.SaveDraftAsync(catalogue, expectedRevision, requestId, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Re-admits and immutably publishes the Trait draft at <paramref name="version"/>.</summary>
    public ValueTask<DefinitionRevision> PublishAsync(string tenant, string traitId, string version, long expectedRevision,
        string requestId, CancellationToken cancellationToken = default)
        => _store.PublishAsync(KeyOf(tenant, traitId), version, expectedRevision, requestId, cancellationToken);

    internal static bool KeepsOwningPackage(DefinitionDocument document, IReadOnlyList<DefinitionDocument> published)
    {
        try
        {
            var package = Parse(document.BodyJson ?? "").Envelope?.PackageId;
            return !string.IsNullOrWhiteSpace(package) && published.All(revision =>
                StringComparer.Ordinal.Equals(package, Parse(revision.BodyJson ?? "").Envelope?.PackageId));
        }
        catch (JsonException) { return false; }
    }

    internal static TraitDocument Parse(string bodyJson) => RecordsJson.Deserialize<TraitDocument>(Encoding.UTF8.GetBytes(bodyJson));

    private static DefinitionDocument Catalogue(TraitDocument document, string traitId, string version)
        => new(KeyOf(document.Envelope?.Tenant ?? "", traitId), version, version,
            Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(document)));
}

/// <summary>
/// The production <see cref="IRecordTraitSource"/> over published Trait revisions (DES-0015 records-ck-43; ADR-0207
/// decision 1). It is bound to one tenant when it is made, so <see cref="Resolve"/>, which carries no tenant, can never
/// answer with another tenant's Trait. It resolves only a revision published at exactly the requested version: a draft,
/// an absent version or a malformed body is unresolved, and it never selects a latest revision. Reads are synchronous over
/// revisions read before (<see cref="LoadAsync"/>) or over the store's own synchronous read during admission
/// (<see cref="DefinitionCatalogueAdmission"/>), so no caller blocks on an asynchronous read.
/// </summary>
public sealed class StoredTraitSource : IRecordTraitSource
{
    private readonly string _tenant;
    private readonly Func<DefinitionBinding, DefinitionRevision?> _resolvePublished;

    /// <summary>A source for <paramref name="tenant"/> over a synchronous exact published-revision read.</summary>
    public StoredTraitSource(string tenant, Func<DefinitionBinding, DefinitionRevision?> resolvePublished)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenant);
        ArgumentNullException.ThrowIfNull(resolvePublished);
        _tenant = tenant;
        _resolvePublished = resolvePublished;
    }

    /// <summary>
    /// Reads, once, the published revision of each declared Trait at its exact version in <paramref name="tenant"/>, and
    /// returns a source over what it found. A store that registers no Trait kind holds no Traits, so every one is unresolved.
    /// </summary>
    public static async ValueTask<StoredTraitSource> LoadAsync(IVersionedDefinitionStore store, string tenant,
        IEnumerable<TraitReference?>? declared, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(store);
        ArgumentException.ThrowIfNullOrWhiteSpace(tenant);
        var found = new Dictionary<DefinitionBinding, DefinitionRevision>();
        foreach (var trait in declared ?? [])
        {
            if (trait is null || string.IsNullOrWhiteSpace(trait.TraitId) || string.IsNullOrWhiteSpace(trait.Version))
                continue;
            var binding = new DefinitionBinding(TraitDefinitionStore.KeyOf(tenant, trait.TraitId), trait.Version);
            if (found.ContainsKey(binding))
                continue;
            DefinitionRevision? revision;
            try { revision = await store.ResolvePublishedAsync(binding, cancellationToken).ConfigureAwait(false); }
            catch (DefinitionRefusalException refused) when (refused.Refusals is [{ Code: "definition.registry_unknown" }])
            {
                // IVersionedDefinitionStore has no cheaper registry check, so the store records this one refusal.
                break;
            }
            if (revision is not null)
                found[binding] = revision;
        }
        return new(tenant, binding => found.GetValueOrDefault(binding));
    }

    /// <inheritdoc />
    public TraitDefinition? Resolve(string traitId, string version)
        => Document(traitId, version) is { } document ? new(document.TraitId, version, document.Slots) : null;

    /// <summary>The published Trait at exactly <paramref name="version"/> in this source's tenant, or null.</summary>
    public TraitDocument? Document(string traitId, string version) => Published(traitId, version)?.Document;

    // The exact published revision with its parsed body, so a join's records-ck-41 pin can be checked against its digest.
    internal (DefinitionRevision Revision, TraitDocument Document)? Published(string traitId, string version)
    {
        if (string.IsNullOrWhiteSpace(traitId) || string.IsNullOrWhiteSpace(version))
            return null;
        var key = TraitDefinitionStore.KeyOf(_tenant, traitId);
        // Only a published revision under exactly this tenant, kind, id and version resolves, whatever the read answered.
        // Its label must equal its version id too, since a join's pin names the label (records-ck-45).
        if (_resolvePublished(new(key, version)) is not { Status: DefinitionStatus.Published } revision
            || revision.Document.Key != key || !StringComparer.Ordinal.Equals(revision.Document.VersionId, version)
            || !StringComparer.Ordinal.Equals(revision.Document.Version, version))
            return null;
        try
        {
            var document = TraitDefinitionStore.Parse(revision.Document.BodyJson);
            return StringComparer.Ordinal.Equals(document.TraitId, traitId) && document.Slots is not null ? (revision, document) : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
