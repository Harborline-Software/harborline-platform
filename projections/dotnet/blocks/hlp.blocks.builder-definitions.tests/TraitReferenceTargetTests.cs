using System.Text;
using System.Text.Json.Nodes;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.FieldRuntime;
using Harborline.Kernel.Core;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-615/trait-reference-target (DES-0015 records-ck-46, records-ck-10, records-eng-16; ADR-0207 decisions 2, 3, 4, 7 and 9).
/// A reference may name a Trait as its one target. Publication and installation keep refusing it with
/// <c>records.reference.trait_target_unavailable</c> until T-615/trait-target-resolution-and-history lifts that, so the
/// grammar and the write check are proven beneath the refusal: the beneath host registers the production Records admission
/// with only that one code filtered out, and publishes through the raw store. Oracles: ADR-0207 decision 7 (a new write
/// resolves against the current catalogue, so a dropped member is refused and an added one admitted); GraphQL October 2021
/// section 3.6-3.7 (an interface-typed field returns an implementing type); PostgreSQL inheritance caveats (no store
/// constraint spans members, so the check is Records' own write check).
/// </summary>
public sealed class TraitReferenceTargetTests
{
    private const string Fence = "records.reference.trait_target_unavailable";
    private const string Link = "/fields/0/reference/target_trait_id";
    private static readonly DefinitionContractVersion Contract = new(1, 0);

    [Theory]
    [Trait("Holds", "records-ck-46")]
    [InlineData("eam.pump", null, "eam.locatable")]
    [InlineData(null, "eam.equipment", "eam.locatable")]
    [InlineData("eam.pump", "eam.equipment", "eam.locatable")]
    [InlineData(null, null, " ")]
    public async Task records_ck_46_a_reference_names_exactly_one_of_a_type_a_class_or_a_trait_target(string? type, string? @class, string trait)
    {
        var host = await HostAsync(fenced: true);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Records.CreateDraftAsync(
            Node(new(type, @class, ReferenceCardinality.Many, ReferenceDeleteBehavior.Block, TargetTraitId: trait)), "node").AsTask());

