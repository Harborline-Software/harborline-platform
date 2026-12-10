using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetInstallRobustnessTests
{
    private static readonly DefinitionKey SourceKey = new("a", DefinitionKind.Records, "orders");
    private static RecordSetInstallEntry Entry(string id = "set", string version = "1.0.0", bool traversal = false) => new(id, version,
        RecordSetDefinitionJson.Serialize(new("a", id, "Set", new("orders"), traversal ? [] : [new("title")], traversal ? [new("forward", "link")] : [], [])));
    private static DefinitionRevision Source(string body, string version = "1.0.0") => new(new(SourceKey, version, version, body), 1, DefinitionStatus.Published, "digest");
    private static InMemoryVersionedDefinitionStore Store() => new(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
        new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
        new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });

    [Theory]
    [InlineData("{}", false)]
    [InlineData("{\"fields\":[null]}", false)]
    [InlineData("{}", true)]
    public async Task ADR0208_Decisions4And5_MalformedRecordTypeRefusesStoreAndInstall(string sourceBody, bool traversal)
    {
        var entry = Entry(traversal: traversal);
        var report = RecordSetInstallAdmission.Check("a", [null], [entry], [Source(sourceBody)]);
        Assert.Contains(report.Refusals, r => r.Code == "record_set.source_body_invalid" && r.Target == "entry:0:set@1.0.0");
        Assert.Contains(report.Refusals, r => r.Code == "record_set.pin_missing" && r.Target == "pin:0");
        var store = Store(); await store.SaveDraftAsync(new(SourceKey, "1.0.0", "1.0.0", sourceBody), 0, "source");
        await store.PublishAsync(SourceKey, "1.0.0", 1, "source-publish");
        var key = RecordSetDefinitionCatalogue.KeyOf("a", "set");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", entry.BodyJson), 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.PublishAsync(key, "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.source_body_invalid");
    }
    [Fact]
    public void ADR0210_Decision2_InvalidClosureVersionIsReportedForEntry()
    {
        var report = RecordSetInstallAdmission.Check("a", [], [Entry()], [Source("{}", "v1")]);
        Assert.Contains(report.Refusals, r => r.Code == "definition.version_invalid" && r.Target == "entry:0:set@1.0.0");
    }
    [Fact]
    public void ADR0210_Decision2_AdmissionAndDerivationRefusalsIdentifyEntry()
    {
        var malformed = Entry() with { BodyJson = "{" };
        var result = RecordSetInstallAdmission.Check("a", [], [malformed, Entry("second")], []);
        Assert.Contains(result.Refusals, r => r.Code == "record_set.body_invalid" && r.Target == "entry:0:set@1.0.0");
        Assert.Contains(result.Refusals, r => r.Code == "record_set.source_unresolved" && r.Target == "entry:1:second@1.0.0");
    }
    [Fact]
    public void ADR0210_Decision2_NullClosureAndEntryAreReported()
    {
        var report = RecordSetInstallAdmission.Check("a", [null], [null!], [null!]);
        Assert.Contains(report.Refusals, r => r.Code == "record_set.entry_invalid" && r.Target == "entry:0");
        Assert.Contains(report.Refusals, r => r.Code == "record_set.closure_invalid" && r.Target == "closure:0");
        Assert.Contains(report.Refusals, r => r.Code == "record_set.pin_missing");
    }
    [Theory]
    [InlineData("", "1.0.0", "definition.id_required")]
    [InlineData("set", "not-a-version", "definition.version_invalid")]
    public void ADR0210_Decision2_InvalidEntryIdentityRefuses(string id, string version, string code)
    {
        var entry = Entry(id, version);
        var report = RecordSetInstallAdmission.Check("a", [], [entry], []);
        Assert.Contains(report.Refusals, r => r.Code == code && r.Target == $"entry:0:{id}@{version}");
    }
    [Fact]
    public void ADR0210_Decision2_IdenticalShippedEntriesResolveAsOne()
    {
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], []));
        var entry = new RecordSetInstallEntry("set", "1.0.0", body);
        var digest = "sha256:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(body)));
        var report = RecordSetInstallAdmission.Check("a", [new("set", "1.0.0", digest)], [entry, entry], [Source("""{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}""")]);
        Assert.Empty(report.Refusals);
    }
    [Fact]
    public void ADR0208_Decision9_EnumCaseVariantRefuses()
    {
        var body = "{\"tenant\":\"a\",\"id\":\"set\",\"name\":\"Set\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[{\"field\":\"title\",\"direction\":\"ASCENDING\"}]}";
        var doc = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(doc, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.body_invalid");
    }
}
