using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.RuleEngine.References;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetFilterAdmissionTests
{
    private static async Task<InMemoryVersionedDefinitionStore> Store(PinnedClosure? closure)
    {
        var store = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies },
            null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.AdmissionWithClosure(closure) });
        var key = new DefinitionKey("tenant-a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "source-publish");
        return store;
    }

    [Fact]
    public async Task ADR0208_Decision3_views_ck_14_rules_ck_22_ExactFilterBindsOnlyFromClosure()
    {
        var predicate = new NamedPredicate("overdue", "1.0.0", "true");
        var store = await Store(new([predicate], []));
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [], [], predicate.Pin), "1.0.0", 0, "draft");
        Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish")).Status);
    }

    [Theory]
    [InlineData("latest", false, false, "rule.reference.floating")]
    [InlineData("2.0.0", false, false, "rule.reference.unresolved")]
    [InlineData("1.0.0", true, false, "rule.reference.digest_mismatch")]
    [InlineData("1.0.0", false, true, "rule.reference.unresolved")]
    public async Task ADR0208_Decision3_views_ck_14_rules_ck_22_FilterPinRefusesWithoutExactClosure(string version, bool stale, bool noClosure, string code)
    {
        var predicate = new NamedPredicate("overdue", "1.0.0", "true");
        var store = await Store(noClosure ? null : new([predicate], []));
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var pin = new ExactPin("overdue", version, stale ? "wrong" : predicate.Pin.Digest);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [], [], pin), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, x => x.Code == code && x.Pointer == "/filter");
    }
}
