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
}
