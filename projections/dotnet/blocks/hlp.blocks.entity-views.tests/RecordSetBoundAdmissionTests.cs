using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetBoundAdmissionTests
{
    private static async Task<InMemoryVersionedDefinitionStore> Store()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "source-publish");
        return store;
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public async Task ADR0212_Decision1_views_eng_18_InvalidLimitRefusedByStore(int limit)
    {
        var store = await Store();
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("a", "set", "Set", new("orders"), [], [], [], ResultLimit: limit), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.result_limit_invalid" && r.Pointer == "/resultLimit");
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(5, true)]
    [InlineData(9, false)]
    public async Task ADR0212_Decision1_Decision12_views_eng_18_views_ck_10_LimitAndOverrideAreStored(int? limit, bool? allow)
    {
        var store = await Store();
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("a", "set", "Set", new("orders"), [], [], [], ResultLimit: limit, AllowOrderOverride: allow), "1.0.0", 0, "draft");
        var revision = await catalogue.PublishAsync("a", "set", "1.0.0", 1, "publish");
        var resolved = await store.ResolvePublishedAsync(new(revision.Document.Key, "1.0.0"));
        var definition = RecordSetDefinitionJson.Deserialize(resolved!.Document.BodyJson);
        Assert.Equal(limit, definition.ResultLimit);
        Assert.Equal(allow, definition.AllowOrderOverride);
        Assert.Equal(revision.Digest, resolved.Digest);
    }
    [Theory]
    [InlineData("1.5")]
    [InlineData("\"many\"")]
    [InlineData("\"5\"")]
    public async Task ADR0212_Decision1_views_eng_18_InvalidWireLimitRefusedAtStoreAdmission(string value)
    {
        var store = await Store();
        var body = "{\"tenant\":\"a\",\"id\":\"set\",\"name\":\"Set\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[],\"resultLimit\":" + value + "}";
        var key = RecordSetDefinitionCatalogue.KeyOf("a", "set");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", body), 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.PublishAsync(key, "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.result_limit_invalid" && r.Pointer == "/resultLimit");
    }
}
