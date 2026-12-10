using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetPinTests
{
    private static async Task<(InMemoryVersionedDefinitionStore Store, DefinitionRevision Published)> Setup(bool? allow = null, int? limit = null)
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", "{}"), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "source-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("a", "set", "Set", new("orders"), [], [], [], ResultLimit: limit, AllowOrderOverride: allow), "1.0.0", 0, "draft");
        var published = await catalogue.PublishAsync("a", "set", "1.0.0", 1, "publish");
        await catalogue.RestoreAsDraftAsync("a", "set", "1.0.0", "2.0.0", 2, "restore");
        return (store, published);
    }

    [Theory]
    [InlineData(null, null)]
    [InlineData(true, 8)]
    [InlineData(false, 4)]
    public async Task ADR0210_Decision2_rules_ck_22_records_ck_41_ADR0212_Decision12_ConsumerResolvesExactPin(bool? allow, int? limit)
    {
        var (store, revision) = await Setup(allow, limit);
        var resolver = new RecordSetResolver(store);
        var value = await resolver.ResolveAsync("a", new("set", "1.0.0", CatalogueFieldSource.DigestOf(revision)));
        Assert.Equal(limit, value.ResultLimit);
        Assert.Equal(allow, value.AllowOrderOverride);
        Assert.Equal(allow ?? false, value.AllowOrderOverride ?? false);
    }

    [Theory]
    [InlineData("missing", "record_set.pin_missing")]
    [InlineData("version", "record_set.pin_version_required")]
    [InlineData("digest", "record_set.pin_digest_required")]
    [InlineData("absent", "record_set.pin_unresolved")]
    [InlineData("draft", "record_set.pin_unresolved")]
    [InlineData("stale", "record_set.pin_digest_mismatch")]
    public async Task ADR0210_Decision2_rules_ck_22_records_ck_41_InvalidPinsRefuse(string kind, string code)
    {
        var (store, revision) = await Setup();
        RecordSetPin? pin = kind == "missing" ? null : new("set", kind == "version" ? "" : kind == "absent" ? "9.0.0" : kind == "draft" ? "2.0.0" : "1.0.0", kind == "digest" ? "" : kind == "stale" ? "sha256:stale" : CatalogueFieldSource.DigestOf(revision));
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await new RecordSetResolver(store).ResolveAsync("a", pin));
        Assert.Contains(error.Refusals, refusal => refusal.Code == code);
    }

    [Fact]
    public void ADR0210_Decision2_records_ck_41_ResolverHasNoUnpinnedResolution()
    {
        var methods = typeof(RecordSetResolver).GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.DeclaredOnly);
        Assert.Single(methods);
        Assert.Contains(methods[0].GetParameters(), p => p.ParameterType == typeof(RecordSetPin));
        Assert.Contains(typeof(RecordSetPin).GetProperties(), p => p.Name == "Version");
        Assert.Contains(typeof(RecordSetPin).GetProperties(), p => p.Name == "Digest");
    }
    private sealed class TestConsumer(RecordSetResolver resolver)
    {
        public async Task PublishAsync(RecordSetPin pin) => _ = await resolver.ResolveAsync("a", pin);
    }

    [Fact]
    public async Task ADR0210_Decision2_rules_ck_22_records_ck_41_ConsumerPublicationAdmitsOnlyExactPin()
    {
        var (store, revision) = await Setup();
        var consumer = new TestConsumer(new RecordSetResolver(store));
        var pin = new RecordSetPin("set", "1.0.0", CatalogueFieldSource.DigestOf(revision));
        await consumer.PublishAsync(pin);
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(() => consumer.PublishAsync(pin with { Digest = "sha256:stale" }));
        Assert.Contains(error.Refusals, refusal => refusal.Code == "record_set.pin_digest_mismatch");
    }}

