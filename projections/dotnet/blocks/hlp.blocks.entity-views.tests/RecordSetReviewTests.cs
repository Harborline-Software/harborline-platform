using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetReviewTests
{
    private static InMemoryVersionedDefinitionStore Store() => new(
        new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
        new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
        new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });

    [Theory]
    [InlineData("\"PackageId\":\"pack-b\"")]
    [InlineData("\"ResultLimit\":5")]
    [InlineData("\"packageId\":\"pack-a\",\"packageId\":\"pack-b\"")]
    public async Task ADR0210_Decision1_RecordSetWireRejectsCaseVariantsAndDuplicateMembers(string member)
    {
        var body = "{\"tenant\":\"a\",\"id\":\"set\",\"name\":\"Set\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[]," + member + "}";
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.body_invalid");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await Store().SaveDraftAsync(document, 0, "draft"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.body_invalid");
    }
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ADR0210_Decision2_InstallUsesSemanticHeadRegardlessOfClosureOrder(bool reverse)
    {
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        string Body(bool legacy) => System.Text.Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(new(new("a", "operations", new(1, 0)), "orders", "orders", legacy ? [new("legacy", "Legacy")] : [])));
        var old = new DefinitionRevision(new(key, "1.0.0", "1.0.0", Body(true)), 1, DefinitionStatus.Published, "old");
        var current = new DefinitionRevision(new(key, "2.0.0", "2.0.0", Body(false)), 2, DefinitionStatus.Published, "current");
        var entry = new RecordSetInstallEntry("set", "1.0.0", RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [new("legacy")], [], [])));
        var result = RecordSetInstallAdmission.Check("a", [], [entry], reverse ? [current, old] : [old, current]);
        Assert.Contains(result.Refusals, r => r.Code == ViewDefinitionCodes.FieldUnknown && r.Pointer == "/projection/0/field");
    }

    [Theory]
    [InlineData("projection")]
    [InlineData("traversals")]
    [InlineData("order")]
    public async Task ADR0208_Decision1_NullElementsRefuseAtPublicationAndInstall(string member)
    {
        var valid = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], []));
        var body = valid.Replace("\"" + member + "\":[]", "\"" + member + "\":[null]", StringComparison.Ordinal);
        var store = Store();
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.body_invalid" && r.Pointer == "/" + member + "/0");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.SaveDraftAsync(document, 0, "draft"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.body_invalid" && r.Pointer == "/" + member + "/0");
        var report = RecordSetInstallAdmission.Check("a", [null], [new("set", "1.0.0", body)], []);
        Assert.Contains(report.Refusals, r => r.Code == "record_set.body_invalid" && r.Pointer == "/" + member + "/0");
        Assert.Contains(report.Refusals, r => r.Code == "record_set.pin_missing");
    }
    [Fact]
    public void ADR0210_Decision2_InstallReportsMalformedRecordTypeAlongsideOtherRefusals()
    {
        var key = new DefinitionKey("a", DefinitionKind.Records, "orders");
        var source = new DefinitionRevision(new(key, "1.0.0", "1.0.0", "{"), 1, DefinitionStatus.Published, "unused");
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [new("title")], [], []));
        var report = RecordSetInstallAdmission.Check("a", [null], [new("set", "1.0.0", body)], [source]);
        Assert.Contains(report.Refusals, r => r.Code == "record_set.source_body_invalid");
        Assert.Contains(report.Refusals, r => r.Code == "record_set.pin_missing");
    }

    [Theory]
    [InlineData("member", "/projection/0/recordType")]
    [InlineData("direction", "/traversals/0/direction")]
    [InlineData("forward", "/traversals/0/referringType")]
    [InlineData("backward", "/traversals/0/referringType")]
    public void ADR0208_Decisions4And5_IncompleteShapesNameTheirMember(string shape, string pointer)
    {
        var projection = shape == "member" ? new[] { new RecordSetProjection("title", "member") } : [];
        var traversal = shape == "direction" ? new[] { new RecordSetTraversal("sideways", "link") } : shape == "forward" ? [new("forward", "link", "other")] : shape == "backward" ? [new("backward", "link")] : Array.Empty<RecordSetTraversal>();
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), projection, traversal, []));
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.admission_incomplete" && r.Pointer == pointer);
    }
    [Fact]
    public void ADR0208_Decision3_rules_ck_22_BlankFilterNameRefuses()
    {
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], [], Filter: new("", "1.0.0", "digest")));
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "rule.reference.malformed" && r.Pointer == "/filter");
    }
    [Fact]
    public void ADR0208_Decision1_CatalogueIdMismatchRefuses()
    {
        var body = RecordSetDefinitionJson.Serialize(new("a", "other", "Set", new("orders"), [], [], []));
        var document = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(document, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "definition.catalogue_mismatch" && r.Pointer == "/");
    }

    [Fact]
    public void ADR0210_Decision2_InstallRefusalsIdentifyEachPinAndEntry()
    {
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], []));
        var entry = new RecordSetInstallEntry("set", "1.0.0", body);
        var other = entry with { BodyJson = body.Replace("\"name\":\"Set\"", "\"name\":\"Other\"", StringComparison.Ordinal) };
        var result = RecordSetInstallAdmission.Check("a", [null, new("other", "1.0.0", "digest")], [entry, other], []);
        Assert.Contains(result.Refusals, r => r.Code == "record_set.pin_missing" && r.Target == "pin:0");
        Assert.Contains(result.Refusals, r => r.Code == "record_set.cross_package_pin" && r.Target == "pin:1");
        Assert.Contains(result.Refusals, r => r.Code == "record_set.shipped_entry_conflict" && r.Target == "entry:1:set@1.0.0");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ADR0210_Decision2_InstallRefusesDifferingDuplicateEntriesWithoutPins(bool reverse)
    {
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], []));
        var entry = new RecordSetInstallEntry("set", "1.0.0", body);
        var other = entry with { BodyJson = body.Replace("\"name\":\"Set\"", "\"name\":\"Other\"", StringComparison.Ordinal) };
        var result = RecordSetInstallAdmission.Check("a", [], reverse ? [other, entry] : [entry, other], []);
        Assert.Contains(result.Refusals, r => r.Code == "record_set.shipped_entry_conflict" && r.Target == "entry:1:set@1.0.0");
    }

    [Fact]
    public async Task ADR0210_Decision1_ExportIdentityRefusesDifferentVersionLabelAndId()
    {
        var store = Store();
        var source = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(source, "1.0.0", "1.0.0", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[]}"""), 0, "source");
        await store.PublishAsync(source, "1.0.0", 1, "source-publish");
        var key = RecordSetDefinitionCatalogue.KeyOf("a", "set");
        var body = RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [], []));
        await store.SaveDraftAsync(new(key, "1.0.0", "2.0.0", body), 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.PublishAsync(key, "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.version_mismatch");
    }

}
