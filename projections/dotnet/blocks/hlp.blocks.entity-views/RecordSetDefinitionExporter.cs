using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;

namespace Harborline.Blocks.EntityViews;

/// <summary>A shipped record-set definition and its exact published identity.</summary>
public sealed record RecordSetExportEntry(RecordSetInstallEntry Entry, RecordSetPin Pin)
{
    /// <summary>Gets the transport content kind a record set travels as (ADR-0212 decision 15).</summary>
    public int ContentKind => ViewsPackIdentity.RecordSetContentKind;
    /// <summary>Gets the Views primitive bucket.</summary>
    public int Primitive => ViewsPackIdentity.Primitive;
}

/// <summary>Exports published record sets in deterministic identity order.</summary>
public static class RecordSetDefinitionExporter
{
    /// <summary>Copies published bodies without rewriting them and carries their exact pins.</summary>
    public static IReadOnlyList<RecordSetExportEntry> Export(IEnumerable<DefinitionRevision> revisions)
    {
        ArgumentNullException.ThrowIfNull(revisions);
        return revisions.Where(revision => revision.Status == DefinitionStatus.Published && revision.Document.Key.Kind == DefinitionKind.RecordSets)
            .OrderBy(revision => revision.Document.Key.DefinitionId, StringComparer.Ordinal)
            .ThenBy(revision => revision.Document.Version, StringComparer.Ordinal)
            .Select(revision => new RecordSetExportEntry(
                new(revision.Document.Key.DefinitionId, revision.Document.Version, revision.Document.BodyJson),
                new(revision.Document.Key.DefinitionId, revision.Document.Version, CatalogueFieldSource.DigestOf(revision))))
            .ToArray();
    }
}
