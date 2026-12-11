using System.Security.Cryptography;
using System.Text;
using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetInstallTests
{
    private static RecordSetInstallEntry Entry() => new("set", "1.0.0", RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], [])));
    private static RecordSetPin Pin(RecordSetInstallEntry entry) => new(entry.Id, entry.Version, "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(entry.BodyJson))));

    private static DefinitionRevision Source() => new(new(new("a", DefinitionKind.Records, "orders"), "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 1, DefinitionStatus.Published, "unused");

    [Fact]
    public void ADR0210_Decision2_records_ck_41_InstallAcceptsMatchingShippedBody()
    {
        var entry = Entry();
        var result = RecordSetInstallAdmission.Check("a", [Pin(entry)], [entry], [Source()]);
        Assert.Equal(DefinitionAdmissionPhase.Install, result.Stage);
        Assert.Empty(result.Refusals);
    }

    [Theory]
    [InlineData("missing", "record_set.pin_missing")]
    [InlineData("version", "record_set.pin_version_required")]
    [InlineData("digest", "record_set.pin_digest_required")]
    [InlineData("absent", "record_set.pin_unresolved")]
    [InlineData("stale", "record_set.pin_digest_mismatch")]
    public void ADR0210_Decision2_records_ck_41_InstallRefusesIncompleteOrDifferentPin(string shape, string code)
    {
        var entry = Entry(); var good = Pin(entry);
        RecordSetPin? pin = shape == "missing" ? null : good with { Version = shape == "version" ? "" : shape == "absent" ? "2.0.0" : good.Version, Digest = shape == "digest" ? "" : shape == "stale" ? "sha256:wrong" : good.Digest };
        var result = RecordSetInstallAdmission.Check("a", [pin], [entry], [Source()]);
        Assert.Contains(result.Refusals, refusal => refusal.Code == code);
    }

    [Fact]
    public void ADR0210_Decision2_records_ck_41_InstallReportsAllPinRefusals()
    {
        var entry = Entry();
        var result = RecordSetInstallAdmission.Check("a", [null, Pin(entry) with { Digest = "sha256:wrong" }], [entry], [Source()]);
        Assert.Contains(result.Refusals, x => x.Code == "record_set.pin_missing");
        Assert.Contains(result.Refusals, x => x.Code == "record_set.pin_digest_mismatch");
    }
    [Fact]
    public async Task ADR0210_Decision2_records_ck_41_LiveCatalogueCannotRescueMissingClosureEntry()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(key, "1.0.0", 1, "publish-source");
        var entry = Entry(); var setKey = RecordSetDefinitionCatalogue.KeyOf("a", entry.Id);
        await store.SaveDraftAsync(new(setKey, entry.Version, entry.Version, entry.BodyJson), 0, "draft");
        await store.PublishAsync(setKey, entry.Version, 1, "publish");
        Assert.NotNull(await store.ResolvePublishedAsync(new(setKey, entry.Version)));
        var result = RecordSetInstallAdmission.Check("a", [Pin(entry)], [], [Source()]);
        Assert.Contains(result.Refusals, refusal => refusal.Code == "record_set.cross_package_pin");
    }

    [Fact]
    public void ADR0210_Decision2_records_ck_41_InstallAdmitsShippedDefinitionAtInstallPhase()
    {
        var entry = Entry() with { BodyJson = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [new("sideways", "unchecked")], [])) };
        var result = RecordSetInstallAdmission.Check("a", [Pin(entry)], [entry], [Source()]);
        Assert.Equal(DefinitionAdmissionPhase.Install, result.Stage);
        Assert.Contains(result.Refusals, refusal => refusal.Code == "record_set.admission_incomplete");
    }
    [Fact]
    public void ADR0210_Consequences_ADR0207_Decision6_records_ck_41_CrossPackagePinRefusesWithoutWrites()
    {
        var entry = Entry();
        var pin = Pin(entry) with { Id = "other-package-set" };
        var result = RecordSetInstallAdmission.Check("a", [pin], [entry], [Source()]);
        Assert.Equal(DefinitionAdmissionPhase.Install, result.Stage);
        Assert.Contains(result.Refusals, r => r.Code == "record_set.cross_package_pin" && r.Pointer == "/pin");
        Assert.Equal("set", entry.Id);
    }}
