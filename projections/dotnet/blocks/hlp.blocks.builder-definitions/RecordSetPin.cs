using Harborline.Foundation.Definitions;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>An exact consumer reference to a record-set revision.</summary>
public sealed record RecordSetPin(string Id, string Version, string Digest);

/// <summary>Resolves record-set pins using exact published revisions only.</summary>
public sealed class RecordSetPinResolver(IVersionedDefinitionStore store)
{
    private readonly IVersionedDefinitionStore _store = store ?? throw new ArgumentNullException(nameof(store));

    /// <summary>Resolves a pin and verifies its published body digest.</summary>
    public async ValueTask<DefinitionRevision> ResolveAsync(string tenant, RecordSetPin? pin, CancellationToken cancellationToken = default)
    {
        if (pin is null || string.IsNullOrWhiteSpace(pin.Id)) throw Refuse("record_set.pin_missing", "/pin");
        if (string.IsNullOrWhiteSpace(pin.Version)) throw Refuse("record_set.pin_version_required", "/pin/version");
        if (string.IsNullOrWhiteSpace(pin.Digest)) throw Refuse("record_set.pin_digest_required", "/pin/digest");
        var revision = await _store.ResolvePublishedAsync(new(new(tenant, DefinitionKind.RecordSets, pin.Id), pin.Version), cancellationToken).ConfigureAwait(false);
        if (revision is null) throw Refuse("record_set.pin_unresolved", "/pin/version");
        if (!StringComparer.Ordinal.Equals(CatalogueFieldSource.DigestOf(revision), pin.Digest)) throw Refuse("record_set.pin_digest_mismatch", "/pin/digest");
        return revision;
    }

    private static DefinitionRefusalException Refuse(string code, string pointer) => new(DefinitionAdmissionPhase.Publish, [new(code, pointer)]);
}
