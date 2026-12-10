using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetReviewTests
{
    private static InMemoryVersionedDefinitionStore Store() => new(
        new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
        new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
        new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });

    [Theory]
    [InlineData("\"PackageId\":\"pack-b\"")]
    [InlineData("\"ResultLimit\":5")]
    [InlineData("\"packageId\":\"pack-a\",\"packageId\":\"pack-b\"")]
    public async Task ADR0210_Decision1_RecordSetWireRejectsCaseVariantsAndDuplicateMembers(string member)
    {
        var body = "{\"tenant\":\"a\",\"id\":\"set\",\"name\":\"Set\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[]," + member + "}";
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.body_invalid");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await Store().SaveDraftAsync(document, 0, "draft"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.body_invalid");
    }
}

