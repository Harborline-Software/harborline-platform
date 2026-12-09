using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetTraitQueryTests
{
    [Theory]
    [InlineData(true, false, "site", true)]
    [InlineData(false, true, "site", true)]
    [InlineData(true, false, "missing", false)]
    [InlineData(false, true, "missing", false)]
    public async Task ADR0208_Decisions4And9_TraitSlotProjectionAndOrderingPublish(bool projection, bool order, string field, bool admitted)
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = TraitDefinitionStore.Admission(new(1, 0, 1)) },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var traits = new TraitDefinitionStore(store);
        await traits.CreateDraftAsync(new("tenant-a", "eam", "Locatable", "1.0.0", new(1, 0), [new("site", new(true, 1, 1, [], null), true, false)], "eam-core"), "draft");
        var trait = await traits.PublishAsync("tenant-a", "eam.locatable", "1.0.0", 1, "publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", CatalogueFieldSource.DigestOf(trait))), projection ? [new(field)] : [], [], order ? [new(field, ViewSortDirection.Ascending)] : []), "1.0.0", 0, "set-draft");
        if (admitted) Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish")).Status);
        else
        {
            var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish"));
            Assert.Contains(error.Refusals, refusal => refusal.Code == ViewDefinitionCodes.FieldUnknown && refusal.Pointer == (projection ? "/projection/0/field" : "/order/0/field"));
        }
    }
}
