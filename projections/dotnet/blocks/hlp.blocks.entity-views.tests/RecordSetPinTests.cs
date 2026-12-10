using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetPinTests
{
    private static async Task<(InMemoryVersionedDefinitionStore Store, DefinitionRevision Published)> Setup(bool? allow = null, int? limit = null, string? packageId = null)
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "source-publish");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("a", "set", "Set", new("orders"), [], [], [], ResultLimit: limit, AllowOrderOverride: allow, PackageId: packageId), "1.0.0", 0, "draft");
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
        var value = await resolver.ResolveAsync("a", null, new("set", "1.0.0", CatalogueFieldSource.DigestOf(revision)));
        Assert.Equal(limit, value.ResultLimit);

        Assert.Equal(allow ?? false, value.AllowOrderOverride);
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
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await new RecordSetResolver(store).ResolveAsync("a", null, pin));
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
    private sealed class TestConsumer(RecordSetResolver resolver, string? packageId = null)
    {
        public async Task PublishAsync(RecordSetPin pin) => _ = await resolver.ResolveAsync("a", packageId, pin);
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
    }    [Theory]
    [InlineData("pack-a", "pack-a", true)]
    [InlineData("pack-a", "pack-b", false)]
    [InlineData(null, null, true)]
    [InlineData(null, "pack-a", false)]
    [InlineData("pack-a", null, false)]
    [InlineData("", null, true)]
    [InlineData("Pack-a", "pack-a", false)]
    public async Task ADR0210_Consequences_ADR0207_Decision6_records_ck_41_ConsumerPublicationMatchesPackage(string? consumerPackage, string? targetPackage, bool admitted)
    {
        var (store, revision) = await Setup(packageId: targetPackage);
        var consumer = new TestConsumer(new RecordSetResolver(store), consumerPackage);
        var pin = new RecordSetPin("set", "1.0.0", CatalogueFieldSource.DigestOf(revision));
        var before = await store.ListHistoryAsync(revision.Document.Key);
        if (admitted) await consumer.PublishAsync(pin);
        else
        {
            var error = await Assert.ThrowsAsync<DefinitionRefusalException>(() => consumer.PublishAsync(pin));
            Assert.Equal(DefinitionAdmissionPhase.Publish, error.Stage);
            Assert.Contains(error.Refusals, refusal => refusal.Code == "record_set.cross_package_pin");
        }
        Assert.Equal(before, await store.ListHistoryAsync(revision.Document.Key));
    }    [Fact]
    public async Task ADR0210_Decision1_records_ck_41_PackageIdIsStoredAndCoveredByDigest()
    {
        var (_, packaged) = await Setup(packageId: "pack-a");
        var (_, unpackaged) = await Setup();
        Assert.Contains("\"packageId\":\"pack-a\"", packaged.Document.BodyJson, StringComparison.Ordinal);
        Assert.NotEqual(unpackaged.Digest, packaged.Digest);
        Assert.Equal(Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(packaged.Document.BodyJson))), packaged.Digest);
    }}
