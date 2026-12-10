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
        if (admitted)
        {
            var published = await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish");
            var exported = Assert.Single(RecordSetDefinitionExporter.Export([published]));
            Assert.Equal(published.Document.BodyJson, exported.Entry.BodyJson);
            Assert.Empty(RecordSetInstallAdmission.Check("tenant-a", [exported.Pin], [exported.Entry], [trait]).Refusals);
        }
        else
        {
            var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish"));
            Assert.Contains(error.Refusals, refusal => refusal.Code == ViewDefinitionCodes.FieldUnknown && refusal.Pointer == (projection ? "/projection/0/field" : "/order/0/field"));
        }
    }
    [Theory]
    [InlineData("1.0.0", "extra", true)]
    [InlineData("2.0.0", "extra", false)]
    [InlineData("1.0.0", "missing", false)]
    public async Task ADR0208_Decision4_ADR0212_Decision17_QualifiedMemberMustDeclareExactTraitAndField(string memberVersion, string field, bool admitted)
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = TraitDefinitionStore.Admission(new(1, 0, 1)) },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission, [DefinitionKind.Records] = (_, _, _) => [] });
        var traits = new TraitDefinitionStore(store);
        await traits.CreateDraftAsync(new("tenant-a", "eam", "Locatable", "1.0.0", new(1, 0), [], "eam-core"), "draft");
        var trait = await traits.PublishAsync("tenant-a", "eam.locatable", "1.0.0", 1, "publish");
        var member = new RecordTypeDocument(new("tenant-a", "operations", new(1, 0)), "Pump", "pump", [new("extra", "Extra")], [new("eam.locatable", memberVersion, [])]);
        var key = RecordTypeDefinitionStore.KeyOf("tenant-a", "pump");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", System.Text.Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(member))), 0, "member");
        await store.PublishAsync(key, "1.0.0", 1, "member-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", CatalogueFieldSource.DigestOf(trait))), [new(field, "pump")], [], []), "1.0.0", 0, "set-draft");
        if (admitted)
        {
            var published = await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish");
            Assert.Equal(DefinitionStatus.Published, published.Status);
            var memberRevision = await store.ResolvePublishedAsync(new(key, "1.0.0"));
            var entry = Assert.Single(RecordSetDefinitionExporter.Export([published]));
            Assert.Equal(published.Document.BodyJson, entry.Entry.BodyJson);
            var report = RecordSetInstallAdmission.Check("tenant-a", [entry.Pin], [entry.Entry], [trait, memberRevision!]);
            Assert.Empty(report.Refusals);
        }
        else await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish"));
    }
    [Fact]
    public async Task ADR0208_Decision5_TraitTraversalFailsClosedUntilTraitReferenceTarget()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = TraitDefinitionStore.Admission(new(1, 0, 1)) },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var traits = new TraitDefinitionStore(store);
        await traits.CreateDraftAsync(new("tenant-a", "eam", "Locatable", "1.0.0", new(1, 0), [], "eam-core"), "draft");
        var trait = await traits.PublishAsync("tenant-a", "eam.locatable", "1.0.0", 1, "publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", CatalogueFieldSource.DigestOf(trait))), [], [new("forward", "site")], []), "1.0.0", 0, "set-draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish"));
        Assert.Contains(error.Refusals, refusal => refusal.Code == "record_set.admission_incomplete");
    }
}


