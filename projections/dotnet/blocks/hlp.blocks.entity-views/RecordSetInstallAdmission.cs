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
        DefinitionRevision? Resolve(DefinitionBinding binding) => sourceClosure.FirstOrDefault(r => r.Status == DefinitionStatus.Published && r.Document.Key == binding.Key && r.Document.VersionId == binding.VersionId);
        DefinitionRevision? Head(DefinitionKey key) => InMemoryVersionedDefinitionStore.SelectPublishedHead(sourceClosure, key);
        foreach (var entry in entries)
        {
            var document = new DefinitionDocument(new(tenant, DefinitionKind.RecordSets, entry.Id), entry.Version, entry.Version, entry.BodyJson);
            var admission = RecordSetDefinitionCatalogue.AdmissionWithClosure(rules)(document, DefinitionAdmissionPhase.Install, Resolve);
            refusals.AddRange(admission);
            if (admission.Count == 0)
            {
                try { _ = RecordSetDefinitionCatalogue.Dependencies(document, Head); }
                catch (DefinitionRefusalException error) { refusals.AddRange(error.Refusals); }
                catch (System.Text.Json.JsonException) { refusals.Add(new("record_set.body_invalid", "")); }
            }
        }
        foreach (var pin in pins)
        {
            if (pin is null || string.IsNullOrWhiteSpace(pin.Id)) { refusals.Add(new("record_set.pin_missing", "/pin")); continue; }
            if (string.IsNullOrWhiteSpace(pin.Version)) { refusals.Add(new("record_set.pin_version_required", "/pin/version")); continue; }
            if (string.IsNullOrWhiteSpace(pin.Digest)) { refusals.Add(new("record_set.pin_digest_required", "/pin/digest")); continue; }
            if (!entries.Any(entry => entry.Id == pin.Id)) { refusals.Add(new("record_set.cross_package_pin", "/pin")); continue; }
            var matches = entries.Where(entry => entry.Id == pin.Id && entry.Version == pin.Version).ToArray();
            if (matches.Length != 1) { refusals.Add(new("record_set.pin_unresolved", "/pin/version")); continue; }
            var digest = "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(matches[0].BodyJson)));
            if (!StringComparer.Ordinal.Equals(digest, pin.Digest)) refusals.Add(new("record_set.pin_digest_mismatch", "/pin/digest"));
        }
        return new(DefinitionAdmissionPhase.Install, refusals);
    }
}



