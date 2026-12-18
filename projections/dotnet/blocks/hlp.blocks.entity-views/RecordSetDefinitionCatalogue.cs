using System.Text.Json;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.RuleEngine.References;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.EntityViews;

/// <summary>Authoring lifecycle for record-set definitions in the shared store.</summary>
public sealed class RecordSetDefinitionCatalogue(IVersionedDefinitionStore store)
{
    private readonly IVersionedDefinitionStore _store = store ?? throw new ArgumentNullException(nameof(store));

    /// <summary>Checks the wire and catalogue identity. Unsupported query features refuse publication until their checks exist.</summary>
    public static DefinitionCatalogueAdmission Admission { get; } = AdmissionWithClosure(null);

    /// <summary>Creates admission over the immutable Rules closure supplied for publication.</summary>
    public static DefinitionCatalogueAdmission AdmissionWithClosure(PinnedClosure? closure) => (document, phase, resolve) =>
    {
        if (document.BodyJson is null) return [new("record_set.body_invalid", "")];
        if (string.IsNullOrWhiteSpace(document.Key.Tenant)) return [new("record_set.tenant_invalid", "/tenant")];
        RecordSetDefinition definition;
        try { definition = RecordSetDefinitionJson.Deserialize(document.BodyJson); }
        catch (ArgumentException) { return [new("record_set.body_invalid", "")]; }
        catch (JsonException error)
        {
            if (error.Path != "$.resultLimit") return [new("record_set.body_invalid", error.Message.StartsWith("Null collection element.", StringComparison.Ordinal) ? "/" + error.Path![2..].Replace("[", "/", StringComparison.Ordinal).Replace("]", "", StringComparison.Ordinal) : "")];
            if (phase != DefinitionAdmissionPhase.Author) return [new("record_set.result_limit_invalid", "/resultLimit")];
            try
            {
                var draft = System.Text.Json.Nodes.JsonNode.Parse(document.BodyJson)!.AsObject();
                draft["resultLimit"] = null;
                definition = RecordSetDefinitionJson.Deserialize(draft.ToJsonString());
            }
            catch (Exception invalid) when (invalid is JsonException or InvalidOperationException or ArgumentException)
            { return [new("record_set.body_invalid", "")]; }
        }
        if (phase == DefinitionAdmissionPhase.Publish && !StringComparer.Ordinal.Equals(document.VersionId, document.Version))
            return [new("record_set.version_mismatch", "/version")];
        if (definition.Tenant != document.Key.Tenant || definition.Id != document.Key.DefinitionId)
            return [new("definition.catalogue_mismatch", "/")];
        if (phase != DefinitionAdmissionPhase.Publish && phase != DefinitionAdmissionPhase.Install) return [];
        var hasType = !string.IsNullOrWhiteSpace(definition.Source.RecordType);
        var trait = definition.Source.Trait;
        if ((definition.Source.RecordType is not null && !hasType) || hasType == (trait is not null))
            return [new("record_set.source_invalid", "/source")];
        if (trait is not null)
        {
            if (string.IsNullOrWhiteSpace(trait.Id) || string.IsNullOrWhiteSpace(trait.Version))
                return [new("record_set.trait_unresolved", "/source/trait")];
            var revision = resolve(new(TraitDefinitionStore.KeyOf(document.Key.Tenant, trait.Id), trait.Version));
            if (revision?.Document?.BodyJson is null)
                return [new("record_set.trait_unresolved", "/source/trait")];
            var stored = new StoredTraitSource(document.Key.Tenant, _ => revision).Document(trait.Id, trait.Version);
            if (stored?.Envelope is null || string.IsNullOrWhiteSpace(stored.Name) ||
                stored.Envelope.Requires?.Any(requirement => requirement is null) == true ||
                stored.Slots.Any(slot => slot is null || string.IsNullOrWhiteSpace(slot.SlotKey) || slot.Constraints is null || slot.Constraints.ReadRoleIds is null))
                return [new("record_set.trait_unresolved", "/source/trait")];
            if (!StringComparer.Ordinal.Equals(CatalogueFieldSource.DigestOf(revision), trait.Digest))
                return [new("record_set.trait_digest_mismatch", "/source/trait")];
            var slots = stored.Slots.Select(slot => slot.SlotKey);
            var references = definition.Projection.Select((item, index) => (item.Field, $"/projection/{index}/field"))
                .Where((_, index) => definition.Projection[index].RecordType is null)
                .Concat(definition.Order.Select((item, index) => (item.Field, $"/order/{index}/field")));
            var fieldRefusals = ViewDefinitionCatalogue.UnknownFields(slots, references);
            if (fieldRefusals.Count != 0) return fieldRefusals;
        }
        if (definition.Filter is { } pin)
        {
            try { _ = NamedReferences.Bind(PredicateConsumer.ViewFilter, pin, closure ?? new PinnedClosure([], [])); }
            catch (NamedReferenceException refusal) { return [new(refusal.Code, "/filter")]; }
        }
        if (definition.ResultLimit is <= 0)
            return [new("record_set.result_limit_invalid", "/resultLimit")];
        for (var index = 0; index < definition.Projection.Count; index++)
            if (trait is null && definition.Projection[index].RecordType is not null)
                return [new("record_set.admission_incomplete", $"/projection/{index}/recordType")];
        for (var index = 0; index < definition.Traversals.Count; index++)
        {
            var traversal = definition.Traversals[index];
            if (traversal.Direction != "forward" && traversal.Direction != "backward")
                return [new("record_set.admission_incomplete", $"/traversals/{index}/direction")];
            if (trait is not null && traversal.Direction == "forward")
                return [new("record_set.admission_incomplete", $"/traversals/{index}/direction")];
            if ((traversal.Direction == "forward" && traversal.ReferringType is not null)
                || (traversal.Direction == "backward" && string.IsNullOrWhiteSpace(traversal.ReferringType)))
                return [new("record_set.admission_incomplete", $"/traversals/{index}/referringType")];
        }
        return [];
    };

