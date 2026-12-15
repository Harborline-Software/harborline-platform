using Harborline.Blocks.BuilderDefinitions;
using Harborline.Blocks.EntityViews;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetExportTests
{
    [Fact]
    public void ADR0210_Consequences_ExportOnlyPublishedInIdAndVersionOrderWithUnchangedBodiesAndPins()
    {
        static DefinitionRevision Revision(string id, string version, DefinitionStatus status, DefinitionKind kind = DefinitionKind.RecordSets)
            => new(new(new("tenant-a", kind, id), version, version, "{}"), 1, status,
                "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a");
        var result = RecordSetDefinitionExporter.Export([
            Revision("z", "1.0.0", DefinitionStatus.Published),
            Revision("a", "2.0.0", DefinitionStatus.Published),
            Revision("a", "1.0.0", DefinitionStatus.Published),
            Revision("draft", "1.0.0", DefinitionStatus.Draft),
            Revision("other", "1.0.0", DefinitionStatus.Published, DefinitionKind.Records)]);
        Assert.Equal(new[] { "a@1.0.0", "a@2.0.0", "z@1.0.0" }, result.Select(x => x.Entry.Id + "@" + x.Entry.Version));
        Assert.All(result, x => { Assert.Equal("{}", x.Entry.BodyJson); Assert.Equal("sha256:44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a", x.Pin.Digest); });
    }

    [Fact(DisplayName = "T-486/record-set-content-kind ADR-0212 decision 15: an exported record set entry travels as content kind 22 under pillar 9, and a view still travels as 10")]
    [Trait("Holds", "views-ck-1")]
    public void T486_record_set_content_kind_ADR0212_decision15_an_exported_record_set_entry_carries_kind_22_and_pillar_9()
    {
        // Oracle, literal: ADR-0214 decision 6 (RecordSetDefinition 22, Views) and DES-0017 views-ck-1 (ViewDefinition 10,
        // Views pillar 9). The entry is produced by the exporter, not built here.
        var entry = Assert.Single(RecordSetDefinitionExporter.Export([
            new DefinitionRevision(new(new("tenant-a", DefinitionKind.RecordSets, "work.open"), "1.0.0", "1.0.0", "{}"), 1,
                DefinitionStatus.Published, "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a")]));

        Assert.Equal((22, 9), (entry.ContentKind, entry.Primitive));
        // ViewDefinitionPackageEntry carries no kind member; a view's wire kind is ViewsPackIdentity.ContentKind.
        Assert.Equal((10, 9), (ViewsPackIdentity.ContentKind, ViewsPackIdentity.Primitive));
        Assert.NotEqual(ViewsPackIdentity.ContentKind, entry.ContentKind);
    }
}
