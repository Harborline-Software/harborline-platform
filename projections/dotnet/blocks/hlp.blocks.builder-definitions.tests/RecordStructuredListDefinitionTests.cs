using System.Security.Cryptography;
using System.Text;
using Harborline.Contracts.Fields;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.FieldRuntime;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-1252 (DES-0030 section 2.1; ticket Log 2026-12-01). A Structured List row part that is a typed reference is an
/// edge of its Record Type exactly as a top-level reference field is (records-ck-10, records-ck-11, records-ck-41,
/// records-auth-38): publication resolves it, authoring pins it across packages, installation re-resolves it from the
/// pack closure, and the published type stores it as a Definition Dependency. Each refusal is reported at the part's
/// own declaration, <c>/fields/{i}/structured_list/parts/{n}/reference</c>. Every expected code and pointer is a literal.
/// </summary>
public sealed class RecordStructuredListDefinitionTests
{
    private const string RecordType = "platform.definition-type.record-type";
    private const string Class = "platform.definition-type.class";
    private const string PinDigest = "sha256:1111111111111111111111111111111111111111111111111111111111111111";
    private const string Part1 = "/fields/0/structured_list/parts/1/reference";
    private static readonly DefinitionContractVersion Contract = new(1, 0);
    private static readonly DefinitionContractWindow DependencyWindow = new(1, 0, 1);
    private static readonly RecordReferencePin MeterPin = new("eam-core", "eam.meter", "1.0.0", PinDigest, 1);
    private static readonly PinnedExposure MeterExposure = new("eam-core", DefinitionKind.Records, "eam.meter", "1.0.0", PinDigest, 1);

    [Theory]
    [Trait("Holds", "records-ck-10")]
    [InlineData(false, Part1 + "/target_type_id")]
    [InlineData(true, Part1 + "/target_class_id")]
    public async Task a_row_part_reference_to_an_unpublished_target_does_not_publish(bool classTarget, string pointer)
    {
        var host = Host();
        await Create(host, "Ticket", "eam-core",
            [List("relatedParty", Role, classTarget ? Part("party", null, "eam.parties") : Part("party", "eam.party"))]);

        Assert.Equal([("records.reference.target_unresolved", pointer)], await PublishRefusals(host, "eam.ticket", 1));
    }

    [Fact]
    [Trait("Holds", "records-ck-10")]
    public async Task every_unresolved_reference_is_reported_at_its_own_declaration()
    {
        var host = Host();
        await Create(host, "Ticket", "eam-core",
        [
            Part("owner", "eam.ghost"),
            List("relatedParty", Part("first", "eam.gone"), Role, Part("second", null, "eam.nowhere")),
        ]);

        Assert.Equal([
            ("records.reference.target_unresolved", "/fields/0/reference/target_type_id"),
            ("records.reference.target_unresolved", "/fields/1/structured_list/parts/0/reference/target_type_id"),
            ("records.reference.target_unresolved", "/fields/1/structured_list/parts/2/reference/target_class_id"),
        ], await PublishRefusals(host, "eam.ticket", 1));
    }

    [Fact]
    [Trait("Holds", "records-ck-11")]
    public async Task a_row_part_reference_requires_its_trait_of_the_target_type()
    {
        var host = Host();
        await Publish(host, "Site", "eam-core", traits: [new("locatable", "1.0.0", [])]);
        await Publish(host, "Party", "eam-core");
        await Create(host, "Visit", "eam-core", [List("stops", Role, Part("site", "eam.site", trait: "locatable"))]);
        await Create(host, "Ticket", "eam-core", [List("relatedParty", Role, Part("party", "eam.party", trait: "locatable"))]);

        await host.Records.PublishAsync(Tenant, "eam.visit", "1.0.0", 1, "publish-visit");

        Assert.Equal([("records.reference.trait_absent", Part1 + "/required_trait_id")], await PublishRefusals(host, "eam.ticket", 1));
    }

