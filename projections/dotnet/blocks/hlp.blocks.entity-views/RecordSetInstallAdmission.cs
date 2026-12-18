using System.Security.Cryptography;
using System.Text;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.RuleEngine.References;

namespace Harborline.Blocks.EntityViews;

/// <summary>A record-set body and exact version shipped in a pack.</summary>
public sealed record RecordSetInstallEntry(string Id, string Version, string BodyJson);

/// <summary>The aggregate result of a record-set install admission.</summary>
public sealed record RecordSetInstallReport(DefinitionAdmissionPhase Stage, IReadOnlyList<DefinitionRefusal> Refusals);

/// <summary>Checks pins and shipped definitions against the pack closure without writing or using the live catalogue.</summary>
public static class RecordSetInstallAdmission
{
    /// <summary>Admits the supplied entries and pins as a whole.</summary>
    public static RecordSetInstallReport Check(string tenant, IReadOnlyList<RecordSetPin?> pins, IReadOnlyList<RecordSetInstallEntry> entries,
        IReadOnlyList<DefinitionRevision> sourceClosure, PinnedClosure? rules = null)
    {
        ArgumentNullException.ThrowIfNull(pins);
        ArgumentNullException.ThrowIfNull(entries);
        ArgumentNullException.ThrowIfNull(sourceClosure);
        var refusals = new List<DefinitionRefusal>();
        for (var index = 0; index < sourceClosure.Count; index++)
            if (sourceClosure[index]?.Document?.BodyJson is null) refusals.Add(new("record_set.closure_invalid", "/sourceClosure", $"closure:{index}"));
        for (var index = 0; index < sourceClosure.Count; index++)
        {
            var candidate = sourceClosure[index]?.Document;
            if (candidate?.Key is not null && sourceClosure.Take(index).Any(previous => previous?.Document?.Key == candidate.Key &&
                previous.Document.Version == candidate.Version && !StringComparer.Ordinal.Equals(previous.Document.BodyJson, candidate.BodyJson)))
                refusals.Add(new("record_set.shipped_entry_conflict", "/sourceClosure", $"closure:{index}"));
        }
        var closure = sourceClosure.Where(revision => revision?.Document?.BodyJson is not null).ToArray();
        DefinitionRevision? Resolve(DefinitionBinding binding) => closure.FirstOrDefault(r => r.Status == DefinitionStatus.Published && r.Document.Key == binding.Key && r.Document.VersionId == binding.VersionId);
        DefinitionRevision? Head(DefinitionKey key)
        {
            if (closure.Any(revision => revision.Status == DefinitionStatus.Published && revision.Document.Key == key && !InMemoryVersionedDefinitionStore.IsValidDefinitionVersion(revision.Document.Version)))
                throw new DefinitionRefusalException(DefinitionAdmissionPhase.Install, [new("definition.version_invalid", "/sourceClosure/version")]);
            return InMemoryVersionedDefinitionStore.SelectPublishedHead(closure, key);
        }
        for (var index = 0; index < entries.Count; index++)
        {
            var entry = entries[index];
            if (entry is null) { refusals.Add(new("record_set.entry_invalid", "/entries", $"entry:{index}")); continue; }
            var target = $"entry:{index}:{entry.Id}@{entry.Version}";
            if (entries.Take(index).Any(previous => previous is not null && previous.Id == entry.Id && previous.Version == entry.Version && !StringComparer.Ordinal.Equals(previous.BodyJson, entry.BodyJson)))
                refusals.Add(new("record_set.shipped_entry_conflict", "/entries", target));
            if (entry.BodyJson is null) { refusals.Add(new("record_set.body_invalid", "", target)); continue; }
            if (string.IsNullOrWhiteSpace(entry.Id)) { refusals.Add(new("definition.id_required", "/definitionId", target)); continue; }
            if (!InMemoryVersionedDefinitionStore.IsValidDefinitionVersion(entry.Version)) { refusals.Add(new("definition.version_invalid", "/version", target)); continue; }
            var document = new DefinitionDocument(new(tenant, DefinitionKind.RecordSets, entry.Id), entry.Version, entry.Version, entry.BodyJson);
            var admission = RecordSetDefinitionCatalogue.AdmissionWithClosure(rules)(document, DefinitionAdmissionPhase.Install, Resolve);
            refusals.AddRange(admission.Select(refusal => refusal with { Target = target }));
            if (admission.Count == 0)
            {
                try { _ = RecordSetDefinitionCatalogue.Dependencies(document, Head); }
                catch (DefinitionRefusalException error) { refusals.AddRange(error.Refusals.Select(refusal => refusal with { Target = target })); }
            }
        }
        for (var index = 0; index < pins.Count; index++)
        {
            var pin = pins[index];
            var target = $"pin:{index}";
            if (pin is null || string.IsNullOrWhiteSpace(pin.Id)) { refusals.Add(new("record_set.pin_missing", "/pin", target)); continue; }
            if (string.IsNullOrWhiteSpace(pin.Version)) { refusals.Add(new("record_set.pin_version_required", "/pin/version", target)); continue; }
            if (string.IsNullOrWhiteSpace(pin.Digest)) { refusals.Add(new("record_set.pin_digest_required", "/pin/digest", target)); continue; }
            if (!entries.Any(entry => entry is not null && entry.Id == pin.Id)) { refusals.Add(new("record_set.cross_package_pin", "/pin", target)); continue; }
            var matches = entries.Where(entry => entry is not null && entry.Id == pin.Id && entry.Version == pin.Version).DistinctBy(entry => entry.BodyJson, StringComparer.Ordinal).ToArray();
            if (matches.Length != 1) { refusals.Add(new("record_set.pin_unresolved", "/pin/version", target)); continue; }
            if (matches[0].BodyJson is null) continue;
            var digest = "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(matches[0].BodyJson)));
            if (!StringComparer.Ordinal.Equals(digest, pin.Digest)) refusals.Add(new("record_set.pin_digest_mismatch", "/pin/digest", target));
        }
        return new(DefinitionAdmissionPhase.Install, refusals);
    }
}
