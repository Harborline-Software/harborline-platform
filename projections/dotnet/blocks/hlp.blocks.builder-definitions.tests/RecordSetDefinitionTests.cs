using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

public sealed class RecordSetDefinitionTests
{
    [Fact]
    public async Task ADR0210_Decision1_ADR0208_Decision1_views_ck_15_L783_RecordSetsHaveIsolatedVersionedLifecycle()
    {
        Assert.Equal(17, (int)DefinitionKind.RecordSets);
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>(),
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = (_, _) => [] },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission>
        {
            [DefinitionKind.RecordSets] = (_, _, _) => [],
        });
        var key = new DefinitionKey("tenant-a", DefinitionKind.RecordSets, "open-items");
        var source = new DefinitionDocument(key, "1.0.0", "1.0.0", "{\"name\":\"open-items\"}");
        await store.SaveDraftAsync(source, 0, "draft");
        Assert.Null(await store.GetPublishedHeadAsync(key));
        await store.PublishAsync(key, "1.0.0", 1, "publish");
        await store.RestoreAsDraftAsync(key, "1.0.0", "2.0.0", "2.0.0", 2, "restore");
        await store.PublishAsync(key, "2.0.0", 3, "publish-restored");
        Assert.Equal("2.0.0", (await store.GetPublishedHeadAsync(key))!.Document.Version);
        Assert.Equal(new long[] { 1, 2, 3, 4 }, (await store.ListHistoryAsync(key)).Select(x => x.Revision));
        Assert.Null(await store.GetPublishedHeadAsync(key with { Tenant = "tenant-b" }));
    }
    [Fact]
    public void ADR0071_Decisions1And4_RecordSetsRequireBothAdmissionAndDerivation()
    {
        var plain = new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.RecordSets] = (_, _) => [] };
        var derivations = new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = (_, _) => [] };
        var missingDerivation = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(plain));
        Assert.Contains(missingDerivation.Refusals, r => r.Code == "definition.registry_unknown" && r.Pointer == "/dependencies");
        var missingCatalogue = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(plain, derivations));
        Assert.Contains(missingCatalogue.Refusals, r => r.Code == "definition.registry_unknown" && r.Pointer == "/catalogueAdmissions");
    }}
