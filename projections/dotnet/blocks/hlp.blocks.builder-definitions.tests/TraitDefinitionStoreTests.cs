using System.Security.Cryptography;
using System.Text;
using Harborline.Contracts.Fields;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using TenantId = Harborline.Foundation.Assets.Common.TenantId;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-615/trait-definition-store (DES-0015 records-ck-43, records-ck-45, records-auth-43; ADR-0207 decisions 1, 3, 6, 10).
/// A Trait is a stored, versioned definition under <see cref="DefinitionKind.Traits"/>, and the store-backed
/// <see cref="StoredTraitSource"/> resolves only an exact published revision of the caller's tenant. The host here is the
/// production composition: the compiler's validator has no Trait source of its own, Records is admitted through
/// <see cref="RecordTypeDefinitionStore.CatalogueAdmission"/>, and the Class <c>eam.equipment</c> is published.
/// </summary>
public sealed class TraitDefinitionStoreTests
{
    private static readonly DefinitionContractVersion Contract = new(1, 0);
    private static readonly FieldDomainScope Scope = new(new TenantId(Tenant), "author-1");

    // A required single-valued slot. Oracle: DES-0015 records-ck-37/39 (a binding may narrow, never widen, the floor).
    private static readonly TraitSlotDefinition Site = new("site", new(true, 1, 1, [], null), Required: true, BlocksRelease: false);

    // Oracle for the records-ck-45 continuity tests: the slice's publication contract (T-615/trait-stream-package-continuity),
    // as literals: the one code records.trait.package_changed at /envelope/package_id, no target or detail, nothing written.
    // "typed" is TraitDefinitionStore.PublishAsync; "raw" and "raw-conditions" are both IVersionedDefinitionStore.PublishAsync
    // overloads with a Traits key. 0.9.0 sits below every published version, so no published predecessor exists for it.
    [Theory]
    [Trait("Holds", "records-ck-45")]
    [InlineData("2.0.0", "typed")]
    [InlineData("0.9.0", "typed")]
    [InlineData("0.9.0", "raw")]
    [InlineData("2.0.0", "raw")]
    [InlineData("0.9.0", "raw-conditions")]
    [InlineData("2.0.0", "raw-conditions")]
    public async Task records_ck_45_trait_stream_keeps_its_owning_package(string candidateVersion, string path)
    {
        var host = await HostAsync();
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        await PublishLocatableAsync(host);
        var draft = await host.Traits.SaveDraftAsync("eam.locatable",
            new(new(Tenant, "eam", Contract, "other-package"), "Locatable", "eam.locatable", [Site]),
            candidateVersion, 2, "next-draft");
        var before = (await host.Catalogue.ListHistoryAsync(key)).ToArray();

        IVersionedDefinitionStore store = host.Catalogue;
        Func<Task<DefinitionRevision>> publish = path switch
        {
            "typed" => () => host.Traits.PublishAsync(Tenant, "eam.locatable", candidateVersion, draft.Revision, "next-publication").AsTask(),
            "raw" => () => store.PublishAsync(key, candidateVersion, draft.Revision, "next-publication").AsTask(),
            _ => () => store.PublishAsync(key, candidateVersion, draft.Revision, "next-publication",
                [new DefinitionPublishedHeadCondition(ClassDefinitionStore.KeyOf(Tenant, "eam.equipment"), 2, "/class")]).AsTask(),
        };
        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(publish);

        // Record equality covers Target and Detail, so the refusal names no package, version, digest or revision count.
        Assert.Equal([new DefinitionRefusal("records.trait.package_changed", "/envelope/package_id")], refusal.Refusals);
        Assert.Equal(DefinitionAdmissionPhase.Publish, refusal.Stage);
        Assert.Equal("definition.refused", refusal.Message);
        Assert.Equal(before, (await host.Catalogue.ListHistoryAsync(key)).ToArray());
        Assert.Equal("1.0.0", (await host.Catalogue.GetPublishedHeadAsync(key))!.Document.VersionId);
    }

    // Oracle: the slice's contract, as literals. The first published revision sets the package; drafts are never compared.
    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_the_first_publication_establishes_the_package_and_a_draft_is_not_compared()
    {
        var host = await HostAsync();
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        TraitDocument Under(string package) => new(new(Tenant, "eam", Contract, package), "Locatable", "eam.locatable", [Site]);
        await host.Traits.CreateDraftAsync(Locatable("1.0.0"), "trait");

        // Before any publication a draft may move to another package, and that package is the one the stream keeps.
        var moved = await host.Traits.SaveDraftAsync("eam.locatable", Under("geo-core"), "1.0.0", 1, "move-draft");
        var first = await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", moved.Revision, "first");
        // A draft under another package saves: only publication compares.
        var elsewhere = await host.Traits.SaveDraftAsync("eam.locatable", Under("eam-core"), "2.0.0", first.Revision, "draft-elsewhere");
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() =>
            host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", elsewhere.Revision, "publish-elsewhere").AsTask());
        var kept = await host.Traits.SaveDraftAsync("eam.locatable", Under("geo-core"), "2.0.0", elsewhere.Revision, "draft-kept");
        var second = await host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", kept.Revision, "publish-kept");

        Assert.Equal("geo-core", TraitDefinitionStore.Parse(first.Document.BodyJson).Envelope!.PackageId);
        Assert.Equal(DefinitionStatus.Draft, elsewhere.Status);
        Assert.Equal([("records.trait.package_changed", "/envelope/package_id")], Pairs(refused));
        Assert.Equal(DefinitionStatus.Published, second.Status);
        Assert.Equal(["1.0.0", "2.0.0"], (await host.Catalogue.ListHistoryAsync(key))
            .Where(revision => revision.Status == DefinitionStatus.Published).Select(revision => revision.Document.VersionId));
    }

    // The defect this slice closes: a writer of stream eam.locatable who publishes it under their own package to join it.
    // Oracle: the slice's contract and ADR-0207 decision 6, as literals.
    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_writer_cannot_rehome_a_trait_into_their_package_to_join_it()
    {
        var host = await HostAsync();
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        var owned = await PublishForeignAsync(host, implementable: false);
        var rehomed = await host.Traits.SaveDraftAsync("eam.locatable",
            new(new(Tenant, "eam", Contract, "eam-core", Exposes: new(1) { Implementable = true }), "Locatable", "eam.locatable", [Site]),
            "2.0.0", owned.Revision, "rehome");

        var rehoming = await Assert.ThrowsAsync<DefinitionRefusalException>(() =>
            host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", rehomed.Revision, "rehome-publish").AsTask());
        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create");
        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.PublishAsync(
            RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", 1, "raw-publish").AsTask());

        Assert.Equal([("records.trait.package_changed", "/envelope/package_id")], Pairs(rehoming));
        Assert.Equal("1.0.0", (await host.Catalogue.GetPublishedHeadAsync(key))!.Document.VersionId);
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(wrapper));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(raw));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
    }

    // No write path of the in-memory store can produce published revisions that disagree on package, so this checks the
    // comparison the store's publication refuses on. Until ruled otherwise, no candidate package fits a disagreeing stream.
    // Oracle: literal expected verdicts from the slice's contract; a matching stream is the control.
    [Theory]
    [Trait("Holds", "records-ck-45")]
    [InlineData("eam-core", "eam-core,eam-core", true)]
    [InlineData("eam-core", "eam-core,geo-core", false)]
    [InlineData("geo-core", "eam-core,geo-core", false)]
    [InlineData("other-package", "eam-core,geo-core", false)]
    [InlineData("EAM-core", "eam-core", false)]
    [InlineData(" ", "eam-core", false)]
    public void records_ck_45_a_stream_whose_published_revisions_disagree_on_package_admits_no_publication(
        string candidate, string published, bool keeps)
    {
        DefinitionDocument Body(string package, string version) => new(TraitDefinitionStore.KeyOf(Tenant, "eam.locatable"),
            version, version, Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(
                new TraitDocument(new(Tenant, "eam", Contract, package), "Locatable", "eam.locatable", [Site]))));

