using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetCatalogueTests
{
    [Fact]
    public async Task ADR0210_Decision1_ADR0208_Decision1_views_ck_15_views_ck_7_records_ck_29_L783_RealCatalogueKeepsImmutableVersionedHistory()
    {
        var store = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var sourceKey = new DefinitionKey("tenant-a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(sourceKey, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source-draft");
        await store.PublishAsync(sourceKey, "1.0.0", 1, "source-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var definition = new RecordSetDefinition("tenant-a", "open-items", "Open items", new("orders"), [], [], []);
        var draft = await catalogue.SaveDraftAsync(definition, "1.0.0", 0, "draft");
        Assert.Null(await store.ResolvePublishedAsync(new(draft.Document.Key, "1.0.0")));
        Assert.Null(await catalogue.GetPublishedHeadAsync("tenant-a", "open-items"));
        var published = await catalogue.PublishAsync("tenant-a", "open-items", "1.0.0", 1, "publish");
        Assert.Equal("ceb52bcc3e8321950c5730885e163e9b8099c86a663e193b130bd85611c56e5e", published.Digest);
        var restored = await catalogue.RestoreAsDraftAsync("tenant-a", "open-items", "1.0.0", "2.0.0", 2, "restore");
        Assert.Null(await store.ResolvePublishedAsync(new(draft.Document.Key, "2.0.0")));
        await catalogue.PublishAsync("tenant-a", "open-items", "2.0.0", 3, "republish");
        Assert.Equal(published.Document.BodyJson, (await store.ResolvePublishedAsync(new(draft.Document.Key, "1.0.0")))!.Document.BodyJson);
        Assert.Equal(published.Document.BodyJson, restored.Document.BodyJson);
        Assert.Equal("2.0.0", (await catalogue.GetPublishedHeadAsync("tenant-a", "open-items"))!.Document.Version);
        Assert.Equal(new long[] { 1, 2, 3, 4 }, (await catalogue.ListHistoryAsync("tenant-a", "open-items")).Select(x => x.Revision));
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.SaveDraftAsync(
            published.Document with { BodyJson = "{}" }, 4, "replace"));
        Assert.Contains(error.Refusals, x => x.Code == "definition.version_immutable");
    }
    [Fact]
    public async Task ADR0210_Decision1_PublishedVersionCannotBeReplacedByDifferentBody()
    {
        var store = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "source-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var definition = new RecordSetDefinition("a", "set", "Original", new("orders"), [], [], []);
        await catalogue.SaveDraftAsync(definition, "1.0.0", 0, "first");
        await catalogue.PublishAsync("a", "set", "1.0.0", 1, "publish");
        var exception = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await catalogue.SaveDraftAsync(definition with { Name = "Replacement" }, "1.0.0", 2, "replace"));
        Assert.Contains(exception.Refusals, refusal => refusal.Code == "definition.version_immutable");
    }

    [Fact]
    public async Task ADR0071_Decision1_ADR0208_Decision1_views_eng_16_UncheckedQueryFeaturesFailClosed()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>(),
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var definition = new RecordSetDefinition("a", "set", "Set", new("orders"), [], [new("sideways", "unverified")], []);
        await catalogue.SaveDraftAsync(definition, "1.0.0", 0, "draft");
        var exception = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await catalogue.PublishAsync("a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(exception.Refusals, refusal => refusal.Code == "record_set.admission_incomplete");
        Assert.Null(await store.ResolvePublishedAsync(new(RecordSetDefinitionCatalogue.KeyOf("a", "set"), "1.0.0")));
    }}