    /// <summary>Checks the source head at commit; callers must first run Admission to verify the exact Trait digest.</summary>
    public static DefinitionDependencyDerivation Dependencies { get; } = (document, head) =>
    {
        var definition = RecordSetDefinitionJson.Deserialize(document.BodyJson);
        if (definition.Source.Trait is null)
        {
            var source = head(new(document.Key.Tenant, DefinitionKind.Records, definition.Source.RecordType!));
            if (source is null)
                throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.source_unresolved", "/source/recordType")]);
            var sourceFields = ReadRecordType(source).Fields;
            if (definition.Projection.Count != 0 || definition.Order.Count != 0)
            {
                var refusals = ViewDefinitionCatalogue.UnknownFields(sourceFields.Select(field => field.FieldKey), definition.Projection.Select((item, index) => (item.Field, $"/projection/{index}/field"))
                    .Concat(definition.Order.Select((item, index) => (item.Field, $"/order/{index}/field"))));
                if (refusals.Count != 0) throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, refusals);
            }
            for (var index = 0; index < definition.Traversals.Count; index++)
            {
                var traversal = definition.Traversals[index];
                var owner = traversal.Direction == "forward" ? source : head(new(document.Key.Tenant, DefinitionKind.Records, traversal.ReferringType!));
                var fields = owner is null ? [] : ReadRecordType(owner).Fields;
                var reference = fields.FirstOrDefault(field => StringComparer.Ordinal.Equals(field.FieldKey, traversal.Field))?.Reference;
                if (reference is null || (traversal.Direction == "forward" && (!string.IsNullOrWhiteSpace(reference.TargetTraitId) || RecordReferenceEligibility.TargetKinds(reference) != 1)) || (traversal.Direction == "backward" &&
                    (reference.TargetTypeId is null || reference.RequiredTraitId is not null ||
                     !RecordReferenceEligibility.Admits(reference, definition.Source.RecordType!, null, null))))
                    throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.traversal_invalid", $"/traversals/{index}/field")]);
            }
        }
        else
        {
            var trait = definition.Source.Trait;
            for (var index = 0; index < definition.Traversals.Count; index++)
            {
                var traversal = definition.Traversals[index];
                var referring = head(new(document.Key.Tenant, DefinitionKind.Records, traversal.ReferringType!));
                var fields = referring is null ? [] : ReadRecordType(referring).Fields;
                var reference = fields.FirstOrDefault(field => StringComparer.Ordinal.Equals(field.FieldKey, traversal.Field))?.Reference;
                var target = reference?.TargetTypeId is { } targetId ? head(new(document.Key.Tenant, DefinitionKind.Records, targetId)) : null;
                var member = target is null ? null : ReadRecordType(target);
                if (reference is null || member is null || reference.RequiredTraitId is not null ||
                    !RecordReferenceEligibility.Admits(reference, member.RecordTypeId, null, null) ||
                    !RecordReferenceEligibility.DeclaresExact(member.Traits, trait.Id, trait.Version, trait.Digest, (_, _) => trait.Digest))
                    throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.traversal_invalid", $"/traversals/{index}/field")]);
            }
            for (var index = 0; index < definition.Projection.Count; index++)
            {
                var projection = definition.Projection[index];
                if (projection.RecordType is null) continue;
                var revision = head(new(document.Key.Tenant, DefinitionKind.Records, projection.RecordType));
                if (revision is null) throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.member_unresolved", $"/projection/{index}/recordType")]);
                var member = ReadRecordType(revision);
                if (!RecordReferenceEligibility.DeclaresExact(member.Traits, trait.Id, trait.Version, trait.Digest, (_, _) => trait.Digest))
                    throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.member_not_in_trait", $"/projection/{index}/recordType")]);
                var refusals = ViewDefinitionCatalogue.UnknownFields(member.Fields.Select(field => field.FieldKey), [(projection.Field, $"/projection/{index}/field")]);
                if (refusals.Count != 0) throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, refusals);
            }
        }
        return [];
    };

    private static RecordTypeDocument ReadRecordType(DefinitionRevision revision)
    {
        try
        {
            var document = RecordTypeDefinitionJson.Deserialize(System.Text.Encoding.UTF8.GetBytes(revision.Document.BodyJson));
            if (document.Envelope is null || string.IsNullOrWhiteSpace(document.Name) || string.IsNullOrWhiteSpace(document.RecordTypeId) || !StringComparer.Ordinal.Equals(document.RecordTypeId, revision.Document.Key.DefinitionId) ||
                document.Fields is null || RecordTypeDefinitionJson.FirstMissing(document) is not null)
                throw new JsonException("Incomplete Record Type body.");
            return document;
        }
        catch (JsonException)
        {
            throw new DefinitionRefusalException(DefinitionAdmissionPhase.Publish, [new("record_set.source_body_invalid", "/source")]);
        }
    }

    /// <summary>Saves a record-set draft at an exact version and stream revision.</summary>
    public ValueTask<DefinitionRevision> SaveDraftAsync(RecordSetDefinition definition, string version, long expectedRevision,
        string requestId, CancellationToken cancellationToken = default) =>
        _store.SaveDraftAsync(new(KeyOf(definition.Tenant, definition.Id), version, version, RecordSetDefinitionJson.Serialize(definition)),
            expectedRevision, requestId, cancellationToken);

    /// <summary>Publishes a draft through the shared admission and commit fence.</summary>
    public ValueTask<DefinitionRevision> PublishAsync(string tenant, string id, string version, long expectedRevision,
        string requestId, CancellationToken cancellationToken = default) =>
        _store.PublishAsync(KeyOf(tenant, id), version, expectedRevision, requestId, cancellationToken);

    /// <summary>Restores published bytes as a new draft.</summary>
    public ValueTask<DefinitionRevision> RestoreAsDraftAsync(string tenant, string id, string sourceVersion, string draftVersion,
        long expectedRevision, string requestId, CancellationToken cancellationToken = default) =>
        _store.RestoreAsDraftAsync(KeyOf(tenant, id), sourceVersion, draftVersion, draftVersion, expectedRevision, requestId, cancellationToken);

    /// <summary>Lists append-only stream history for authoring.</summary>
    public ValueTask<IReadOnlyList<DefinitionRevision>> ListHistoryAsync(string tenant, string id, CancellationToken cancellationToken = default) =>
        _store.ListHistoryAsync(KeyOf(tenant, id), cancellationToken);

    /// <summary>Returns the highest published semantic version for authoring.</summary>
    public ValueTask<DefinitionRevision?> GetPublishedHeadAsync(string tenant, string id, CancellationToken cancellationToken = default) =>
        _store.GetPublishedHeadAsync(KeyOf(tenant, id), cancellationToken);
    /// <summary>The namespace key for one record set.</summary>
    public static DefinitionKey KeyOf(string tenant, string id) => new(tenant, DefinitionKind.RecordSets, id);
}
