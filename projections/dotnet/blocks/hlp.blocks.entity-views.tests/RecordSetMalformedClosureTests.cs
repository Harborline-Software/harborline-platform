using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetMalformedClosureTests
{
    private static DefinitionRevision Revision(DefinitionKind kind, string id, string? body) => new(new(new("a", kind, id), "1.0.0", "1.0.0", body!), 1, DefinitionStatus.Published, "digest");
    private static RecordSetInstallEntry Entry(bool trait = false, bool member = false) => new("set", "1.0.0", RecordSetDefinitionJson.Serialize(new("a", "set", "Set", trait ? new(Trait: new("eam.locatable", "1.0.0", "sha256:digest")) : new("orders"), [new("title", member ? "pump" : null)], [], [])));
    private static DefinitionRevision Trait(string? body) => Revision(DefinitionKind.Traits, "eam.locatable", body);
    private static DefinitionRevision Record(string id, string? body) => Revision(DefinitionKind.Records, id, body);

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"fields\":[{\"field_key\":\"title\"}]}")]
    [InlineData("{\"fields\":[],\"traits\":[null]}")]
    [InlineData("{\"envelope\":{},\"name\":\"Orders\",\"record_type_id\":\"orders\",\"fields\":[],\"traits\":[null]}")]
    [InlineData("{\"fields\":null}")]
    [InlineData("{\"fields\":17}")]
    [InlineData("{\"fields\":[null]}")]
    [InlineData("{\"envelope\":{},\"name\":null,\"record_type_id\":\"orders\",\"fields\":[]}")]
    public async Task ADR0208_Decision4_MalformedRecordShapesRefuseInstallAndPublication(string body)
    {
        var entry = Entry();
        var report = RecordSetInstallAdmission.Check("a", [], [entry], [Record("orders", body)]);
        Assert.Contains(report.Refusals, x => x.Code == "record_set.source_body_invalid");
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] }, new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null, new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        var source = new DefinitionKey("a", DefinitionKind.Records, "orders");
        await store.SaveDraftAsync(new(source, "1.0.0", "1.0.0", body), 0, "record");
        await store.PublishAsync(source, "1.0.0", 1, "record-publish");
        var key = RecordSetDefinitionCatalogue.KeyOf("a", "set");
        await store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", entry.BodyJson), 0, "set");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.PublishAsync(key, "1.0.0", 1, "set-publish"));
        Assert.Contains(error.Refusals, x => x.Code == "record_set.source_body_invalid");
    }
    [Theory]
    [InlineData("{\"trait_id\":\"eam.locatable\",\"slots\":[null]}")]
    [InlineData("{\"envelope\":{\"tenant\":\"a\",\"section\":\"eam\"},\"name\":\"Locatable\",\"trait_id\":\"eam.locatable\",\"slots\":[null]}")]
    [InlineData("{\"envelope\":{\"tenant\":\"a\",\"section\":\"eam\"},\"name\":\"Locatable\",\"trait_id\":\"eam.locatable\",\"slots\":[{}]}")]
    [InlineData("{\"trait_id\":\"eam.locatable\",\"slots\":null}")]
    [InlineData("{\"trait_id\":\"eam.locatable\",\"slots\":7}")]
    [InlineData("{\"trait_id\":\"eam.locatable\",\"slots\":[{}]}")]
    public void ADR0207_Decision1_MalformedTraitShapesRefuse(string body)
    {
        var trait = Trait(body); var entry = Entry(trait: true);
        var report = RecordSetInstallAdmission.Check("a", [], [entry], [trait]);
        Assert.NotEmpty(report.Refusals);
        var doc = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", entry.BodyJson);
        Assert.NotEmpty(RecordSetDefinitionCatalogue.Admission(doc, DefinitionAdmissionPhase.Publish, _ => trait));
    }
    [Fact]
    public void ADR0208_Decision4_MalformedTraitMemberRecordRefuses()
    {
        var trait = Trait("{\"envelope\":{\"tenant\":\"a\",\"section\":\"eam\"},\"name\":\"Locatable\",\"trait_id\":\"eam.locatable\",\"slots\":[]}");
        var report = RecordSetInstallAdmission.Check("a", [], [Entry(true, true)], [trait, Record("pump", "{\"name\":\"Pump\",\"record_type_id\":\"pump\",\"fields\":[],\"traits\":[null]}")]);
        Assert.Contains(report.Refusals, x => x.Code == "record_set.source_body_invalid");
    }
    [Fact]
    public void ADR0210_Decision2_NullHostMembersAndBlankTenantRefuse()
    {
        var report = RecordSetInstallAdmission.Check("", [new("set", "1.0.0", "digest")], [new("set", "1.0.0", null!)], [new(null!, 1, DefinitionStatus.Published, "digest"), Record("orders", null)]);
        Assert.Contains(report.Refusals, x => x.Target == "entry:0:set@1.0.0");
        Assert.Contains(report.Refusals, x => x.Target == "closure:0");
        Assert.Contains(report.Refusals, x => x.Target == "closure:1");
        var blankBody = RecordSetDefinitionJson.Serialize(new("", "set", "Set", new(Trait: new("eam.locatable", "1.0.0", "sha256:digest")), [], [], []));
        var blank = RecordSetInstallAdmission.Check("", [], [new("set", "1.0.0", blankBody)], [Trait("{\"trait_id\":\"eam.locatable\",\"slots\":[]}")]);
        Assert.Contains(blank.Refusals, x => x.Code == "record_set.tenant_invalid");
    }
    [Theory]
    [InlineData(DefinitionKind.Records, "orders")]
    [InlineData(DefinitionKind.Traits, "eam.locatable")]
    public void ADR0210_Decision2_NullClosureBodyIsReportedWithItsIndex(DefinitionKind kind, string id)
    {
        var report = RecordSetInstallAdmission.Check("a", [], [Entry(kind == DefinitionKind.Traits)], [Revision(kind, id, null)]);
        Assert.Contains(report.Refusals, refusal => refusal.Code == "record_set.closure_invalid" && refusal.Target == "closure:0");
    }
    [Fact]
    public void ADR0210_Decision2_MalformedEntryAndPinMatrixNeverAdmits()
    {
        var valid = Entry().BodyJson;
        foreach (var name in new[] { "tenant", "id", "name", "source", "projection", "traversals", "order" })
        foreach (var value in new[] { "null", "42" })
        {
            var node = System.Text.Json.Nodes.JsonNode.Parse(valid)!.AsObject();
            node[name] = System.Text.Json.Nodes.JsonNode.Parse(value);
            var body = node.ToJsonString();
            var doc = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
            Assert.NotEmpty(RecordSetDefinitionCatalogue.Admission(doc, DefinitionAdmissionPhase.Publish, _ => null));
            Assert.NotEmpty(RecordSetInstallAdmission.Check("a", [], [new("set", "1.0.0", body)], []).Refusals);
        }
        foreach (var name in new[] { "projection", "traversals", "order" })
        {
            var node = System.Text.Json.Nodes.JsonNode.Parse(valid)!.AsObject();
            node[name] = new System.Text.Json.Nodes.JsonArray((System.Text.Json.Nodes.JsonNode?)null);
            var body = node.ToJsonString();
            var doc = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
            Assert.NotEmpty(RecordSetDefinitionCatalogue.Admission(doc, DefinitionAdmissionPhase.Publish, _ => null));
            Assert.NotEmpty(RecordSetInstallAdmission.Check("a", [], [new("set", "1.0.0", body)], []).Refusals);
        }
        foreach (var pin in new RecordSetPin?[] { null, new(null!, "1.0.0", "sha256:x"), new("set", null!, "sha256:x"), new("set", "1.0.0", null!) })
            Assert.NotEmpty(RecordSetInstallAdmission.Check("a", [pin], [], []).Refusals);
    }

    [Fact]
    public void ADR0210_Decision2_LoneSurrogateIsTypedRefusal()
    {
        var body = Entry().BodyJson.Replace("Set", "S\ud800", StringComparison.Ordinal);
        var doc = new DefinitionDocument(new("a", DefinitionKind.RecordSets, "set"), "1.0.0", "1.0.0", body);
        Assert.Contains(RecordSetDefinitionCatalogue.Admission(doc, DefinitionAdmissionPhase.Publish, _ => null), r => r.Code == "record_set.body_invalid");
        Assert.Contains(RecordSetInstallAdmission.Check("a", [], [new("set", "1.0.0", body)], []).Refusals, r => r.Code == "record_set.body_invalid");
    }
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ADR0210_Decision2_DifferingClosureDuplicatesRefuseInBothOrders(bool reverse)
    {
        var good = Record("orders", """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[{"field_key":"title","display_name":"Title"}]}""");
        var bad = Record("orders", "not json");
        var closure = reverse ? new[] {bad, good} : new[] {good, bad};
        Assert.Contains(RecordSetInstallAdmission.Check("a", [], [Entry()], closure).Refusals, r => r.Code == "record_set.shipped_entry_conflict");
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void ADR0208_Decision5_MismatchedIdentityAndEmptyForwardReferenceRefuse(bool traversal)
    {
        var body = traversal
            ? """{"envelope":{"tenant":"a","section":"s"},"name":"Orders","record_type_id":"orders","fields":[{"field_key":"link","display_name":"Link","reference":{}}]}"""
            : """{"envelope":{"tenant":"a","section":"s"},"name":"Other","record_type_id":"other","fields":[]}""";
        var entry = traversal ? new RecordSetInstallEntry("set", "1.0.0", RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [new("forward", "link")], []))) : Entry();
        var report = RecordSetInstallAdmission.Check("a", [], [entry], [Record("orders", body)]);
        Assert.Contains(report.Refusals, x => x.Code == (traversal ? "record_set.traversal_invalid" : "record_set.source_body_invalid"));
    }

    [Theory]
    [InlineData("\"target_class_id\":\"cls\"", true)]
    [InlineData("\"target_type_id\":\"pump\"", true)]
    [InlineData("", false)]
    [InlineData("\"target_type_id\":\"pump\",\"target_class_id\":\"cls\"", false)]
    [InlineData("\"target_trait_id\":\"eam.locatable\"", false)]
    [InlineData("\"target_trait_id\":\"eam.locatable\",\"target_type_id\":\"pump\"", false)]
    [InlineData("\"target_trait_id\":\"eam.locatable\",\"target_class_id\":\"cls\"", false)]
    public void ADR0208_Decision5_ForwardTraversalRequiresExactlyOneReferenceTarget(string target, bool admitted)
    {
        var body = "{\"envelope\":{\"tenant\":\"a\",\"section\":\"s\"},\"name\":\"Orders\",\"record_type_id\":\"orders\",\"fields\":[{\"field_key\":\"link\",\"display_name\":\"Link\",\"reference\":{" + target + "}}]}";
        var entry = new RecordSetInstallEntry("set", "1.0.0", RecordSetDefinitionJson.Serialize(new("a", "set", "Set", new("orders"), [], [new("forward", "link")], [])));
        var report = RecordSetInstallAdmission.Check("a", [], [entry], [Record("orders", body)]);
        if (admitted) Assert.Empty(report.Refusals);
        else Assert.Contains(report.Refusals, r => r.Code == "record_set.traversal_invalid");
    }

}