        var stream = published.Split(',').Select((package, index) => Body(package, $"{index + 1}.0.0")).ToArray();

        Assert.Equal(keeps, TraitDefinitionStore.KeepsOwningPackage(Body(candidate, "9.0.0"), stream));
    }

    // A blank package is never an owning package, even against published revisions that are blank in the same way. Only a
    // host Trait admission other than TraitDefinitionStore.Admission lets such a body reach the comparison, since that
    // admission refuses records.package.required first. Oracle: records-ck-2 (a package_id is required at publication),
    // so a revision with no package keeps no package; the expected verdict is the literal false.
    [Theory]
    [Trait("Holds", "records-ck-45")]
    [InlineData(null)]
    [InlineData(" ")]
    public void records_ck_45_a_trait_without_a_package_keeps_none_even_against_a_stream_without_one(string? package)
    {
        DefinitionDocument Body(string version) => new(TraitDefinitionStore.KeyOf(Tenant, "eam.locatable"), version, version,
            Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(
                new TraitDocument(new(Tenant, "eam", Contract, package), "Locatable", "eam.locatable", [Site]))));

        Assert.False(TraitDefinitionStore.KeepsOwningPackage(Body("2.0.0"), [Body("1.0.0")]));
    }

    // The continuity check belongs to the store, not to the Trait admission a host registers: here the host admits Traits with
    // a validator that refuses nothing. Oracle: the slice's contract (the raw store path stays covered whatever the host
    // registers; interface.yaml traitStreamPackageContinuity), as literals.
    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_the_raw_store_keeps_the_package_whatever_trait_admission_the_host_registers()
    {
        var store = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = (_, _) => [] });
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        DefinitionDocument Body(string package, string version) => new(key, version, version,
            Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(
                new TraitDocument(new(Tenant, "eam", Contract, package), "Locatable", "eam.locatable", [Site]))));
        await store.SaveDraftAsync(Body("eam-core", "1.0.0"), 0, "draft-1");
        var first = await store.PublishAsync(key, "1.0.0", 1, "publish-1");
        var other = await store.SaveDraftAsync(Body("geo-core", "2.0.0"), first.Revision, "draft-2");
        var before = (await store.ListHistoryAsync(key)).ToArray();

        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => store.PublishAsync(key, "2.0.0", other.Revision, "publish-2").AsTask());

        Assert.Equal([new DefinitionRefusal("records.trait.package_changed", "/envelope/package_id")], refusal.Refusals);
        Assert.Equal(before, (await store.ListHistoryAsync(key)).ToArray());
        Assert.Equal("1.0.0", (await store.GetPublishedHeadAsync(key))!.Document.VersionId);
    }

    // The comparison fails closed: a body it cannot read, on either side, keeps no package. Through the store the candidate's
    // body is validated first, so this pins the comparison itself. Oracle: the literal verdict false from the slice's
    // fail-closed contract; the first case is the readable control, so the test is not satisfied by refusing everything.
    [Theory]
    [Trait("Holds", "records-ck-45")]
    [InlineData(true, true, true)]
    [InlineData(false, true, false)]
    [InlineData(true, false, false)]
    public void records_ck_45_an_unreadable_trait_body_on_either_side_keeps_no_package(bool candidateReadable, bool publishedReadable,
        bool keeps)
    {
        var readable = Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(
            new TraitDocument(new(Tenant, "eam", Contract, "eam-core"), "Locatable", "eam.locatable", [Site])));
        DefinitionDocument Body(bool isReadable, string version) => new(TraitDefinitionStore.KeyOf(Tenant, "eam.locatable"),
            version, version, isReadable ? readable : "{not json");

        Assert.Equal(keeps, TraitDefinitionStore.KeepsOwningPackage(Body(candidateReadable, "2.0.0"), [Body(publishedReadable, "1.0.0")]));
    }

    [Theory]
    [Trait("Holds", "records-ck-29")]
    [InlineData("eam-core", true)]
    [InlineData("other-package", false)]
    [InlineData(null, false)]
    public async Task records_ck_29_restoring_a_trait_keeps_publication_in_its_owning_package(string? package, bool publishes)
    {
        var host = await HostAsync();
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        await PublishLocatableAsync(host);
        var restored = await host.Catalogue.RestoreAsDraftAsync(key, "1.0.0", "2.0.0", "2.0.0", 2, "restore");
        var saved = await host.Traits.SaveDraftAsync("eam.locatable",
            new(new(Tenant, "eam", Contract, package), "Locatable", "eam.locatable", [Site]),
            "2.0.0", restored.Revision, "edit-restored");

        if (publishes)
        {
            var published = await host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", saved.Revision, "publish-restored");
            Assert.Equal(DefinitionStatus.Published, published.Status);
        }
        else
        {
            var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(() =>
                host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", saved.Revision, "publish-restored").AsTask());
            Assert.Equal([(package is null ? "records.package.required" : "records.trait.package_changed", "/envelope/package_id")],
                Pairs(refusal));
            Assert.Equal(saved, (await host.Catalogue.ListHistoryAsync(key))[^1]);
        }
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_a_trait_is_its_own_sealed_kind_with_a_stable_id_immutable_versions_and_a_digest()
    {
        var host = await HostAsync();

        var draft = await host.Traits.CreateDraftAsync(Locatable("1.0.0"), "create");
        var published = await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "publish");
        var rewrite = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Traits.SaveDraftAsync("eam.locatable",
            new(new(Tenant, "eam", Contract, "eam-core"), "Locatable", "eam.locatable", []), "1.0.0", 2, "rewrite").AsTask());
        var collision = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Traits.CreateDraftAsync(Locatable("1.0.0"), "again").AsTask());
        var unminted = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Traits.SaveDraftAsync("eam.forged",
            new(new(Tenant, "eam", Contract, "eam-core"), "Forged", "eam.forged", []), "1.0.0", 0, "forge").AsTask());

        Assert.Equal(16, (int)DefinitionKind.Traits);
        Assert.Equal(new DefinitionKey(Tenant, DefinitionKind.Traits, "eam.locatable"), draft.Document.Key);
        Assert.Equal("""{"envelope":{"contract":{"major":1,"minor":0},"package_id":"eam-core","section":"eam","tenant":"tenant-a"},"name":"Locatable","slots":[{"blocks_release":false,"constraints":{"maximum_count":1,"minimum_count":1,"read_role_ids":[],"required":true},"required":true,"slot_key":"site"}],"trait_id":"eam.locatable"}""" + "\n",
            published.Document.BodyJson);
        Assert.Equal(DefinitionStatus.Published, published.Status);
        Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(published.Document.BodyJson))), published.Digest);
        Assert.Equal([("definition.version_immutable", "/versionId")], Pairs(rewrite));
        Assert.Equal([("records.identity.trait_id_collision", "/trait_id")], Pairs(collision));
        Assert.Equal([("records.identity.trait_id_unminted", "/trait_id")], Pairs(unminted));
    }

    [Theory]
    [Trait("Holds", "records-ck-43")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable"}""", "records.document_invalid", "/slots")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[{"slot_key":"site","constraints":{"required":true,"minimum_count":1,"read_role_ids":[]}},{"slot_key":"site","constraints":{"required":false,"minimum_count":0,"read_role_ids":[]}}]}""", "records.trait.duplicate_slot_key", "/slots/1/slot_key")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[{"slot_key":" ","constraints":{"required":true,"minimum_count":1,"read_role_ids":[]}}]}""", "records.trait.slot_key_required", "/slots/0/slot_key")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[{"slot_key":"site"}]}""", "records.document_invalid", "/slots/0/constraints")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"","slots":[]}""", "records.identity.trait_id_required", "/trait_id")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.placeable","slots":[]}""", "records.identity.trait_id_immutable", "/trait_id")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[null]}""", "records.document_invalid", "/slots/0")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[{"slot_key":"site","constraints":{"required":true,"minimum_count":1,"read_role_ids":null}}]}""", "records.document_invalid", "")]
    [InlineData("""{"name":"Locatable","trait_id":"eam.locatable","slots":[]}""", "records.envelope_required", "/envelope")]
    [InlineData("""{"envelope":{"contract":{"major":1,"minor":0},"section":"eam","tenant":"tenant-a"},"name":"Locatable","trait_id":"eam.locatable","slots":[],"tag":"x"}""", "records.document_invalid", "")]
    public async Task records_ck_43_the_registered_validator_refuses_a_malformed_trait_body(string body, string code, string pointer)
    {
        var host = await HostAsync();

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.SaveDraftAsync(
            new(TraitDefinitionStore.KeyOf(Tenant, "eam.locatable"), "1.0.0", "1.0.0", body), 0, "raw").AsTask());

        Assert.Equal([(code, pointer)], Pairs(refused));
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_a_type_joining_a_published_trait_of_its_own_package_publishes_and_depends_on_it()
    {
        var host = await HostAsync();
        await PublishLocatableAsync(host);

        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create");
        var publication = await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish");

        Assert.Equal(DefinitionStatus.Published, publication.Revision.Status);
        var dependents = (await host.Catalogue.ReadDependenciesAsync(Tenant, CatalogueDefinitionType.Trait, "eam.locatable")).Dependents;
        Assert.Equal([("eam.asset-class", "1.0.0", "traits")],
            dependents.Select(edge => (edge.FromDefinitionId.DefinitionId, edge.ToDefinitionId.Version, edge.EdgeReason)));
    }

    [Theory]
    [Trait("Holds", "records-ck-43")]
    [InlineData("absent")]
    [InlineData("draft")]
    [InlineData("other-version")]
    public async Task records_ck_43_version_unresolved_only_when_no_published_revision_exists_at_that_exact_version(string state)
    {
        var host = await HostAsync();
        if (state == "draft")
            await host.Traits.CreateDraftAsync(Locatable("1.0.0"), "trait-draft");
        if (state == "other-version")
            await PublishLocatableAsync(host, "1.1.0");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create").AsTask());

        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(refused));
        Assert.Empty(await host.Catalogue.ListKeysAsync(Tenant, DefinitionKind.Records));
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_the_synchronous_admission_refuses_an_unresolved_trait_on_every_entry_path()
    {
        var host = await HostAsync();
        var body = Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(MemberDocument(Narrow)));
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class");

        var unresolved = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.0", body), 0, "raw-before").AsTask());
        await host.Traits.CreateDraftAsync(Locatable("1.0.0"), "trait-draft");
        var draftOnly = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.0", body), 0, "raw-draft").AsTask());
        await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "trait-publish");
        await host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.0", body), 0, "raw-after");
        await host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-publish");

        // The plain admission over a validator with no Trait source still fails closed with the Trait stored.
        var legacy = RecordTypeDefinitionStore.Admission(Window, new RecordsIntentValidator())(new(key, "1.0.0", "1.0.0", body),
            DefinitionAdmissionPhase.Publish);
        // The api's pack deriver calls the plain delegate at Install with a blank tenant; it fails closed there too.
        var legacyInstall = RecordTypeDefinitionStore.Admission(Window, new RecordsIntentValidator())(
            new(RecordTypeDefinitionStore.KeyOf("", "eam.asset-class"), "1.0.0", "1.0.0", body), DefinitionAdmissionPhase.Install);

        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(unresolved));
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(draftOnly));
        Assert.Equal(DefinitionStatus.Published, (await host.Catalogue.ResolvePublishedAsync(new(key, "1.0.0")))!.Status);
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], legacy.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], legacyInstall.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_the_source_never_resolves_another_tenants_trait()
    {
        var host = await HostAsync();
        await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { Tenant = "tenant-b" }, "b-trait");
        var other = await host.Traits.PublishAsync("tenant-b", "eam.locatable", "1.0.0", 1, "b-publish");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create").AsTask());
        var loaded = await StoredTraitSource.LoadAsync(host.Catalogue, Tenant, [new("eam.locatable", "1.0.0", [])]);
        // Even a read that answers with another tenant's revision does not resolve for this tenant.
        var misread = new StoredTraitSource(Tenant, _ => other);

        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(refused));
        Assert.Null(loaded.Resolve("eam.locatable", "1.0.0"));
        Assert.Null(misread.Resolve("eam.locatable", "1.0.0"));
        Assert.NotNull(new StoredTraitSource("tenant-b", _ => other).Resolve("eam.locatable", "1.0.0"));
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_the_loaded_source_resolves_the_published_trait_and_nothing_for_a_blank_id_or_a_malformed_body()
    {
        var host = await HostAsync();
        await PublishLocatableAsync(host);
        var published = (await host.Catalogue.ResolvePublishedAsync(new(TraitDefinitionStore.KeyOf(Tenant, "eam.locatable"), "1.0.0")))!;

        var loaded = await StoredTraitSource.LoadAsync(host.Catalogue, Tenant, [new("eam.locatable", "1.0.0", [])]);
        var malformed = new StoredTraitSource(Tenant, _ => published with { Document = published.Document with { BodyJson = """{"tag":1}""" } });

        var resolved = loaded.Resolve("eam.locatable", "1.0.0");
        Assert.Equal(("eam.locatable", "1.0.0"), (resolved!.TraitId, resolved.Version));
        Assert.Equal(["site"], resolved.Slots.Select(slot => slot.SlotKey));
        Assert.Null(loaded.Resolve(" ", "1.0.0"));
        Assert.Null(new StoredTraitSource(Tenant, _ => published).Resolve("", "1.0.0"));
        Assert.Null(malformed.Resolve("eam.locatable", "1.0.0"));
        foreach (var body in new TraitDocument[]
        {
            new(new(Tenant, "eam", Contract, "eam-core"), "Locatable", "eam.placeable", [Site]),
            new(new(Tenant, "eam", Contract, "eam-core"), "Locatable", "eam.locatable", null!),
        })
        {
            var answered = published with { Document = published.Document with { BodyJson = Encoding.UTF8.GetString(RecordsJson.SerializeCanonical(body)) } };
            Assert.Null(new StoredTraitSource(Tenant, _ => answered).Resolve("eam.locatable", "1.0.0"));
        }
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_the_store_read_answers_only_the_admitted_documents_tenant_and_never_a_draft()
    {
        var reads = new List<DefinitionRevision?>();
        var catalogue = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = TraitDefinitionStore.Admission(Window) },
            null, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission>
            {
                [DefinitionKind.Records] = (document, _, resolve) =>
                {
                    reads.Add(resolve(new(TraitDefinitionStore.KeyOf("tenant-b", "eam.locatable"), "1.0.0")));
                    reads.Add(resolve(new(TraitDefinitionStore.KeyOf(document.Key.Tenant, "eam.locatable"), "1.0.0")));
                    reads.Add(resolve(new(TraitDefinitionStore.KeyOf(document.Key.Tenant, "eam.locatable"), "2.0.0")));
                    return [];
                },
            });
        var traits = new TraitDefinitionStore(catalogue);
        await traits.CreateDraftAsync(Locatable("1.0.0") with { Tenant = "tenant-b" }, "b");
        await traits.PublishAsync("tenant-b", "eam.locatable", "1.0.0", 1, "b-publish");
        await traits.CreateDraftAsync(Locatable("1.0.0"), "a");
        await traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "a-publish");
        await traits.SaveDraftAsync("eam.locatable", new(new(Tenant, "eam", Contract, "eam-core"), "Locatable", "eam.locatable", [Site]),
            "2.0.0", 2, "a-draft");

        await catalogue.SaveDraftAsync(new(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.probe"), "1.0.0", "1.0.0", "{}"), 0, "probe");

        Assert.Null(reads[0]);
        Assert.Equal(new DefinitionKey(Tenant, DefinitionKind.Traits, "eam.locatable"), reads[1]!.Document.Key);
        Assert.Null(reads[2]);
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_trait_of_another_package_is_refused_at_publication_through_the_wrapper_and_the_raw_store()
    {
        var host = await HostAsync();
        await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { PackageId = "geo-core" }, "trait");
        await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "trait-publish");
        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create");

        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.PublishAsync(
            RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", 1, "raw-publish").AsTask());

        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(wrapper));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(raw));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_trait_the_pack_does_not_ship_is_refused_at_install()
    {
        var host = await HostAsync();
        await PublishLocatableAsync(host);
        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create");
        var entry = RecordTypeDefinitionPackageExporter.Export(
            (await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish")).Revision);

        var foreign = await host.Records.AdmitInstallAsync(Tenant, entry, NoDependencies);
        var shipped = await host.Records.AdmitInstallAsync(Tenant, entry,
            new([new(DefinitionKind.Records, "eam.asset-class"), new(DefinitionKind.Traits, "eam.locatable")], []));

        Assert.Equal(DefinitionAdmissionPhase.Install, foreign.Stage);
        Assert.Contains(("records.trait.cross_package_join", "/traits/0"), foreign.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        // Installation reads no stored Trait, so a shipped Trait the compiler's own source lacks is still unresolved.
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], shipped.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_an_install_that_admits_still_refuses_a_trait_the_pack_does_not_ship()
    {
        // The plain test host's compiler resolves a slotless Locatable from its own composed source, so Install admission
        // succeeds and only the pack-closure check refuses.
        var host = Host();
        await host.Records.CreateDraftAsync(AssetClass("1.0.0") with { Traits = [new("locatable", "1.0.0", [])] }, "create");
        var entry = RecordTypeDefinitionPackageExporter.Export(
            (await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish")).Revision);

        var report = await host.Records.AdmitInstallAsync(Tenant, entry, NoDependencies);

        Assert.Equal(DefinitionAdmissionPhase.Install, report.Stage);
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], report.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_an_install_entry_whose_body_is_not_a_record_type_is_refused_as_invalid_not_thrown()
    {
        var host = await HostAsync();
        var entry = new RecordTypeDefinitionPackageEntry("eam.asset-class", "1.0.0", PlatformPackageContent.PresentJson("""{"traits":7}"""u8));

        var report = await host.Records.AdmitInstallAsync(Tenant, entry, NoDependencies);

        Assert.Equal(DefinitionAdmissionPhase.Install, report.Stage);
        Assert.Equal([("records.document_invalid", "")], report.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Theory]
    [Trait("Holds", "records-ck-43")]
    [Trait("Holds", "records-ck-45")]
    [InlineData("eam-core", null)]
    [InlineData("geo-core", "records.trait.cross_package_join")]
    [InlineData(null, "records.trait.version_unresolved")]
    public async Task records_ck_43_and_45_preflight_resolves_stored_traits_and_previews_a_cross_package_join(string? package, string? code)
    {
        var host = await HostAsync();
        if (package is not null)
        {
            await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { PackageId = package }, "trait");
            await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "trait-publish");
        }

        var preflight = await host.Records.PreflightAsync(Tenant, MemberDocument(Narrow));

        Assert.Equal(code is null ? [] : [(code, "/traits/0")], preflight.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Empty(await host.Catalogue.ListKeysAsync(Tenant, DefinitionKind.Records));
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_a_stored_row_whose_schema_differs_is_a_mismatch_not_an_unresolved_stored_trait()
    {
        var host = await HostAsync();
        await PublishLocatableAsync(host);
        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create");
        await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish");

        // The legacy candidate compiles with the same stored Traits as the current one, so it reaches the identity check.
        var mismatch = await Assert.ThrowsAsync<InvalidDataException>(() => host.Records.ResolveStoredPublishedSchemaAsync(
            Tenant, "eam.asset-class", "1.0.0", new SchemaId("sha256:another")).AsTask());

        Assert.Contains("schema identity does not match", mismatch.Message, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Holds", "records-ck-39")]
    public async Task records_ck_36_and_39_a_binding_that_widens_a_stored_trait_slot_is_refused_by_the_field_runtime()
    {
        var host = await HostAsync();
        await PublishLocatableAsync(host);

        var widened = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.CreateDraftAsync(Member("Asset Class", new(false, 0, 1, [], null)), "create").AsTask());

        // Oracle: the field runtime's refusal for a binding that drops a required floor (DES-0015 records-ck-39).
        Assert.Equal([("field.requirement_dropped", "/traits/0/slot_bindings/0")], Pairs(widened));
    }

    [Fact]
    [Trait("Holds", "records-auth-43")]
    public async Task records_auth_43_a_trait_with_zero_or_one_member_is_reported_and_two_is_healthy()
    {
        var host = await HostAsync();
        var health = new RecordsCatalogueHealth(host.Catalogue);
        await PublishLocatableAsync(host);
        await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { Name = "Draft Shape" }, "draft-trait");

        Assert.Equal([("records.trait.membership_degenerate", "eam.locatable", "")], TraitFindings(await health.ReportAsync(Tenant)));

        await host.Records.CreateDraftAsync(Member("Pump", Narrow), "pump");
        await host.Records.PublishAsync(Tenant, "eam.pump", "1.0.0", 1, "pump-publish");
        var one = await health.ReportAsync(Tenant);
        Assert.Equal([("records.trait.membership_degenerate", "eam.locatable", "eam.pump")], TraitFindings(one));
        // A concrete type is never reported as a degenerate Trait.
        Assert.DoesNotContain(one, finding => finding.DefinitionId == "eam.pump");

        // Members count per tenant: tenant-b's member of its own Locatable leaves tenant-a's Locatable at one member.
        var classes = new ClassDefinitionStore(host.Catalogue);
        await classes.CreateDraftAsync(new("tenant-b", "eam", "Equipment", "1.0.0", Contract, "eam-core"), "b-equipment");
        await classes.PublishAsync("tenant-b", "eam.equipment", "1.0.0", 1, "b-equipment-publish");
        await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { Tenant = "tenant-b" }, "b-trait");
        await host.Traits.PublishAsync("tenant-b", "eam.locatable", "1.0.0", 1, "b-trait-publish");
        var member = MemberDocument(Narrow);
        var memberKey = RecordTypeDefinitionStore.KeyOf("tenant-b", "eam.asset-class");
        await host.Catalogue.SaveDraftAsync(new(memberKey, "1.0.0", "1.0.0", Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(
            member with { Envelope = member.Envelope with { Tenant = "tenant-b" } }))), 0, "b-member");
        await host.Catalogue.PublishAsync(memberKey, "1.0.0", 1, "b-member-publish");
        Assert.Equal([("records.trait.membership_degenerate", "eam.locatable", "eam.pump")], TraitFindings(await health.ReportAsync(Tenant)));

        await host.Records.CreateDraftAsync(Member("Valve", Narrow), "valve");
        await host.Records.PublishAsync(Tenant, "eam.valve", "1.0.0", 1, "valve-publish");
        Assert.Empty(TraitFindings(await health.ReportAsync(Tenant)));
    }

    [Fact]
    [Trait("Holds", "records-auth-43")]
    public async Task records_auth_43_a_store_without_traits_reports_no_trait_findings()
    {
        var host = Host();

        Assert.DoesNotContain(await new RecordsCatalogueHealth(host.Catalogue).ReportAsync(Tenant),
            finding => finding.Code == "records.trait.membership_degenerate");
    }

    [Fact]
    [Trait("Holds", "records-ck-43")]
    public async Task records_ck_43_a_pending_stored_trait_read_leaves_the_create_pending_instead_of_blocking()
    {
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        RecordsAwaitContextTests.HoppingStore? hopping = null;
        var host = await HostAsync(wrapRecords: store => hopping = new(store, "Traits.ResolvePublishedAsync", release.Task));
        await PublishLocatableAsync(host);

        var pending = host.Records.CreateDraftAsync(Member("Asset Class", Narrow), "create").AsTask();

        Assert.False(pending.IsCompleted);
        Assert.Equal(1, hopping!.Hops);
        release.SetResult();
        Assert.Equal(DefinitionStatus.Draft, (await pending).Revision.Status);
    }

    [Fact]
    public void the_trait_store_and_source_refuse_a_missing_argument_and_a_doubly_admitted_registry()
    {
        Assert.Equal("store", Assert.Throws<ArgumentNullException>(() => new TraitDefinitionStore(null!)).ParamName);
        Assert.Equal("window", Assert.Throws<ArgumentNullException>(() => TraitDefinitionStore.Admission(null!)).ParamName);
        Assert.Equal("window", Assert.Throws<ArgumentNullException>(() => RecordTypeDefinitionStore.CatalogueAdmission(null!)).ParamName);
        Assert.Throws<ArgumentException>(() => new StoredTraitSource(" ", _ => null));
        var twice = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = (_, _) => [] }, null, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Records] = (_, _, _) => [] }));
        Assert.Equal([("definition.registry_unknown", "/catalogueAdmissions")], Pairs(twice));
    }

    // T-615/trait-cross-package-membership (DES-0015 records-ck-45, records-ck-41; ADR-0207 decisions 5 and 6). The Trait
    // eam.locatable belongs to geo-core here and the joining type eam.asset-class to eam-core, requiring geo-core@1.

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_trait_allows_outside_implementation_only_by_its_own_explicit_declaration()
    {
        var host = await HostAsync();

        var allowing = await PublishForeignAsync(host, implementable: true);
        var exposedOnly = await PublishForeignAsync(host, implementable: false, "tenant-b");

        Assert.False(new RecordsExposure(1).Implementable);
        Assert.Null(Locatable("1.0.0").Exposes);
        Assert.Contains("\"exposes\":{\"implementable\":true,\"interface_version\":1}", allowing.Document.BodyJson, StringComparison.Ordinal);
        // Without the declaration nothing is written, so an exposed Trait's bytes and digest are what they were.
        Assert.Contains("\"exposes\":{\"interface_version\":1}", exposedOnly.Document.BodyJson, StringComparison.Ordinal);
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_without_the_declaration_a_join_from_another_package_is_refused_at_publication_and_at_install()
    {
        var host = await HostAsync(LocatableSource);
        await PublishForeignAsync(host, implementable: false);
        await host.Records.CreateDraftAsync(Joiner(), "create");

        var pinned = await host.Records.PinReferencesAsync(Tenant, JoinerDocument());
        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.PublishAsync(
            RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", 1, "raw-publish").AsTask());
        var install = await host.Records.AdmitInstallAsync(Tenant, Entry(JoinerDocument()), Closure(Exposure(ForeignDigest, implementable: false)));
        var diagnosed = await host.Records.DiagnoseAsync(Tenant, JoinerDocument());

        Assert.Null(pinned.Traits![0].Pin);
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], diagnosed.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(wrapper));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(raw));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(install));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_signed_pin_is_not_permission_to_implement_at_publication_or_at_install()
    {
        var host = await HostAsync(LocatableSource);
        var trait = await PublishForeignAsync(host, implementable: false);
        // A well-formed pin of exactly the published revision: right package, id, version, digest and exposed interface.
        var pin = PinOf(CatalogueFieldSource.DigestOf(trait));
        await host.Records.CreateDraftAsync(Joiner(pin), "create");

        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.PublishAsync(
            RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", 1, "raw-publish").AsTask());
        // The closure declares exactly what the pin sealed, but the pinned revision never allowed outside implementation.
        var install = await host.Records.AdmitInstallAsync(Tenant, Entry(JoinerDocument(pin)),
            Closure(Exposure(pin.Digest, implementable: false)));

        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(wrapper));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(raw));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(install));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_with_the_declaration_a_join_publishes_only_under_a_pin_of_the_trait_version_digest_and_declaration()
    {
        var host = await HostAsync();
        var trait = await PublishForeignAsync(host, implementable: true);
        await host.Records.CreateDraftAsync(Joiner(), "create");

        var unpinned = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "unpinned").AsTask());
        await host.Records.SaveDraftAsync("eam.asset-class", JoinerDocument(PinOf("sha256:" + new string('0', 64))), "1.0.0", 1, "stale");
        var stale = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 2, "stale-publish").AsTask());
        var diagnosed = await host.Records.DiagnoseAsync(Tenant, JoinerDocument());
        var pinned = await host.Records.PinReferencesAsync(Tenant, JoinerDocument());
        await host.Records.SaveDraftAsync("eam.asset-class", pinned with { Envelope = pinned.Envelope with { Requires = null } },
            "1.0.0", 2, "undeclared");
        var undeclared = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 3, "undeclared-publish").AsTask());
        await host.Records.SaveDraftAsync("eam.asset-class", pinned, "1.0.0", 3, "pinned");
        var publication = await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 4, "publish");

        Assert.Equal([("records.reference.pin_required", "/traits/0/pin")], Pairs(unpinned));
        Assert.Equal([("records.reference.pin_required", "/traits/0/pin")], diagnosed.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Equal([("records.reference.pin_stale", "/traits/0")], Pairs(stale));
        Assert.Equal([("records.reference.dependency_undeclared", "/traits/0")], Pairs(undeclared));
        Assert.Equal(PinOf(CatalogueFieldSource.DigestOf(trait)), pinned.Traits![0].Pin);
        Assert.Equal(DefinitionStatus.Published, publication.Revision.Status);
        // The signed body seals the pin: version, digest and the interface version of the allowing exposure.
        Assert.Contains($"\"pin\":{{\"definition_id\":\"eam.locatable\",\"digest\":\"{CatalogueFieldSource.DigestOf(trait)}\",\"interface_version\":1,\"package_id\":\"geo-core\",\"version\":\"1.0.0\"}}",
            publication.Revision.Document.BodyJson, StringComparison.Ordinal);
        // A pinned join is a Declared edge at the pinned version, as a pinned cross-package reference is.
        var edge = Assert.Single((await host.Catalogue.ReadDependenciesAsync(Tenant, CatalogueDefinitionType.Trait, "eam.locatable")).Dependents);
        Assert.Equal((DefinitionDependencyKind.Declared, "1.0.0", "traits"), (edge.Kind, edge.ToDefinitionId.Version, edge.EdgeReason));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_the_raw_store_refuses_a_join_pin_of_another_digest_version_or_interface_and_registers_nothing()
    {
        var host = await HostAsync();
        var pin = PinOf(CatalogueFieldSource.DigestOf(await PublishForeignAsync(host, implementable: true)));
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class");
        var refused = new List<(string Code, string Pointer)[]>();
        var expected = 0L;
        foreach (var stale in new[] { pin with { Digest = "sha256:" + new string('0', 64) }, pin with { Version = "1.1.0" }, pin with { InterfaceVersion = 2 } })
        {
            await host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.0",
                Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(JoinerDocument(stale)))), expected, "raw-" + expected);
            expected++;
            refused.Add(Pairs(await Assert.ThrowsAsync<DefinitionRefusalException>(
                () => host.Catalogue.PublishAsync(key, "1.0.0", expected, "raw-publish-" + expected).AsTask())));
        }
        var wrapper = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", expected, "wrapper-publish").AsTask());

        Assert.All(refused, pairs => Assert.Equal([("records.reference.pin_stale", "/traits/0")], pairs));
        Assert.Equal([("records.reference.pin_stale", "/traits/0")], Pairs(wrapper));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
        Assert.Empty(await Registered(host.Registry));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_install_matches_a_join_pin_against_any_requires_entry_and_refuses_none()
    {
        var host = await HostAsync(LocatableSource);
        var document = JoinerDocument(PinOf(ForeignDigest));
        var closure = Closure(Exposure(ForeignDigest, implementable: true));

        var undeclared = await host.Records.AdmitInstallAsync(Tenant,
            Entry(document with { Envelope = document.Envelope with { Requires = null } }), closure);
        var among = await host.Records.AdmitInstallAsync(Tenant,
            Entry(document with { Envelope = document.Envelope with { Requires = [new("geo-other@1"), new("geo-core@2"), new("geo-core@1")] } }), closure);

        Assert.Equal([("records.reference.dependency_undeclared", "/traits/0")], Pairs(undeclared));
        Assert.Empty(among.Refusals);
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_join_pin_missing_a_member_is_refused_at_that_member()
    {
        var host = await HostAsync();
        var pin = PinOf(ForeignDigest);

        foreach (var (partial, member) in new[]
        {
            (pin with { PackageId = null! }, "package_id"), (pin with { DefinitionId = null! }, "definition_id"),
            (pin with { Version = null! }, "version"), (pin with { Digest = null! }, "digest"),
        })
        {
            var preflight = await host.Records.PreflightAsync(Tenant, JoinerDocument(partial));
            Assert.Equal([("records.document_invalid", "/traits/0/pin/" + member)], preflight.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        }
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_install_re_resolves_the_join_from_the_pinned_closure_and_refuses_a_missing_or_changed_pin()
    {
        // This host's live catalogue holds no geo-core Trait at all: installation reads only what the pack was handed.
        var host = await HostAsync(LocatableSource);
        var pinned = Entry(JoinerDocument(PinOf(ForeignDigest)));

        var admitted = await host.Records.AdmitInstallAsync(Tenant, pinned, Closure(Exposure(ForeignDigest, implementable: true)));
        var missing = await host.Records.AdmitInstallAsync(Tenant, pinned, Closure());
        var newer = await host.Records.AdmitInstallAsync(Tenant, pinned,
            Closure(Exposure(ForeignDigest, implementable: true) with { Version = "1.1.0" }));
        var redigested = await host.Records.AdmitInstallAsync(Tenant, pinned,
            Closure(Exposure("sha256:" + new string('1', 64), implementable: true)));
        var withdrawn = await host.Records.AdmitInstallAsync(Tenant, pinned, Closure(Exposure(ForeignDigest, implementable: false)));
        var ambiguous = await host.Records.AdmitInstallAsync(Tenant, pinned,
            Closure(Exposure(ForeignDigest, implementable: true), Exposure(ForeignDigest, implementable: false)));
        var otherRevision = await host.Records.AdmitInstallAsync(Tenant,
            Entry(JoinerDocument(PinOf(ForeignDigest) with { Version = "1.1.0" })), Closure(Exposure(ForeignDigest, implementable: true)));
        var unpinned = await host.Records.AdmitInstallAsync(Tenant, Entry(JoinerDocument()), Closure(Exposure(ForeignDigest, implementable: true)));

        Assert.Empty(admitted.Refusals);
        Assert.Equal([("records.reference.closure_missing", "/traits/0/pin")], Pairs(missing));
        Assert.Equal([("records.reference.closure_changed", "/traits/0/pin")], Pairs(newer));
        Assert.Equal([("records.reference.closure_changed", "/traits/0/pin")], Pairs(redigested));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(withdrawn));
        Assert.Equal([("records.reference.closure_changed", "/traits/0/pin")], Pairs(ambiguous));
        Assert.Equal([("records.reference.pin_stale", "/traits/0")], Pairs(otherRevision));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(unpinned));
        Assert.Empty(await host.Catalogue.ListKeysAsync(Tenant, DefinitionKind.Records));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_same_package_join_needs_no_pin_and_refuses_one()
    {
        var host = await HostAsync(LocatableSource);
        var trait = await host.Traits.CreateDraftAsync(Locatable("1.0.0") with { Exposes = new(1) { Implementable = true } }, "trait");
        trait = await host.Traits.PublishAsync(Tenant, "eam.locatable", "1.0.0", 1, "trait-publish");
        var samePin = new RecordReferencePin("eam-core", "eam.locatable", "1.0.0", CatalogueFieldSource.DigestOf(trait), 1);

        var pinned = await host.Records.PinReferencesAsync(Tenant, MemberDocument(Narrow));
        await host.Records.CreateDraftAsync(Member("Asset Class", Narrow) with { Traits = [new("eam.locatable", "1.0.0", [new("site", "site")]) { Pin = samePin }] }, "create");
        var unexpected = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "pinned-publish").AsTask());
        var shipped = new RecordsInstallClosure([new(DefinitionKind.Records, "eam.asset-class"), new(DefinitionKind.Traits, "eam.locatable")], []);
        var installed = await host.Records.AdmitInstallAsync(Tenant, Entry(MemberDocument(Narrow)), shipped);
        var installPinned = await host.Records.AdmitInstallAsync(Tenant,
            Entry(MemberDocument(Narrow) with { Traits = [new("eam.locatable", "1.0.0", [new("site", "site")]) { Pin = samePin }] }), shipped);

        Assert.Null(pinned.Traits![0].Pin);
        Assert.Equal([("records.reference.pin_unexpected", "/traits/0/pin")], Pairs(unexpected));
        Assert.Empty(installed.Refusals);
        Assert.Equal([("records.reference.pin_unexpected", "/traits/0/pin")], Pairs(installPinned));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_join_pin_resolves_only_in_the_joining_types_own_tenant()
    {
        var host = await HostAsync();
        var other = await PublishForeignAsync(host, implementable: true, "tenant-b");

        var pinned = await host.Records.PinReferencesAsync(Tenant, JoinerDocument());
        var forged = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.CreateDraftAsync(Joiner(PinOf(CatalogueFieldSource.DigestOf(other))), "create").AsTask());
        var raw = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Catalogue.SaveDraftAsync(
            new(RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class"), "1.0.0", "1.0.0",
                Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(JoinerDocument(PinOf(CatalogueFieldSource.DigestOf(other)))))),
            0, "raw").AsTask());

        Assert.Null(pinned.Traits![0].Pin);
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(forged));
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(raw));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_publication_refuses_a_join_pin_of_another_interface_package_or_id()
    {
        var host = await HostAsync();
        var pin = PinOf(CatalogueFieldSource.DigestOf(await PublishForeignAsync(host, implementable: true)));
        await host.Records.CreateDraftAsync(Joiner(pin) with { Requires = [new("geo-core@2")] }, "create");

        var incompatible = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "incompatible").AsTask());
        await host.Records.SaveDraftAsync("eam.asset-class", JoinerDocument(pin with { PackageId = "geo-other" }), "1.0.0", 1, "package");
        var package = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 2, "package-publish").AsTask());
        await host.Records.SaveDraftAsync("eam.asset-class", JoinerDocument(pin with { DefinitionId = "eam.other" }), "1.0.0", 2, "id");
        var id = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 3, "id-publish").AsTask());

        Assert.Equal([("records.reference.interface_incompatible", "/traits/0")], Pairs(incompatible));
        // As for a reference pin: a named package that is not required, or an id the package does not expose, refuses.
        Assert.Equal([("records.reference.dependency_undeclared", "/traits/0"), ("records.reference.not_exposed", "/traits/0")], Pairs(package));
        Assert.Equal([("records.reference.not_exposed", "/traits/0")], Pairs(id));
        Assert.Null(await host.Records.GetPublishedHeadAsync(Tenant, "eam.asset-class"));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_join_of_a_non_allowing_revision_is_refused_whatever_later_revision_its_pin_names()
    {
        var host = await HostAsync();
        await PublishForeignAsync(host, implementable: false);
        await host.Traits.SaveDraftAsync("eam.locatable", new(new(Tenant, "eam", Contract, "geo-core") { Exposes = new(1) { Implementable = true } },
            "Locatable", "eam.locatable", [Site]), "2.0.0", 2, "trait-v2");
        var allowing = await host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", 3, "trait-v2-publish");
        // The joiner declares 1.0.0, which does not allow outside implementation, under a pin of the allowing 2.0.0.
        var pin = PinOf(CatalogueFieldSource.DigestOf(allowing)) with { Version = "2.0.0" };
        await host.Records.CreateDraftAsync(Joiner(pin), "create");

        var published = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish").AsTask());
        var preview = await host.Records.PreflightAsync(Tenant, JoinerDocument(pin));

        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(published));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], preview.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_later_withdrawal_does_not_revoke_a_join_pinned_to_the_earlier_allowing_revision()
    {
        var host = await HostAsync(LocatableSource);
        var allowing = await PublishForeignAsync(host, implementable: true);
        var pin = PinOf(CatalogueFieldSource.DigestOf(allowing));
        await host.Traits.SaveDraftAsync("eam.locatable", new(new(Tenant, "eam", Contract, "geo-core") { Exposes = new(1) },
            "Locatable", "eam.locatable", [Site]), "2.0.0", 2, "trait-v2");
        await host.Traits.PublishAsync(Tenant, "eam.locatable", "2.0.0", 3, "trait-v2-publish");
        await host.Records.CreateDraftAsync(Joiner(pin), "create");

        var publication = await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "publish");
        var install = await host.Records.AdmitInstallAsync(Tenant, Entry(JoinerDocument(pin)),
            Closure(Exposure(pin.Digest, implementable: true)));

        Assert.Equal(DefinitionStatus.Published, publication.Revision.Status);
        Assert.Empty(install.Refusals);
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    [Trait("Holds", "records-ck-41")]
    public async Task records_ck_45_install_never_reads_the_live_catalogue_even_when_it_holds_the_implementable_trait()
    {
        var host = await HostAsync(LocatableSource);
        var digest = CatalogueFieldSource.DigestOf(await PublishForeignAsync(host, implementable: true));
        var pinned = Entry(JoinerDocument(PinOf(digest)));

        var missing = await host.Records.AdmitInstallAsync(Tenant, pinned, Closure());
        var withdrawn = await host.Records.AdmitInstallAsync(Tenant, pinned, Closure(Exposure(digest, implementable: false)));

        Assert.Equal([("records.reference.closure_missing", "/traits/0/pin")], Pairs(missing));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(withdrawn));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_bind_rechecks_a_joins_permission_but_never_its_pin()
    {
        // The bound store answers the joined Trait at its pinned version with another digest, as an installing node's own
        // copy of the producer's Trait does (its envelope names that node's tenant), and then without its declaration.
        Func<DefinitionRevision, DefinitionRevision> answer = revision => revision;
        var host = await HostAsync(wrapRecords: store => new AnsweringTraits(store, revision => answer(revision)));
        var pin = PinOf(CatalogueFieldSource.DigestOf(await PublishForeignAsync(host, implementable: true)));
        var key = RecordTypeDefinitionStore.KeyOf(Tenant, "eam.asset-class");
        await host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.0",
            Encoding.UTF8.GetString(RecordTypeDefinitionJson.SerializeCanonical(JoinerDocument(pin)))), 0, "raw");
        await host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-publish");

        answer = revision => revision with { Digest = new string('f', 64) };
        var head = await host.Records.ResolvePublishedSchemaAsync(Tenant, "eam.asset-class");
        var exact = await host.Records.ResolvePublishedSchemaAsync(Tenant, "eam.asset-class", "1.0.0");
        var republished = await host.Records.PreflightAsync(Tenant, JoinerDocument(pin));
        answer = revision => revision with
        {
            Document = revision.Document with { BodyJson = revision.Document.BodyJson.Replace("\"implementable\":true,", "", StringComparison.Ordinal) },
        };
        var withdrawn = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => host.Records.ResolvePublishedSchemaAsync(Tenant, "eam.asset-class").AsTask());

        Assert.NotNull(head);
        Assert.NotNull(exact);
        // A real publication still seals the pin against the live revision.
        Assert.Equal([("records.reference.pin_stale", "/traits/0")], republished.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Equal([("records.trait.cross_package_join", "/traits/0")], Pairs(withdrawn));
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task records_ck_45_a_trait_whose_label_differs_from_its_version_id_does_not_resolve()
    {
        var host = await HostAsync();
        var key = TraitDefinitionStore.KeyOf(Tenant, "eam.locatable");
        var body = Encoding.UTF8.GetString(RecordsJson.SerializeCanonical<TraitDocument>(new(new(Tenant, "eam", Contract, "geo-core")
            { Exposes = new(1) { Implementable = true } }, "Locatable", "eam.locatable", [Site])));
        await host.Catalogue.SaveDraftAsync(new(key, "1.0.0", "1.0.1", body), 0, "raw");
        var relabelled = await host.Catalogue.PublishAsync(key, "1.0.0", 1, "raw-publish");

        var pinned = await host.Records.PinReferencesAsync(Tenant, JoinerDocument());
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() => host.Records.CreateDraftAsync(Joiner(), "create").AsTask());

        Assert.Null(new StoredTraitSource(Tenant, _ => relabelled).Resolve("eam.locatable", "1.0.0"));
        Assert.Null(pinned.Traits![0].Pin);
        Assert.Equal([("records.trait.version_unresolved", "/traits/0")], Pairs(refused));
    }

    private const string ForeignDigest = "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    // The composed source an installing host would hand the compiler for the pack's Traits; the trait-pack-transport slice owns it.
    private static readonly IRecordTraitSource LocatableSource = new FixedTraitSource(new("eam.locatable", "1.0.0", [Site]));

    private static async Task<DefinitionRevision> PublishForeignAsync(TraitHost host, bool implementable, string tenant = Tenant)
    {
        await host.Traits.CreateDraftAsync(Locatable("1.0.0") with
        {
            Tenant = tenant, PackageId = "geo-core", Exposes = new(1) { Implementable = implementable },
        }, "trait-" + tenant);
        return await host.Traits.PublishAsync(tenant, "eam.locatable", "1.0.0", 1, "trait-publish-" + tenant);
    }

    private static RecordReferencePin PinOf(string digest) => new("geo-core", "eam.locatable", "1.0.0", digest, 1);

    private static NewRecordType Joiner(RecordReferencePin? pin = null)
    {
        var member = Member("Asset Class", Narrow);
        return member with { Requires = [new("geo-core@1")], Traits = [member.Traits![0] with { Pin = pin }] };
    }

    private static RecordTypeDocument JoinerDocument(RecordReferencePin? pin = null)
    {
        var member = MemberDocument(Narrow);
        return member with
        {
            Envelope = member.Envelope with { Requires = [new("geo-core@1")] },
            Traits = [member.Traits![0] with { Pin = pin }],
        };
    }

    private static RecordTypeDefinitionPackageEntry Entry(RecordTypeDocument document)
        => new("eam.asset-class", "1.0.0", PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(document)));

    private static PinnedExposure Exposure(string digest, bool implementable)
        => new("geo-core", DefinitionKind.Traits, "eam.locatable", "1.0.0", digest, 1) { Implementable = implementable };

    private static RecordsInstallClosure Closure(params PinnedExposure[] exposures)
        => new([new(DefinitionKind.Records, "eam.asset-class")], exposures);

    private static (string Code, string Pointer)[] Pairs(RecordTypeInstallReport report)
        => report.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)).ToArray();

    private sealed class FixedTraitSource(TraitDefinition trait) : IRecordTraitSource
    {
        public TraitDefinition? Resolve(string traitId, string version)
            => traitId == trait.TraitId && version == trait.Version ? trait : null;
    }

    // Answers every published Trait read through answer; every other call goes to the inner store unchanged.
    private sealed class AnsweringTraits(IVersionedDefinitionStore inner, Func<DefinitionRevision, DefinitionRevision> answer) : IVersionedDefinitionStore
    {
        public ValueTask<IReadOnlyList<DefinitionKey>> ListKeysAsync(string tenant, DefinitionKind kind, CancellationToken cancellationToken = default)
            => inner.ListKeysAsync(tenant, kind, cancellationToken);

        public ValueTask<DefinitionRevision> SaveDraftAsync(DefinitionDocument document, long expectedRevision, string requestId, CancellationToken cancellationToken = default)
            => inner.SaveDraftAsync(document, expectedRevision, requestId, cancellationToken);

        public ValueTask<DefinitionRevision> PublishAsync(DefinitionKey key, string versionId, long expectedRevision, string requestId, CancellationToken cancellationToken = default)
            => inner.PublishAsync(key, versionId, expectedRevision, requestId, cancellationToken);

        public ValueTask<DefinitionRevision> PublishAsync(DefinitionKey key, string versionId, long expectedRevision,
            string requestId, IReadOnlyList<DefinitionPublishedHeadCondition> conditions, CancellationToken cancellationToken = default)
            => inner.PublishAsync(key, versionId, expectedRevision, requestId, conditions, cancellationToken);

        public ValueTask<DefinitionRevision?> GetPublicationReplayAsync(DefinitionKey key, string versionId, long expectedRevision,
            string requestId, CancellationToken cancellationToken = default)
            => inner.GetPublicationReplayAsync(key, versionId, expectedRevision, requestId, cancellationToken);

        public ValueTask<DefinitionRevision> RestoreAsDraftAsync(DefinitionKey key, string sourceVersionId, string draftVersionId, string draftVersion, long expectedRevision, string requestId, CancellationToken cancellationToken = default)
            => inner.RestoreAsDraftAsync(key, sourceVersionId, draftVersionId, draftVersion, expectedRevision, requestId, cancellationToken);

        public ValueTask<IReadOnlyList<DefinitionRevision>> ListHistoryAsync(DefinitionKey key, CancellationToken cancellationToken = default)
            => inner.ListHistoryAsync(key, cancellationToken);

        public ValueTask<DefinitionRevision?> GetPublishedHeadAsync(DefinitionKey key, CancellationToken cancellationToken = default)
            => inner.GetPublishedHeadAsync(key, cancellationToken);

        public async ValueTask<DefinitionRevision?> ResolvePublishedAsync(DefinitionBinding binding, CancellationToken cancellationToken = default)
        {
            var revision = await inner.ResolvePublishedAsync(binding, cancellationToken).ConfigureAwait(false);
            return revision is not null && binding.Key.Kind == DefinitionKind.Traits ? answer(revision) : revision;
        }
    }

    [Fact]
    [Trait("Holds", "records-ck-45")]
    public async Task the_store_refuses_taxonomy_as_a_catalogue_admission_and_records_beside_traits_outside_its_catalogue_admission()
    {
        DefinitionAdmission plain = (_, _) => [];
        DefinitionCatalogueAdmission reading = (_, _, _) => [];

        var taxonomy = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission>(), null, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Taxonomy] = reading }));
        var besidePlainTraits = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = plain, [DefinitionKind.Traits] = plain }));
        var besideReadingTraits = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = plain }, null, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Traits] = reading }));
        var comparedBesideTraits = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Traits] = plain }, null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Records] = (_, _, _) => [] }));

        Assert.Equal([("definition.registry_unknown", "/predecessors")], Pairs(taxonomy));
        Assert.Equal([("definition.registry_unknown", "/catalogueAdmissions")], Pairs(besidePlainTraits));
        Assert.Equal([("definition.registry_unknown", "/catalogueAdmissions")], Pairs(besideReadingTraits));
        Assert.Equal([("definition.registry_unknown", "/catalogueAdmissions")], Pairs(comparedBesideTraits));
        // Without Traits, Records may stay a plain admission.
        Assert.Empty(await new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Records] = plain }).ListKeysAsync(Tenant, DefinitionKind.Records));
    }

    private static NewTrait Locatable(string version) => new(Tenant, "eam", "Locatable", version, Contract, [Site], "eam-core");

    private static async Task PublishLocatableAsync(TraitHost host, string version = "1.0.0")
    {
        await host.Traits.CreateDraftAsync(Locatable(version), "trait-" + version);
        await host.Traits.PublishAsync(Tenant, "eam.locatable", version, 1, "trait-publish-" + version);
    }

    // A required single-valued text field, the binding's floor of DES-0015 records-ck-39.
    private static readonly FieldConstraintDefinition Narrow = new(true, 1, 1, [], null);

    private static FieldDefinition SiteField(FieldConstraintDefinition constraints)
        => new("site", "Site", new(new("text", "1.0.0", new Dictionary<string, string>()), constraints));

    private static NewRecordType Member(string name, FieldConstraintDefinition site)
    {
        var type = AssetClass("1.0.0");
        return type with { Name = name, Fields = [.. type.Fields, SiteField(site)], Traits = [new("eam.locatable", "1.0.0", [new("site", "site")])] };
    }

    private static RecordTypeDocument MemberDocument(FieldConstraintDefinition site)
    {
        var type = Member("Asset Class", site);
        return new(new(Tenant, "eam", Contract, "eam-core"), type.Name, "eam.asset-class", type.Fields, type.Traits,
            ClassId: "eam.equipment", RecordClass: RecordClass.Master);
    }

    private static (string Code, string DefinitionId, string Members)[] TraitFindings(IReadOnlyList<RecordsHealthFinding> findings)
        => findings.Where(finding => finding.Code == "records.trait.membership_degenerate")
            .Select(finding => (finding.Code, finding.DefinitionId, string.Join(",", finding.Members))).ToArray();

    private sealed record TraitHost(InMemoryVersionedDefinitionStore Catalogue, RecordTypeDefinitionStore Records,
        TraitDefinitionStore Traits, InMemorySchemaRegistry Registry);

    private static async Task<TraitHost> HostAsync(IRecordTraitSource? composed = null,
        Func<IVersionedDefinitionStore, IVersionedDefinitionStore>? wrapRecords = null)
    {
        var kinds = RecordWriteFieldRuntimeTests.FixtureKinds();
        var compiler = new RecordTypeSchemaCompiler(new RecordsIntentValidator(composed), kinds, new SharedValueDomainAdmission(),
            RecordWriteFieldRuntimeTests.FixtureDomains(TimeProvider.System));
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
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
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Records] = RecordTypeDefinitionStore.CatalogueAdmission(Window) });
        var classes = new ClassDefinitionStore(catalogue);
        await classes.CreateDraftAsync(new(Tenant, "eam", "Equipment", "1.0.0", Contract, "eam-core"), "equipment");
        await classes.PublishAsync(Tenant, "eam.equipment", "1.0.0", 1, "equipment-publish");
        return new(catalogue, new RecordTypeDefinitionStore(wrapRecords?.Invoke(catalogue) ?? catalogue, compiler, new RecordFieldDefaults(kinds), registry, Window, Scope,
            CreationRoles), new TraitDefinitionStore(catalogue), registry);
    }

    private static (string Code, string Pointer)[] Pairs(DefinitionRefusalException refused)
        => refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)).ToArray();

    private static async Task<List<Schema>> Registered(InMemorySchemaRegistry registry)
    {
        var schemas = new List<Schema>();
        await foreach (var schema in registry.ListAsync()) schemas.Add(schema);
        return schemas;
    }
}