    [Fact]
    [Trait("Holds", "records-ck-41")]
    public async Task authoring_pins_a_cross_package_row_part_and_publication_seals_the_pin()
    {
        var host = Host();
        await Publish(host, "Meter", "eam-core", exposes: new(1));
        var meter = (await host.Catalogue.GetPublishedHeadAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.meter")))!;
        var draft = await Consumer(host, "eam-core@1");

        var pinned = await host.Records.PinReferencesAsync(Tenant, draft);

        var expected = new RecordReferencePin("eam-core", "eam.meter", "1.0.0",
            "sha256:" + Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(meter.Document.BodyJson))), 1);
        Assert.Equal(expected, pinned.Fields[0].StructuredList!.Parts[1].Reference!.Pin);
        // Pinning writes the pin and nothing else: with the pin taken off again the body is the draft's.
        Assert.Equal(Canonical(draft), Canonical(WithPartPin(pinned, null)));
        await host.Records.SaveDraftAsync("fleet-ops.work-order", pinned, "1.0.0", 1, "pin");
        var published = await host.Records.PublishAsync(Tenant, "fleet-ops.work-order", "1.0.0", 2, "publish");
        Assert.Equal(expected, RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(published.Revision.Document.BodyJson))
            .Fields[0].StructuredList!.Parts[1].Reference!.Pin);
    }

    [Fact]
    [Trait("Holds", "records-auth-38")]
    public async Task a_cross_package_row_part_without_its_declarations_or_pin_does_not_publish()
    {
        var host = Host();
        await Publish(host, "Meter", "eam-core", exposes: new(1));
        var undeclared = await host.Records.PinReferencesAsync(Tenant, await Consumer(host, requires: null));
        await host.Records.SaveDraftAsync("fleet-ops.work-order", undeclared, "1.0.0", 1, "pin");

        Assert.Equal([("records.reference.dependency_undeclared", Part1)], await PublishRefusals(host, "fleet-ops.work-order", 2));

        await Consumer(host, "eam-core@1", "Inspection");
        Assert.Equal([("records.reference.pin_required", Part1 + "/pin")], await PublishRefusals(host, "fleet-ops.inspection", 1));
    }

    [Fact]
    [Trait("Holds", "records-ck-41")]
    public async Task a_row_part_reference_inside_one_package_carries_no_pin()
    {
        var host = Host();
        await Publish(host, "Meter", "fleet-ops");
        var forged = WithPartPin(await Consumer(host, requires: null), MeterPin with { PackageId = "fleet-ops" });
        await host.Records.SaveDraftAsync("fleet-ops.work-order", forged, "1.0.0", 1, "forge");

        Assert.Null((await host.Records.PinReferencesAsync(Tenant, forged)).Fields[0].StructuredList!.Parts[1].Reference!.Pin);
        Assert.Equal([("records.reference.pin_unexpected", Part1 + "/pin")], await PublishRefusals(host, "fleet-ops.work-order", 2));
    }

    public static TheoryData<string, FieldDefinition, string, string> EdgeGuard() => new()
    {
        { "no target", Part("party", null, " "), "records.reference.target_ambiguous", Part1 },
        { "both targets", Part("party", "eam.party", "eam.ghosts"), "records.reference.target_ambiguous", Part1 },
        { "blank trait", Part("party", "eam.party", trait: " "), "records.reference.trait_invalid", Part1 + "/required_trait_id" },
        { "unpublished target", Part("party", "eam.ghost"), "records.reference.target_unresolved", Part1 + "/target_type_id" },
        { "trait the target lacks", Part("party", "eam.party", trait: "contactable"), "records.reference.trait_absent", Part1 + "/required_trait_id" },
    };

    // T-618: the preview resolves only the edges a refused body soundly reaches, so a part reference admission refuses
    // draws its admission refusal and no edge refusal against a target the body never named.
    [Theory]
    [MemberData(nameof(EdgeGuard))]
    public async Task the_preview_resolves_only_the_row_part_edges_admission_accepts(string _, FieldDefinition part, string code,
        string pointer)
    {
        var host = Host();
        await Publish(host, "Party", "eam-core");
        var document = new RecordTypeDocument(new(Tenant, "eam", Contract, "eam-core"), "Ticket", "eam.ticket",
            [List("relatedParty", Role, part)], ClassId: "eam.equipment", RecordClass: RecordClass.Transactional);

        var preflight = await host.Records.PreflightAsync(Tenant, document);

        Assert.Equal([(code, pointer)], preflight.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "records-ck-41")]
    public async Task installation_re_resolves_each_row_part_edge_from_the_pack_and_its_closure()
    {
        var entry = Entry(WorkOrder(Part("meter", "eam.meter", pin: MeterPin), Part("route", "fleet-ops.route")));
        var pack = new InstallDefinitionTarget[] { new(DefinitionKind.Records, "fleet-ops.work-order"), new(DefinitionKind.Records, "fleet-ops.route") };

        var installed = await Host().Records.AdmitInstallAsync("tenant-b", entry, new(pack, [MeterExposure]));
        var broken = await Host().Records.AdmitInstallAsync("tenant-b", entry,
            new([pack[0]], [MeterExposure with { Digest = "sha256:" + new string('3', 64) }]));

        Assert.Equal(DefinitionAdmissionPhase.Install, installed.Stage);
        Assert.Empty(installed.Refusals);
        Assert.Equal([
            ("records.reference.closure_changed", "/fields/0/structured_list/parts/0/reference/pin"),
            ("records.reference.target_unresolved", "/fields/0/structured_list/parts/1/reference/target_type_id"),
        ], broken.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "L769")]
    public async Task a_published_row_part_reference_is_a_dependency_edge_of_its_type()
    {
        var host = DependencyHost();
        await host.Records.CreateDraftAsync(Type("Party", []), "create-party");
        await host.Records.PublishAsync(Tenant, "eam.party", "1.0.0", 1, "publish-party");
        await host.Records.CreateDraftAsync(Type("Ticket", [List("relatedParty", Part("party", "eam.party"))]), "create-ticket");
        await host.Records.PublishAsync(Tenant, "eam.ticket", "1.0.0", 1, "publish-ticket");

        var ticket = new CatalogueDefinitionReference(RecordType, "eam.ticket", "1.0.0");
        var edge = new DefinitionDependency(ticket, new(RecordType, "eam.party"), DefinitionDependencyKind.Derived, "reference_target_type_id");
        Assert.Equal([new DefinitionDependency(ticket, new(Class, "eam.equipment"), DefinitionDependencyKind.Derived, "class_id"), edge],
            (await host.Catalogue.ReadDependenciesAsync(Tenant, RecordType, "eam.ticket")).DependsOn);
        Assert.Equal([edge], (await host.Catalogue.ReadDependenciesAsync(Tenant, RecordType, "eam.party")).Dependents);
    }

    [Fact]
    [Trait("Holds", "L769")]
    public async Task the_store_refuses_a_row_part_end_that_names_no_catalogue_definition()
    {
        var host = DependencyHost();
        await host.Records.CreateDraftAsync(Type("Ticket",
            [List("relatedParty", Part("party", "eam.party"), Part("site", "eam.site", trait: "locatable"))]), "create-ticket");
        await host.Records.CreateDraftAsync(Type("Site", []), "create-site");
        await host.Records.PublishAsync(Tenant, "eam.site", "1.0.0", 1, "publish-site");

        // A caller that publishes without the Records boundary's own edge checks still meets the store's derivation.
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() =>
            host.Catalogue.PublishAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.ticket"), "1.0.0", 1, "raw").AsTask());

        Assert.Equal([
            ("records.reference.target_unresolved", "/fields/0/structured_list/parts/0/reference/target_type_id"),
            ("records.reference.trait_absent", "/fields/0/structured_list/parts/1/reference/required_trait_id"),
        ], refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    public void a_structured_list_declaration_round_trips_its_named_wire_values()
    {
        const string field = """{"display_name":"Related party","field_key":"relatedParty","structured_list":{"constraints":{"maximum_count":2,"minimum_count":0,"read_role_ids":[],"required":false},"parts":[{"binding":{"constraints":{"maximum_count":1,"minimum_count":1,"read_role_ids":[],"required":true,"value_domain":{"literal_values":["requester","assignee","queue"]}},"kind":{"kind_id":"text","parameters":{},"version":"1.0.0"}},"display_name":"Role","field_key":"role"},{"display_name":"Party","field_key":"party","reference":{"cardinality":"one","on_delete":"block","parent":false,"target_type_id":"eam.party"}}]}}""";
        var body = AssetClassJson.Replace("""{"display_name":"Notes","field_key":"notes"}""", field, StringComparison.Ordinal);

        var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(body));

        var list = document.Fields[2].StructuredList!;
        Assert.Equal((false, 0, 2), (list.Constraints.Required, list.Constraints.MinimumCount, list.Constraints.MaximumCount));
        Assert.Equal(["role", "party"], list.Parts.Select(part => part.FieldKey));
        Assert.Equal(["requester", "assignee", "queue"], list.Parts[0].Binding!.Constraints.ValueDomain!.LiteralValues);
        Assert.Equal(new RecordReferenceDefinition("eam.party", null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block),
            list.Parts[1].Reference);
        Assert.Equal(body, Canonical(document));
    }

    private const string Bound = """{"required":false,"minimum_count":0,"maximum_count":2,"read_role_ids":[]}""";
    private const string Kind = """{"kind_id":"text","version":"1.0.0","parameters":{}}""";
    private const string RolePart = """{"field_key":"r","display_name":"R","binding":{"kind":""" + Kind + ""","constraints":""" + Bound + "}}";
    private const string ListPath = "/fields/0/structured_list";

    // The serializer leaves an absent required member null, so admission names it instead of dereferencing it.
    [Theory]
    [Trait("Holds", "records-ck-1")]
    [InlineData("""{"parts":[]}""", ListPath + "/constraints")]
    [InlineData("""{"constraints":{"required":false,"minimum_count":0,"maximum_count":2},"parts":[]}""", ListPath + "/constraints/read_role_ids")]
    [InlineData("""{"constraints":""" + Bound + "}", ListPath + "/parts")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[null]}""", ListPath + "/parts/0")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[""" + RolePart + """,null]}""", ListPath + "/parts/1")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"display_name":"R"}]}""", ListPath + "/parts/0/field_key")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r"}]}""", ListPath + "/parts/0/display_name")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"constraints":""" + Bound + "}}]}", ListPath + "/parts/0/binding/kind")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"kind":""" + Kind + "}}]}", ListPath + "/parts/0/binding/constraints")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[""" + RolePart + ""","""
        + """{"field_key":"p","display_name":"P","reference":{"target_type_id":"eam.meter","cardinality":"one","on_delete":"block","pin":{"package_id":"eam-core","definition_id":"eam.meter","version":"1.0.0","interface_version":1}}}]}""",
        ListPath + "/parts/1/reference/pin/digest")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","structured_list":{"parts":[]}}]}""", ListPath + "/parts/0/structured_list/constraints")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","defaults_provenance":{"kind_version":"1.0.0"}}]}""", ListPath + "/parts/0/defaults_provenance/kind_id")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"p","display_name":"P","reference":{"target_type_id":"eam.meter","cardinality":"one","on_delete":"block","pin":{"definition_id":"eam.meter","version":"1.0.0","digest":"d","interface_version":1}}}]}""", ListPath + "/parts/0/reference/pin/package_id")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"p","display_name":"P","reference":{"target_type_id":"eam.meter","cardinality":"one","on_delete":"block","pin":{"package_id":"eam-core","version":"1.0.0","digest":"d","interface_version":1}}}]}""", ListPath + "/parts/0/reference/pin/definition_id")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"p","display_name":"P","reference":{"target_type_id":"eam.meter","cardinality":"one","on_delete":"block","pin":{"package_id":"eam-core","definition_id":"eam.meter","digest":"d","interface_version":1}}}]}""", ListPath + "/parts/0/reference/pin/version")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"kind":{"version":"1.0.0","parameters":{}},"constraints":""" + Bound + "}}]}", ListPath + "/parts/0/binding/kind/kind_id")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"kind":{"kind_id":"text","parameters":{}},"constraints":""" + Bound + "}}]}", ListPath + "/parts/0/binding/kind/version")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"kind":{"kind_id":"text","version":"1.0.0"},"constraints":""" + Bound + "}}]}", ListPath + "/parts/0/binding/kind/parameters")]
    [InlineData("""{"constraints":""" + Bound + ""","parts":[{"field_key":"r","display_name":"R","binding":{"kind":""" + Kind + ""","constraints":{"required":false,"minimum_count":0,"maximum_count":2}}}]}""", ListPath + "/parts/0/binding/constraints/read_role_ids")]
    public async Task a_structured_list_missing_a_required_member_is_refused_before_any_write(string list, string pointer)
    {
        var host = Host();
        await host.Records.CreateDraftAsync(AssetClass("1.0.0"), "create");
        var body = """{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Asset Class","record_type_id":"eam.asset-class","fields":[{"field_key":"a","display_name":"A","structured_list":"""
            + list + "}]}";

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.SaveDraftAsync(
            new(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", "1.0.0", body), 1, "raw").AsTask());

        Assert.Equal([("records.document_invalid", pointer)], refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Single(await host.Catalogue.ListHistoryAsync(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class")));
    }

    private static FieldDefinition Role => new("role", "Role",
        new(new("text", "1.0.0", new Dictionary<string, string>()), new(true, 1, 1, [], null)));

    private static FieldDefinition Part(string key, string? type, string? @class = null, string? trait = null,
        RecordReferencePin? pin = null)
        => new(key, key, Reference: new(type, @class, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, trait, Pin: pin));

    private static FieldDefinition List(string key, params FieldDefinition[] parts)
        => new(key, key) { StructuredList = new(new(false, 0, 2, [], null), parts) };

    private static string Canonical(RecordTypeDocument document)
        => Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(document));

    // The fixture list is the first field, and its reference part the second part.
    private static RecordTypeDocument WithPartPin(RecordTypeDocument document, RecordReferencePin? pin)
    {
        var list = document.Fields[0].StructuredList!;
        return document with
        {
            Fields = [document.Fields[0] with
            {
                StructuredList = list with
                {
                    Parts = [list.Parts[0], list.Parts[1] with { Reference = list.Parts[1].Reference! with { Pin = pin } }],
                },
            }],
        };
    }

    private static Task<RecordTypeDraft> Create(TestHost host, string name, string package, IReadOnlyList<FieldDefinition> fields,
        string section = "eam", string? requires = null)
        => host.Records.CreateDraftAsync(new(Tenant, section, name, "1.0.0", fields, Contract, ClassId: "eam.equipment",
            RecordClass: RecordClass.Transactional, PackageId: package, Requires: requires is null ? null : [new(requires)]),
            "create-" + name).AsTask();

    private static async Task Publish(TestHost host, string name, string package, RecordsExposure? exposes = null,
        IReadOnlyList<TraitReference>? traits = null)
    {
        var created = await host.Records.CreateDraftAsync(new(Tenant, "eam", name, "1.0.0", [new("code", "Code")], Contract, traits,
            ClassId: "eam.equipment", RecordClass: RecordClass.Master, PackageId: package, Exposes: exposes), "create-" + name);
        await host.Records.PublishAsync(Tenant, created.RecordTypeId, "1.0.0", 1, "publish-" + name);
    }

    // Package fleet-ops owns the consumer; its list's second part references eam.meter.
    private static async Task<RecordTypeDocument> Consumer(TestHost host, string? requires, string name = "Work Order")
    {
        var created = await Create(host, name, "fleet-ops", [List("readings", Role, Part("meter", "eam.meter"))], "fleet-ops", requires);
        return RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes((await host.Catalogue.ListHistoryAsync(
            RecordTypeDefinitionStore.KeyOf(Tenant, created.RecordTypeId)))[^1].Document.BodyJson));
    }

    private static async Task<(string Code, string Pointer)[]> PublishRefusals(TestHost host, string id, long expected)
    {
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, id, "1.0.0", expected, "publish-" + id).AsTask());
        Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
        return refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)).ToArray();
    }

    private static RecordTypeDocument WorkOrder(params FieldDefinition[] parts) => new(
        new(Tenant, "fleet-ops", Contract, "fleet-ops", [new("eam-core@1")]), "Work Order", "fleet-ops.work-order",
        [List("stops", parts)], ClassId: "eam.equipment", RecordClass: RecordClass.Transactional);

    private static RecordTypeDefinitionPackageEntry Entry(RecordTypeDocument document)
        => new(document.RecordTypeId, "1.0.0", PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(document)));

    private static NewRecordType Type(string name, IReadOnlyList<FieldDefinition> fields)
        => new(Tenant, "eam", name, "1.0.0", fields, Contract, ClassId: "eam.equipment", RecordClass: RecordClass.Master,
            PackageId: "eam-core");

    private sealed record DependencyStores(InMemoryVersionedDefinitionStore Catalogue, RecordTypeDefinitionStore Records);

    // A catalogue that stores Definition Dependency edges at publication, which the shared test host does not configure.
    private static DependencyStores DependencyHost()
    {
        var kinds = new FieldKindRuntime(new FieldKindRegistry([]));
        var validator = new RecordsIntentValidator(traitSource: null);
        var compiler = new RecordTypeSchemaCompiler(validator, kinds, new SharedValueDomainAdmission());
        var catalogue = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>
        {
            [DefinitionKind.Records] = RecordTypeDefinitionStore.Admission(DependencyWindow, validator),
            [DefinitionKind.Classes] = ClassDefinitionStore.Admission(DependencyWindow),
        }, new Dictionary<DefinitionKind, DefinitionDependencyDerivation>
        {
            [DefinitionKind.Records] = RecordTypeDefinitionStore.Dependencies,
            [DefinitionKind.Classes] = ClassDefinitionStore.Dependencies,
        });
        var classes = new ClassDefinitionStore(catalogue);
        classes.CreateDraftAsync(new(Tenant, "eam", "Equipment", "1.0.0", Contract, "eam-core"), "equipment").AsTask().GetAwaiter().GetResult();
        classes.PublishAsync(Tenant, "eam.equipment", "1.0.0", 1, "equipment-publish").AsTask().GetAwaiter().GetResult();
        return new(catalogue, new RecordTypeDefinitionStore(catalogue, compiler, new RecordFieldDefaults(kinds),
            new InMemorySchemaRegistry(null, fieldKindRuntime: kinds), DependencyWindow));
    }
}