        Assert.Equal([("records.reference.target_ambiguous", "/fields/0/reference")], Pairs(refused.Refusals));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_trait_target_is_grammar_a_draft_holds_and_round_trips_as_target_trait_id()
    {
        var host = await HostAsync(fenced: true);

        await host.Records.CreateDraftAsync(Node(), "node");

        var body = (await host.Catalogue.ListHistoryAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node")))[^1].Document.BodyJson;
        Assert.Contains("\"target_trait_id\":\"eam.locatable\"", body, StringComparison.Ordinal);
        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(body));
        Assert.Equal(TraitTarget, document.Fields[0].Reference);
        Assert.Equal(body, Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(document)));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_publication_refuses_a_trait_target_through_the_store_the_raw_store_and_the_preview()
    {
        var host = await HostAsync(fenced: true);
        await host.Records.CreateDraftAsync(Node(), "node");
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node");

        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.node", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-publish").AsTask());
        var preview = await host.Records.PreflightAsync(Tenant, await DraftAsync(host));

        Assert.Equal([(Fence, Link)], Pairs(wrapper.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(raw.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(preview.Refusals));
        Assert.Null(await host.Catalogue.GetPublishedHeadAsync(key));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_installation_refuses_a_trait_target()
    {
        var host = await HostAsync(fenced: true);
        await host.Records.CreateDraftAsync(Node(), "node");
        var entry = new RecordTypeDefinitionPackageEntry("eam.node", "1.0.0",
            PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(await DraftAsync(host))));
        var closure = new RecordsInstallClosure([new(DefinitionKind.Records, "eam.node"), new(DefinitionKind.Traits, "eam.locatable")], []);

        var report = await host.Records.AdmitInstallAsync(Tenant, entry, closure);

        Assert.Equal(DefinitionAdmissionPhase.Install, report.Stage);
        Assert.Equal([(Fence, Link)], Pairs(report.Refusals));
    }

    [Theory]
    [Trait("Holds", "records-ck-46")]
    [InlineData(true)]
    [InlineData(false)]
    public async Task records_ck_46_records_ck_10_records_eng_16_a_write_admits_only_a_member_and_agrees_with_the_predicate(bool member)
    {
        using var f = await BeneathAsync();
        await PublishMemberAsync(f.Host, "eam.pump", member);
        var target = await f.CreateAsync("eam.pump", "pump", []);
        Assert.True(target.Committed);
        var before = File.ReadAllBytes(f.PathName);

        var result = await f.LinkAsync("eam.pump", target.Receipt!.RecordId, "link");

        var head = (await f.Host.Records.GetPublishedHeadAsync(Tenant, "eam.pump"))!;
        Assert.Equal(member, RecordReferenceEligibility.Admits(TraitTarget, "eam.pump", head.ClassId, head.Traits));
        Assert.Equal(member, result.Committed);
        if (member)
        {
            // L1426: the stored value is the qualified {type, id}.
            var stored = (await f.Store.FindAsync(Tenant, result.Receipt!.RecordId))!;
            Assert.Equal("""{"link":[{"id":"ID","type":"eam.pump"}]}""".Replace("ID", target.Receipt.RecordId, StringComparison.Ordinal),
                JsonNode.Parse(Encoding.UTF8.GetString(stored.Body.Span))!.ToJsonString());
        }
        else
        {
            Assert.Equal("records.reference.trait_absent", result.Refusal!.Code);
            Assert.Equal(["/link/0"], result.Refusal.Pointers);
            Assert.Equal(before, File.ReadAllBytes(f.PathName));
        }
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_republished_type_head_adding_a_member_admits_a_new_write_to_it()
    {
        using var f = await BeneathAsync();
        await PublishMemberAsync(f.Host, "eam.pump", member: false);
        var pump = (await f.CreateAsync("eam.pump", "pump", [])).Receipt!.RecordId;
        Assert.Equal("records.reference.trait_absent", (await f.LinkAsync("eam.pump", pump, "before")).Refusal!.Code);

        await RepublishAsync(f.Host, "eam.pump", member: true);

        Assert.True((await f.LinkAsync("eam.pump", pump, "after")).Committed);
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_republished_type_head_dropping_a_member_refuses_every_new_write_to_it_and_keeps_the_old_link()
    {
        using var f = await BeneathAsync();
        await PublishMemberAsync(f.Host, "eam.pump", member: true);
        var pump = (await f.CreateAsync("eam.pump", "pump", [])).Receipt!.RecordId;
        var old = await f.LinkAsync("eam.pump", pump, "before");
        Assert.True(old.Committed);

        await RepublishAsync(f.Host, "eam.pump", member: false);
        var again = await f.LinkAsync("eam.pump", pump, "after");
        var another = (await f.CreateAsync("eam.pump", "pump-2", [])).Receipt!.RecordId;
        var fresh = await f.LinkAsync("eam.pump", another, "after-new");

        Assert.Equal(("records.reference.trait_absent", "/link/0"), (again.Refusal!.Code, Assert.Single(again.Refusal.Pointers)));
        Assert.Equal("records.reference.trait_absent", fresh.Refusal!.Code);
        // Decision 7, first bullet: the stored link is not erased or retargeted by the drop.
        Assert.Contains(pump, Encoding.UTF8.GetString((await f.Store.FindAsync(Tenant, old.Receipt!.RecordId))!.Body.Span), StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_trait_target_resolves_the_trait_at_publication_and_derives_its_dependency_edge()
    {
        using var f = await BeneathAsync(publishTrait: false);
        await f.Host.Records.CreateDraftAsync(Node(), "node-draft");
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node");

        var unresolved = await Assert.ThrowsAsync<DefinitionRefusalException>(() => f.Host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw").AsTask());
        await PublishTraitAsync(f.Host);
        var published = await f.Host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-2");

        Assert.Equal([("records.reference.target_unresolved", Link)], Pairs(unresolved.Refusals));
        Assert.Equal("1.0.0", published.Document.Version);
        var edges = (await f.Host.Catalogue.ReadDependenciesAsync(Tenant, CatalogueDefinitionType.RecordType, "eam.node")).DependsOn;
        Assert.Contains(new DefinitionDependency(new(CatalogueDefinitionType.RecordType, "eam.node", "1.0.0"),
            new(CatalogueDefinitionType.Trait, "eam.locatable", null), DefinitionDependencyKind.Derived, "reference_target_trait_id"), edges);
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_trait_target_with_no_published_trait_is_unresolved_in_diagnostics_preview_and_publication()
    {
        var host = await HostAsync(fenced: true, publishTrait: false);
        await host.Records.CreateDraftAsync(Node(), "node");
        var draft = await DraftAsync(host);

        var diagnosed = await host.Records.DiagnoseAsync(Tenant, draft);
        var preview = await host.Records.PreflightAsync(Tenant, draft);
        var published = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.node", "1.0.0", 1, "publish").AsTask());

        Assert.Contains(("records.reference.target_unresolved", Link), Pairs(diagnosed.Refusals));
        Assert.Contains(("records.reference.target_unresolved", Link), Pairs(preview.Refusals));
        Assert.Contains(("records.reference.target_unresolved", Link), Pairs(published.Refusals));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.node"));
    }

    [Theory]
    [Trait("Holds", "records-ck-46")]
    [InlineData("eam.node", null)]
    [InlineData(null, "eam.equipment")]
    public async Task records_ck_46_a_blank_trait_target_beside_a_type_or_class_target_is_still_fenced(string? type, string? @class)
    {
        var host = await HostAsync(fenced: true);
        await host.Records.CreateDraftAsync(Node(new(type, @class, ReferenceCardinality.Many, ReferenceDeleteBehavior.Block,
            TargetTraitId: " ")), "node");
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node");
        var preview = await host.Records.PreflightAsync(Tenant, await DraftAsync(host));

        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.node", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-publish").AsTask());

        Assert.Equal([(Fence, Link)], Pairs(preview.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(wrapper.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(raw.Refusals));
        Assert.Null(await host.Catalogue.GetPublishedHeadAsync(key));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_install_refuses_an_unshipped_unpinned_trait_target()
    {
        var host = await HostAsync(fenced: true);
        var report = await host.Records.AdmitInstallAsync(Tenant, Entry(Document()),
            new([new(DefinitionKind.Records, "eam.node")], []));

        Assert.Equal([("records.reference.target_unresolved", Link), (Fence, Link)], Pairs(report.Refusals));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_ambiguous_type_and_trait_target_reports_install_and_preflight_refusals()
    {
        var host = await HostAsync(fenced: true);
        var document = Document() with { Fields = [new("link", "Link", Reference: TraitTarget with { TargetTypeId = "eam.node" })] };
        var body = Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(document));
        var admission = RecordTypeDefinitionStore.Admission(Window, new RecordsIntentValidator());
        var plain = admission(new(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node"), "1.0.0", "1.0.0", body), DefinitionAdmissionPhase.Install);
        var preview = await host.Records.PreflightAsync(Tenant, document);

        Assert.Equal([("records.reference.target_ambiguous", "/fields/0/reference"), (Fence, Link)], Pairs(plain));
        Assert.Equal([("records.reference.target_ambiguous", "/fields/0/reference")], Pairs(preview.Refusals));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_the_authoring_diagnostics_report_the_fence()
    {
        var host = await HostAsync(fenced: true);
        await host.Records.CreateDraftAsync(Node(), "node");

        var report = await host.Records.DiagnoseAsync(Tenant, await DraftAsync(host));

        Assert.Equal(DefinitionAdmissionPhase.Author, report.Stage);
        Assert.Equal([(Fence, Link)], Pairs(report.Refusals));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public void records_ck_46_the_plain_admission_fences_a_trait_target_past_authoring()
    {
        var body = Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(Document()));
        var admission = RecordTypeDefinitionStore.Admission(Window, new RecordsIntentValidator());
        DefinitionDocument At(string tenant) => new(RecordTypeDefinitionStore.KeyOf(tenant, "eam.node"), "1.0.0", "1.0.0", body);

        Assert.Empty(admission(At(Tenant), DefinitionAdmissionPhase.Author));
        Assert.Equal([(Fence, Link)], Pairs(admission(At(Tenant), DefinitionAdmissionPhase.Publish)));
        Assert.Equal([(Fence, Link)], Pairs(admission(At(""), DefinitionAdmissionPhase.Install)));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_trait_target_in_a_structured_list_part_is_fenced_at_publication_and_installation()
    {
        var host = await HostAsync(fenced: true);
        var role = new FieldDefinition("role", "Role", new(new("text", "1.0.0", new Dictionary<string, string>()), new(true, 1, 1, [], null)));
        var link = new FieldDefinition("link", "Link",
            Reference: new(null, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, TargetTraitId: "eam.locatable"));
        var rows = new FieldDefinition("rows", "Rows") { StructuredList = new(new(false, 0, 2, [], null), [role, link]) };
        await host.Records.CreateDraftAsync(Node() with { Fields = [rows] }, "node");
        const string part = "/fields/0/structured_list/parts/1/reference/target_trait_id";

        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Catalogue.PublishAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node"), "1.0.0", 1, "raw-publish").AsTask());
        var install = await host.Records.AdmitInstallAsync(Tenant, Entry(await DraftAsync(host)),
            new([new(DefinitionKind.Records, "eam.node"), new(DefinitionKind.Traits, "eam.locatable")], []));

        Assert.Equal([(Fence, part)], Pairs(raw.Refusals));
        Assert.Equal([(Fence, part)], Pairs(install.Refusals));
    }

    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_an_install_entry_admission_refuses_still_reports_the_fence()
    {
        var host = await HostAsync(fenced: true);

        var report = await host.Records.AdmitInstallAsync(Tenant, Entry(Document() with { ClassId = null }),
            new([new(DefinitionKind.Records, "eam.node"), new(DefinitionKind.Traits, "eam.locatable")], []));

        Assert.Equal(DefinitionAdmissionPhase.Install, report.Stage);
        Assert.Equal([("records.class.required", "/class_id"), (Fence, Link)], Pairs(report.Refusals));
    }

    // A body admission refuses is still read for the fence; a null field, part or part list is the document's own refusal.
    [Theory]
    [Trait("Holds", "records-ck-46")]
    [InlineData("""[null]""")]
    [InlineData("""[{"field_key":"rows","display_name":"Rows","structured_list":{"constraints":{"required":false,"min_rows":0,"max_rows":2,"unique_by":[]}}}]""")]
    [InlineData("""[{"field_key":"rows","display_name":"Rows","structured_list":{"constraints":{"required":false,"min_rows":0,"max_rows":2,"unique_by":[]},"parts":[null]}}]""")]
    public async Task records_ck_46_an_install_entry_with_a_null_field_or_part_returns_the_refusal_report(string fields)
    {
        var host = await HostAsync(fenced: true);
        var body = JsonNode.Parse(RecordTypeDefinitionJson.SerializeCanonical(Document()))!.AsObject();
        body["fields"] = JsonNode.Parse(fields);

        var report = await host.Records.AdmitInstallAsync(Tenant, new("eam.node", "1.0.0",
            PlatformPackageContent.PresentJson(Encoding.UTF8.GetBytes(body.ToJsonString()))),
            new([new(DefinitionKind.Records, "eam.node")], []));

        Assert.Equal(DefinitionAdmissionPhase.Install, report.Stage);
        Assert.Contains(report.Refusals, refusal => refusal.Code == "records.document_invalid");
        Assert.DoesNotContain(report.Refusals, refusal => refusal.Code == Fence);
    }

    // ADR-0207 decision 5: a Trait target of another package carries the ck-41 pin, and the fence still refuses it beneath.
    [Fact]
    [Trait("Holds", "records-ck-46")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_46_adr_0207_d5_a_cross_package_trait_target_is_pinned_and_still_fenced()
    {
        var host = await HostAsync(fenced: true);
        await host.Traits.CreateDraftAsync(new(Tenant, "geo", "Locatable", "1.0.0", Contract, [], "geo-core", Exposes: new(1)), "geo");
        await host.Traits.PublishAsync(Tenant, "geo.locatable", "1.0.0", 1, "geo-publish");
        var reference = TraitTarget with { TargetTraitId = "geo.locatable" };
        await host.Records.CreateDraftAsync(Node(reference) with { Requires = [new("geo-core@1")] }, "node");
        var draft = await DraftAsync(host);
        var head = (await host.Catalogue.GetPublishedHeadAsync(TraitDefinitionStore.KeyOf(Tenant, "geo.locatable")))!;
        var expected = new RecordReferencePin("geo-core", "geo.locatable", "1.0.0", CatalogueFieldSource.DigestOf(head), 1);

        var unpinned = await host.Records.PreflightAsync(Tenant, draft);
        var pinned = await host.Records.PinReferencesAsync(Tenant, draft);
        var sealedPreview = await host.Records.PreflightAsync(Tenant, pinned);
        var exposure = new PinnedExposure("geo-core", DefinitionKind.Traits, "geo.locatable", "1.0.0", expected.Digest, 1);
        var installed = await host.Records.AdmitInstallAsync(Tenant, Entry(pinned), new([new(DefinitionKind.Records, "eam.node")], [exposure]));
        var undeclared = await host.Records.AdmitInstallAsync(Tenant, Entry(pinned), new([new(DefinitionKind.Records, "eam.node")], []));
        await host.Traits.SaveDraftAsync("geo.locatable", new(new(Tenant, "geo", Contract, "geo-core", Exposes: new(1)), "Locatable",
            "geo.locatable", []), "2.0.0", 2, "geo-2");
        await host.Traits.PublishAsync(Tenant, "geo.locatable", "2.0.0", 3, "geo-publish-2");
        var stale = await host.Records.PreflightAsync(Tenant, pinned);

        Assert.Equal(expected, pinned.Fields[0].Reference!.Pin);
        Assert.Equal([(Fence, Link), ("records.reference.pin_required", "/fields/0/reference/pin")], Pairs(unpinned.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(sealedPreview.Refusals));
        Assert.Equal([(Fence, Link)], Pairs(installed.Refusals));
        Assert.Equal([("records.reference.closure_missing", "/fields/0/reference/pin"), (Fence, Link)], Pairs(undeclared.Refusals));
        Assert.Equal([(Fence, Link), ("records.reference.pin_stale", "/fields/0/reference")], Pairs(stale.Refusals));
    }

    // records-eng-16: a Trait target carrying a blank class id is still a Trait target, so a non-member is trait_absent.
    [Fact]
    [Trait("Holds", "records-ck-46")]
    public async Task records_ck_46_a_blank_class_id_beside_a_trait_target_reports_a_non_member_as_trait_absent()
    {
        using var f = await BeneathAsync(reference: TraitTarget with { TargetClassId = "" });
        await PublishMemberAsync(f.Host, "eam.pump", member: false);
        var pump = (await f.CreateAsync("eam.pump", "pump", [])).Receipt!.RecordId;

        var result = await f.LinkAsync("eam.pump", pump, "link");

        Assert.Equal("records.reference.trait_absent", result.Refusal!.Code);
    }

    private static readonly RecordReferenceDefinition TraitTarget =
        new(null, null, ReferenceCardinality.Many, ReferenceDeleteBehavior.Block, TargetTraitId: "eam.locatable");

    private static NewRecordType Node(RecordReferenceDefinition? reference = null) => new(Tenant, "eam", "Node", "1.0.0",
        [new("link", "Link", Reference: reference ?? TraitTarget)], Contract, ClassId: "eam.equipment", RecordClass: RecordClass.Master,
        PackageId: "eam-core", CreationGate: RecordCreationGate.Role, CreationRoleId: "asset-author");

    private static RecordTypeDocument Document() => new(new(Tenant, "eam", Contract, "eam-core"), "Node", "eam.node",
        [new("link", "Link", Reference: TraitTarget)], ClassId: "eam.equipment", RecordClass: RecordClass.Master);

    private static RecordTypeDefinitionPackageEntry Entry(RecordTypeDocument document)
        => new("eam.node", "1.0.0", PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(document)));

    private static async Task<RecordTypeDocument> DraftAsync(TargetHost host)
        => RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(
            (await host.Catalogue.ListHistoryAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node")))[^1].Document.BodyJson));

    private static IReadOnlyList<TraitReference>? Locatable(bool member) => member ? [new("eam.locatable", "1.0.0", [])] : null;

    private static async Task PublishMemberAsync(TargetHost host, string name, bool member)
    {
        await host.Records.CreateDraftAsync(new(Tenant, "eam", name["eam.".Length..], "1.0.0", [], Contract, Traits: Locatable(member),
            ClassId: "eam.equipment", RecordClass: RecordClass.Master, PackageId: "eam-core", CreationGate: RecordCreationGate.Role,
            CreationRoleId: "asset-author"), name);
        await host.Records.PublishAsync(Tenant, name, "1.0.0", 1, name + "-publish");
    }

    // Republish the type head with membership added or dropped.
    private static async Task RepublishAsync(TargetHost host, string name, bool member)
    {
        var head = (await host.Records.GetPublishedHeadAsync(Tenant, name))!;
        await host.Records.SaveDraftAsync(name, head with { Traits = Locatable(member) }, "2.0.0", 2, name + "-2.0.0");
        await host.Records.PublishAsync(Tenant, name, "2.0.0", 3, name + "-publish-2.0.0");
    }

    private static async Task PublishTraitAsync(TargetHost host)
    {
        await host.Traits.CreateDraftAsync(new(Tenant, "eam", "Locatable", "1.0.0", Contract, [], "eam-core"), "trait");
        await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "trait-publish");
    }

    private sealed record TargetHost(InMemoryVersionedDefinitionStore Catalogue, RecordTypeDefinitionStore Records,
        TraitDefinitionStore Traits, InMemorySchemaRegistry Registry);

    // The production composition (TraitDefinitionStoreTests), or beneath the fence: the same Records admission with only the
    // Trait-target refusal removed. Nothing in production code distinguishes the two.
    private static async Task<TargetHost> HostAsync(bool fenced, bool publishTrait = true)
    {
        var kinds = RecordWriteFieldRuntimeTests.FixtureKinds();
        var compiler = new RecordTypeSchemaCompiler(new RecordsIntentValidator(), kinds, new SharedValueDomainAdmission(),
            RecordWriteFieldRuntimeTests.FixtureDomains(TimeProvider.System));
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
        var records = RecordTypeDefinitionStore.CatalogueAdmission(Window);
        var catalogue = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission>
            {
                [DefinitionKind.Classes] = ClassDefinitionStore.Admission(Window),
                [DefinitionKind.Traits] = TraitDefinitionStore.Admission(Window),
            },
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation>
            {
                [DefinitionKind.Records] = RecordTypeDefinitionStore.Dependencies,
                [DefinitionKind.Classes] = ClassDefinitionStore.Dependencies,
                [DefinitionKind.Traits] = TraitDefinitionStore.Dependencies,
            },
            null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission>
            {
                [DefinitionKind.Records] = fenced ? records
                    : (document, phase, resolve) => records(document, phase, resolve).Where(refusal => refusal.Code != Fence).ToArray(),
            });
        var classes = new ClassDefinitionStore(catalogue);
        await classes.CreateDraftAsync(new(Tenant, "eam", "Equipment", "1.0.0", Contract, "eam-core"), "equipment");
        await classes.PublishAsync(Tenant, "eam.equipment", "1.0.0", 1, "equipment-publish");
        var host = new TargetHost(catalogue, new RecordTypeDefinitionStore(catalogue, compiler, new RecordFieldDefaults(kinds), registry,
            Window, roles: CreationRoles), new TraitDefinitionStore(catalogue), registry);
        if (publishTrait) await PublishTraitAsync(host);
        return host;
    }

    private static async Task<Beneath> BeneathAsync(bool publishTrait = true, RecordReferenceDefinition? reference = null)
    {
        var host = await HostAsync(fenced: false, publishTrait);
        if (publishTrait)
        {
            await host.Records.CreateDraftAsync(Node(reference), "node");
            await host.Catalogue.PublishAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.node"), "1.0.0", 1, "node-publish");
        }
        return new(host);
    }

    private sealed class Beneath : IDisposable
    {
        public Beneath(TargetHost host)
        {
            Host = host;
            var clock = TimeProvider.System;
            Store = new FileJournalRecordWriteStore(PathName, clock);
            Writer = new(new AccessProvider(new Gate()), host.Records, host.Registry, Store, Store, clock,
                RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(clock), Store, Store, Store);
        }
        public string PathName { get; } = Path.Combine(Path.GetTempPath(), "harborline", "t615-trait-target", "test-runs",
            Guid.NewGuid().ToString("N"), "records.json");
        public TargetHost Host { get; }
        public FileJournalRecordWriteStore Store { get; }
        public RecordWriteOperation Writer { get; }
        public Task<RecordWriteOutcome> CreateAsync(string type, string operation, JsonObject body)
            => Writer.CreateAsync(new(Tenant, "writer"), new(type, operation, body)).AsTask();
        public Task<RecordWriteOutcome> LinkAsync(string type, string id, string operation)
            => CreateAsync("eam.node", operation, new() { ["link"] = new JsonArray(new JsonObject { ["type"] = type, ["id"] = id }) });
        public void Dispose()
        {
            var directory = Path.GetDirectoryName(PathName)!;
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
    }

    private sealed class Gate : IAuthorizationDecider
    {
        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
            => ValueTask.FromResult(new AuthorizationDecisionEvidence(request, true, "None", "fixture-grant", [], []));
    }

    private static (string Code, string Pointer)[] Pairs(IEnumerable<DefinitionRefusal> refusals)
        => refusals.Select(refusal => (refusal.Code, refusal.Pointer)).ToArray();

    private static async Task<List<Schema>> Registered(InMemorySchemaRegistry registry)
    {
        var schemas = new List<Schema>();
        await foreach (var schema in registry.ListAsync()) schemas.Add(schema);
        return schemas;
    }
}
