using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetSourceAdmissionTests
{
    private static InMemoryVersionedDefinitionStore Store() => new(
        new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = TraitDefinitionStore.Admission(new(1, 0, 1)) },
        new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
        null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });

    [Fact]
    public async Task ADR0208_Decisions1And2_ADR0207_Decision5_ADR0212_Decision17_PublishedExactTraitAndDigestIsAdmitted()
    {
        var store = Store();
        var traits = new TraitDefinitionStore(store);
        await traits.CreateDraftAsync(new("tenant-a", "eam", "Locatable", "1.0.0", new(1, 0), [], "eam-core"), "trait-draft");
        var trait = await traits.PublishAsync("tenant-a", "eam.locatable", "1.0.0", 1, "trait-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var set = new RecordSetDefinition("tenant-a", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", CatalogueFieldSource.DigestOf(trait))), [], [], []);
        await catalogue.SaveDraftAsync(set, "1.0.0", 0, "set-draft");
        Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish")).Status);
    }

    [Theory]
    [InlineData(false, "1.0.0", false, "record_set.trait_unresolved")]
    [InlineData(true, "2.0.0", false, "record_set.trait_unresolved")]
    [InlineData(true, "1.0.0", true, "record_set.trait_digest_mismatch")]
    public async Task ADR0212_Decision17_DraftAbsentOrStaleTraitRefuses(bool publish, string version, bool stale, string code)
    {
        var store = Store();
        var traits = new TraitDefinitionStore(store);
        var trait = await traits.CreateDraftAsync(new("tenant-a", "eam", "Locatable", "1.0.0", new(1, 0), [], "eam-core"), "trait-draft");
        if (publish) trait = await traits.PublishAsync("tenant-a", "eam.locatable", "1.0.0", 1, "trait-publish");
        var set = new RecordSetDefinition("tenant-a", "set", "Set", new(Trait: new("eam.locatable", version, stale ? "sha256:wrong" : CatalogueFieldSource.DigestOf(trait))), [], [], []);
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(set, "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, x => x.Code == code && x.Pointer == "/source/trait");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ADR0208_Decision2_ExactlyOneSourceRequired(bool both)
    {
        var store = Store();
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var source = both ? new RecordSetSource("orders", new("eam.locatable", "1.0.0", "sha256:x")) : new RecordSetSource();
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", source, [], [], []), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, x => x.Code == "record_set.source_invalid" && x.Pointer == "/source");
    }
    [Fact]
    public async Task ADR0208_Decision2_UnpublishedRecordTypeRefuses()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var type = new DefinitionKey("tenant-a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(type, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "type-draft");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [], []), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.source_unresolved" && r.Pointer == "/source/recordType");
    }

    [Theory]
    [InlineData("{}", "record_set.body_invalid", "")]
    [InlineData("{\"tenant\":\"other\",\"id\":\"set\",\"name\":\"Set\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[]}", "definition.catalogue_mismatch", "/")]
    public async Task ADR0208_Decision1_BodyAndCatalogueIdentityAreChecked(string body, string code, string pointer)
    {
        var store = Store();
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(new(new("tenant-a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body), 0, "draft"));
        Assert.Contains(error.Refusals, r => r.Code == code && r.Pointer == pointer);
    }}
