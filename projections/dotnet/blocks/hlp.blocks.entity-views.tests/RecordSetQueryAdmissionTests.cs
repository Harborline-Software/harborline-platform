using Harborline.Blocks.BuilderDefinitions;
using Harborline.Foundation.Definitions;
using Xunit;
using Harborline.Kernel.SchemaValidation.Records;
using System.Text;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetQueryAdmissionTests
{
    private static InMemoryVersionedDefinitionStore Store()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Dependencies }, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.RecordSets] = RecordSetDefinitionCatalogue.Admission });
        ViewStores.PublishRecordType(store, "tenant-a", "orders", [("title", (string?)null)]);
        return store;
    }
    [Fact]
    public async Task ADR0208_Decision4_ProjectionOfDeclaredTypeFieldPublishes()
    {
        var catalogue = new RecordSetDefinitionCatalogue(Store());
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [new("title")], [], []), "1.0.0", 0, "draft");
        Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish")).Status);
    }
    [Fact]
    public async Task ADR0208_Decision4_UnknownProjectionRefusesAtFieldPointer()
    {
        var catalogue = new RecordSetDefinitionCatalogue(Store());
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [new("missing")], [], []), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == ViewDefinitionCodes.FieldUnknown && r.Pointer == "/projection/0/field");
    }
    [Theory]
    [InlineData(ViewSortDirection.Ascending)]
    [InlineData(ViewSortDirection.Descending)]
    public async Task ADR0208_Decisions1And9_DeclaredOrderFieldPublishes(ViewSortDirection direction)
    {
        var catalogue = new RecordSetDefinitionCatalogue(Store());
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [], [new("title", direction)]), "1.0.0", 0, "draft");
        Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish")).Status);
    }
    [Fact]
    public async Task ADR0208_Decisions1And9_UnknownOrderFieldRefuses()
    {
        var catalogue = new RecordSetDefinitionCatalogue(Store());
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [], [new("missing", ViewSortDirection.Ascending)]), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == ViewDefinitionCodes.FieldUnknown && r.Pointer == "/order/0/field");
    }
    private static void PublishReference(InMemoryVersionedDefinitionStore store, string type, string target)
    {
        var body = new RecordTypeDocument(new("tenant-a", "operations", new(1, 0)), type, type,
            [new("link", "Link", Reference: new(target, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block))]);
        var key = new DefinitionKey("tenant-a", DefinitionKind.Records, type);
        store.SaveDraftAsync(new(key, "1.0.0", "1.0.0", Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(body))), 0, "seed-" + type).AsTask().GetAwaiter().GetResult();
        store.PublishAsync(key, "1.0.0", 1, "publish-" + type).AsTask().GetAwaiter().GetResult();
    }
    [Theory]
    [InlineData("forward")]
    [InlineData("backward")]
    public async Task ADR0208_Decision5_DeclaredReferenceTraversalPublishes(string direction)
    {
        var store = Store();
        PublishReference(store, "referrer", "orders");
        var source = direction == "forward" ? "referrer" : "orders";
        var traversal = new RecordSetTraversal(direction, "link", direction == "backward" ? "referrer" : null);
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new(source), [], [traversal], []), "1.0.0", 0, "draft");
        Assert.Equal(DefinitionStatus.Published, (await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish")).Status);
    }
    [Theory]
    [InlineData("forward")]
    [InlineData("backward")]
    public async Task ADR0208_Decision5_NonReferenceTraversalRefuses(string direction)
    {
        var store = Store(); PublishReference(store, "referrer", "orders");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [new(direction, "missing", direction == "backward" ? "referrer" : null)], []), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.traversal_invalid" && r.Pointer == "/traversals/0/field");
    }
    [Fact]
    public async Task ADR0210_Decision2_ADR0208_Decisions4And5And9_InstallAdmitsCheckedTypeQuery()
    {
        var store = Store(); PublishReference(store, "referrer", "orders"); PublishReference(store, "backref", "referrer");
        var source = await store.ResolvePublishedAsync(new(new("tenant-a", DefinitionKind.Records, "referrer"), "1.0.0"));
        var body = RecordSetDefinitionJson.Serialize(new("tenant-a", "set", "Set", new("referrer"), [new("link")], [new("forward", "link"), new("backward", "link", "backref")], [new("link", ViewSortDirection.Ascending)]));
        var catalogue = new RecordSetDefinitionCatalogue(store);
        var setKey = RecordSetDefinitionCatalogue.KeyOf("tenant-a", "set");
        await store.SaveDraftAsync(new(setKey, "1.0.0", "1.0.0", body), 0, "set-draft");
        var published = await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "set-publish");
        var entry = Assert.Single(RecordSetDefinitionExporter.Export([published]));
        Assert.Equal(body, entry.Entry.BodyJson);
        var digest = "sha256:" + Convert.ToHexStringLower(System.Security.Cryptography.SHA256.HashData(Encoding.UTF8.GetBytes(body)));
        Assert.Equal(digest, CatalogueFieldSource.DigestOf(published));
        var backref = await store.ResolvePublishedAsync(new(new("tenant-a", DefinitionKind.Records, "backref"), "1.0.0"));
        var result = RecordSetInstallAdmission.Check("tenant-a", [entry.Pin], [entry.Entry], [source!, backref!]);
        Assert.Equal(DefinitionAdmissionPhase.Install, result.Stage);
        Assert.Empty(result.Refusals);
    }
    [Fact]
    public async Task ADR0208_Decision5_BackwardReferenceTargetingAnotherTypeRefuses()
    {
        var store = Store(); PublishReference(store, "referrer", "other");
        var catalogue = new RecordSetDefinitionCatalogue(store);
        await catalogue.SaveDraftAsync(new("tenant-a", "set", "Set", new("orders"), [], [new("backward", "link", "referrer")], []), "1.0.0", 0, "draft");
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await catalogue.PublishAsync("tenant-a", "set", "1.0.0", 1, "publish"));
        Assert.Contains(error.Refusals, r => r.Code == "record_set.traversal_invalid" && r.Pointer == "/traversals/0/field");
    }

}
