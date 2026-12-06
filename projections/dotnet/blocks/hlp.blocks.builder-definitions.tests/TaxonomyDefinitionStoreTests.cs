using System.Text;
using System.Text.Json;
using Harborline.Blocks.BuilderDefinitions.DependencyInjection;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.Taxonomy;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-493 S7 (DES-0024). Taxonomy lives in the shared versioned-definition store under
/// <see cref="DefinitionKind.Taxonomy"/>, with the foundation's structural admission bound as its
/// validator, and consumers resolve it only at a pinned version.
/// </summary>
public sealed class TaxonomyDefinitionStoreTests
{
    private const string Tenant = "tenant-a";
    private static readonly TaxonomyDefinitionId Id = new("acme", "health", "icd");
    private static readonly TaxonomyDefinitionId HarborlineId = new("harborline", "geo", "iso3166");
    private static readonly DefinitionKey Key = TaxonomyDefinitionStore.KeyOf(Tenant, Id);

    [Fact]
    [Trait("Holds", "taxonomy-eng-1")]
    [Trait("Holds", "taxonomy-ck-3")]
    public async Task published_version_is_immutable_and_an_unpinned_authoritative_reference_is_unresolvable()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Definition("1.0.0"), 0, "draft-1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "publish-1");

        var overwrite = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(Definition("1.0.0", display: "Edited"), 2, "edit").AsTask());
        Assert.Contains(overwrite.Refusals, refusal => refusal.Code == "definition.version_immutable" && refusal.Pointer == "/versionId");
        var resolved = Assert.IsType<ResolvedTaxonomyDefinition>(await taxonomy.ResolveAsync(new(Tenant, Id, "1.0.0")));
        Assert.Equal("Display root", Assert.Single(resolved.Definition.Nodes).Display);
        Assert.Equal(TaxonomyDefinitionJson.SerializeCanonical(Definition("1.0.0")), TaxonomyDefinitionJson.SerializeCanonical(resolved.Definition));
        Assert.Single(await catalogue.ListHistoryAsync(Key), revision => revision.Status == DefinitionStatus.Published);

        // An Authoritative scheme is never tenant-authored, so the shared store cannot hold one as a draft.
        var authoritative = Definition("1.0.0", id: HarborlineId) with { Governance = TaxonomyGovernanceRegime.Authoritative, Owner = TaxonomyDefinitionAdmission.HarborlineActorId };
        var authored = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(authoritative, 0, "authoritative").AsTask());
        Assert.Contains(authored.Refusals, refusal => refusal.Code == "definition.governance_not_authorable" && refusal.Pointer == "/governance");
        Assert.Empty(await catalogue.ListHistoryAsync(TaxonomyDefinitionStore.KeyOf(Tenant, HarborlineId)));

        // A reference that names no exact version (absent, blank, a label or a range) never resolves to a head.
        foreach (var unpinned in new[] { null, "", " ", "latest", "1", "1.0", "^1.0.0", "1.x.0" })
        {
            var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
                () => taxonomy.ResolveAsync(new(Tenant, HarborlineId, unpinned!)).AsTask());
            Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
            Assert.Equal([("definition.reference_unpinned", "/version")], refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
            await Assert.ThrowsAsync<DefinitionRefusalException>(() => taxonomy.ResolveAsync(new(Tenant, Id, unpinned!)).AsTask());
        }
    }

    [Fact]
    [Trait("Holds", "taxonomy-eng-1")]
    [Trait("Holds", "taxonomy-ck-1")]
    [Trait("Holds", "taxonomy-ck-3")]
    public async Task a_pinned_version_resolves_exactly_and_a_missing_or_draft_version_refuses()
    {
        var (_, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Definition("1.0.0"), 0, "d1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "p1");
        // A renamed display appends to the predecessor's history, which the store now compares (taxonomy-eng-14).
        TaxonomyNode[] renamed = [new("root", "Newer", "Description root", TaxonomyNodeStatus.Active,
            [new("Display root", "Description root", DateTimeOffset.UnixEpoch), new("Newer", "Description root", DateTimeOffset.UnixEpoch.AddDays(1))])];
        await taxonomy.SaveDraftAsync(Definition("1.1.0") with { Nodes = renamed }, 2, "d2");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.1.0"), 3, "p2");
        await taxonomy.SaveDraftAsync(Definition("2.0.0") with { Nodes = renamed }, 4, "d3");

        var pinned = Assert.IsType<ResolvedTaxonomyDefinition>(await taxonomy.ResolveAsync(new(Tenant, Id, "1.0.0")));
        Assert.Equal("1.0.0", pinned.Definition.Version);
        Assert.Equal("Display root", pinned.Definition.Nodes[0].Display);
        var newer = Assert.IsType<ResolvedTaxonomyDefinition>(await taxonomy.ResolveAsync(new(Tenant, Id, "1.1.0")));
        Assert.Equal("Newer", newer.Definition.Nodes[0].Display);

        foreach (var missing in new TaxonomyDefinitionCoordinates[]
        {
            new(Tenant, Id, "2.0.0"),       // a draft is never production-resolvable
            new(Tenant, Id, "3.0.0"),       // never saved
            new("tenant-b", Id, "1.0.0"),   // another tenant's namespace
            new(Tenant, new("acme", "health", "other"), "1.0.0"),
        })
            Assert.Equal(new TaxonomyDefinitionNotFound(missing), await taxonomy.ResolveAsync(missing));
    }

    [Fact]
    [Trait("Holds", "taxonomy-ck-22")]
    public async Task publish_refuses_an_empty_or_envelope_less_scheme_and_publishes_nothing()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Definition("1.0.0") with { Nodes = [] }, 0, "empty");
        var empty = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "publish-empty").AsTask());
        Assert.Contains(empty.Refusals, refusal => refusal.Code == "definition.no_terms" && refusal.Pointer == "/nodes");

        await taxonomy.SaveDraftAsync(Definition("1.0.0") with { Envelope = null }, 1, "envelope-less");
        var bare = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 2, "publish-bare").AsTask());
        Assert.Contains(bare.Refusals, refusal => refusal.Code == "definition.envelope_required" && refusal.Pointer == "/envelope");
        Assert.Null(await catalogue.GetPublishedHeadAsync(Key));
        Assert.Equal(new TaxonomyDefinitionNotFound(new(Tenant, Id, "1.0.0")), await taxonomy.ResolveAsync(new(Tenant, Id, "1.0.0")));

        await taxonomy.SaveDraftAsync(Definition("1.0.0"), 2, "corrected");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 3, "publish-corrected");
        Assert.IsType<ResolvedTaxonomyDefinition>(await taxonomy.ResolveAsync(new(Tenant, Id, "1.0.0")));
    }

    [Theory]
    [InlineData("tenant-b", "acme.health.icd", "1.0.0", "/tenant")]
    [InlineData(Tenant, "acme.health.other", "1.0.0", "/definition_id")]
    [InlineData(Tenant, "not-a-taxonomy-id", "1.0.0", "/definition_id")]
    [InlineData(Tenant, "acme.health.icd", "1.0.1", "/version")]
    [Trait("Holds", "taxonomy-auth-11")]
    [Trait("Holds", "taxonomy-ck-21")]
    public async Task publish_refuses_catalogue_coordinates_that_disagree_with_the_body(
        string tenant, string definitionId, string version, string pointer)
    {
        var (catalogue, _) = Store();
        var key = new DefinitionKey(tenant, DefinitionKind.Taxonomy, definitionId);
        await catalogue.SaveDraftAsync(new(key, version, version, Body(Definition("1.0.0"))), 0, "draft");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => catalogue.PublishAsync(key, version, 1, "publish").AsTask());

        Assert.Contains(refused.Refusals, refusal => refusal.Code == "definition.catalogue_mismatch" && refusal.Pointer == pointer);
        Assert.Null(await catalogue.GetPublishedHeadAsync(key));
    }

    [Fact]
    public async Task a_body_that_is_not_a_taxonomy_refuses_at_author_with_the_members_code()
    {
        var (catalogue, _) = Store();
        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => catalogue.SaveDraftAsync(new(Key, "1.0.0", "1.0.0", "[]"), 0, "array").AsTask());
        Assert.Equal(DefinitionAdmissionPhase.Author, refused.Stage);
        Assert.Equal([("definition.settings_not_object", "/")], refused.Refusals.Select(refusal => (refusal.Code, refusal.Pointer)));
        Assert.Empty(await catalogue.ListHistoryAsync(Key));
    }

    [Fact]
    public void Taxonomy_is_its_own_catalogue_namespace_and_the_key_is_the_dotted_id()
    {
        Assert.Equal(14, (int)DefinitionKind.Taxonomy);
        Assert.Equal(new DefinitionKey(Tenant, DefinitionKind.Taxonomy, "acme.health.icd"), Key);
    }

    [Fact]
    public void Arguments_are_checked_rather_than_admitting_without_a_window_or_store()
    {
        Assert.Equal("window", Assert.Throws<ArgumentNullException>(() => TaxonomyDefinitionStore.Admission(null!)).ParamName);
        Assert.Equal("store", Assert.Throws<ArgumentNullException>(() => new TaxonomyDefinitionStore(null!)).ParamName);
        Assert.Equal("id", Assert.Throws<ArgumentNullException>(() => TaxonomyDefinitionStore.KeyOf(Tenant, null!)).ParamName);
        var (_, taxonomy) = Store();
        Assert.Equal("definition", Assert.Throws<ArgumentNullException>(() => taxonomy.SaveDraftAsync(null!, 0, "r")).ParamName);
        Assert.Equal("coordinates", Assert.Throws<ArgumentNullException>(() => taxonomy.PublishAsync(null!, 0, "r")).ParamName);
        Assert.Equal("coordinates", Assert.Throws<ArgumentNullException>(() => taxonomy.ResolveAsync(null!)).ParamName);
    }

    [Fact]
    public async Task Di_registers_one_taxonomy_store_over_the_hosts_shared_store()
    {
        var shared = Catalogue();
        var services = new ServiceCollection()
            .AddSingleton<IVersionedDefinitionStore>(shared)
            .AddTaxonomyDefinitionStore()
            .AddTaxonomyDefinitionStore();
        Assert.Single(services, descriptor => descriptor.ServiceType == typeof(TaxonomyDefinitionStore));
        using var provider = services.BuildServiceProvider();

        var taxonomy = provider.GetRequiredService<TaxonomyDefinitionStore>();
        Assert.Same(taxonomy, provider.GetRequiredService<TaxonomyDefinitionStore>());
        await taxonomy.SaveDraftAsync(Definition("1.0.0"), 0, "draft");
        Assert.Single(await shared.ListHistoryAsync(Key));
        Assert.Equal("services", Assert.Throws<ArgumentNullException>(() => TaxonomyDefinitionStoreServiceCollectionExtensions.AddTaxonomyDefinitionStore(null!)).ParamName);
    }

    [Fact]
    public async Task A_published_body_that_disagrees_with_its_pin_is_surfaced_not_served()
    {
        var taxonomy = new TaxonomyDefinitionStore(new OneRevisionStore(Body(Definition("1.1.0"))));
        var corrupt = await Assert.ThrowsAsync<JsonException>(() => taxonomy.ResolveAsync(new(Tenant, Id, "1.0.0")).AsTask());
        Assert.Equal("The published taxonomy body disagrees with its catalogue coordinates.", corrupt.Message);
        Assert.IsType<ResolvedTaxonomyDefinition>(await new TaxonomyDefinitionStore(new OneRevisionStore(Body(Definition("1.0.0"))))
            .ResolveAsync(new(Tenant, Id, "1.0.0")));
    }

    [Fact(DisplayName = "taxonomy-eng-18: save and publish admit against the published predecessor, through the wrapper and the shared store alike")]
    [Trait("Holds", "taxonomy-eng-18")]
    [Trait("Holds", "taxonomy-auth-15")]
    public async Task taxonomy_eng_18_save_and_publish_admit_against_the_published_predecessor_through_either_entry()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Scheme("1.0.0", Node("root"), Node("a")), 0, "d1");
        // Drafts are not predecessors, and the first version has none: a draft that drops "a" is admitted beside draft 1.0.0.
        await taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root")), 1, "d2");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 2, "p1");

        // Publish re-admits at the current revision, so 1.0.0, published after the draft was saved, is not missed.
        var wrapped = await Assert.ThrowsAsync<DefinitionRefusalException>(() => taxonomy.PublishAsync(new(Tenant, Id, "2.0.0"), 3, "p2").AsTask());
        var direct = await Assert.ThrowsAsync<DefinitionRefusalException>(() => catalogue.PublishAsync(Key, "2.0.0", 3, "p2-direct").AsTask());
        foreach (var refused in new[] { wrapped, direct })
        {
            Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
            Assert.Equal([new DefinitionRefusal("definition.concept_deleted", "/previous/nodes/1/code")], refused.Refusals);
        }

        var savedWrapped = await Assert.ThrowsAsync<DefinitionRefusalException>(() => taxonomy.SaveDraftAsync(Scheme("2.1.0", Node("root")), 3, "d3").AsTask());
        var savedDirect = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => catalogue.SaveDraftAsync(new(Key, "2.1.0", "2.1.0", Body(Scheme("2.1.0", Node("root")))), 3, "d3-direct").AsTask());
        foreach (var refused in new[] { savedWrapped, savedDirect })
        {
            Assert.Equal(DefinitionAdmissionPhase.Author, refused.Stage);
            Assert.Equal([new DefinitionRefusal("definition.concept_deleted", "/previous/nodes/1/code")], refused.Refusals);
        }

        Assert.Equal(3, (await catalogue.ListHistoryAsync(Key)).Count);
        Assert.Equal("1.0.0", (await catalogue.GetPublishedHeadAsync(Key))!.Document.Version);
        Assert.Null(await catalogue.ResolvePublishedAsync(new(Key, "2.0.0")));
    }

    [Fact(DisplayName = "taxonomy-eng-18: the predecessor is the highest published version below the one admitted, not the head and not a draft")]
    [Trait("Holds", "taxonomy-eng-18")]
    [Trait("Holds", "taxonomy-auth-17")]
    public async Task taxonomy_eng_18_the_predecessor_is_the_highest_published_version_below_the_candidate()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Scheme("1.0.0", Node("root"), Node("a")), 0, "d1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "p1");
        await taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root"), Node("a", TaxonomyNodeStatus.Tombstoned)), 2, "d2");
        await taxonomy.PublishAsync(new(Tenant, Id, "2.0.0"), 3, "p2");
        await taxonomy.SaveDraftAsync(Scheme("2.5.0", Node("root"), Node("a", TaxonomyNodeStatus.Tombstoned), Node("b")), 4, "d25");

        // Against 2.0.0 (not 1.0.0, which still holds "a" Active), "a" coming back Active is a reactivation.
        var above = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(Scheme("3.0.0", Node("root"), Node("a")), 5, "d3").AsTask());
        Assert.Equal([new DefinitionRefusal("definition.tombstone_reactivated", "/nodes/1/status")], above.Refusals);
        // Draft 2.5.0 is not a predecessor of 3.0.0: dropping its "b" is admitted.
        await taxonomy.SaveDraftAsync(Scheme("3.0.0", Node("root"), Node("a", TaxonomyNodeStatus.Tombstoned)), 5, "d3b");

        // Against 1.0.0 (not the head 2.0.0), "a" Active is no reactivation, and 2.0.0's tombstone of it is a legal successor.
        await taxonomy.SaveDraftAsync(Scheme("1.5.0", Node("root"), Node("a")), 6, "d15");
        var older = await taxonomy.PublishAsync(new(Tenant, Id, "1.5.0"), 7, "p15");
        Assert.Equal(DefinitionStatus.Published, older.Status);
        Assert.Equal("2.0.0", (await catalogue.GetPublishedHeadAsync(Key))!.Document.Version);
    }

    [Fact(DisplayName = "taxonomy-eng-14: an older arrival is refused when its published successor, compared with it, would not be admitted")]
    [Trait("Holds", "taxonomy-eng-14")]
    [Trait("Holds", "taxonomy-auth-17")]
    public async Task taxonomy_eng_14_an_older_arrival_that_would_invalidate_its_successor_is_refused()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Scheme("1.0.0", Node("root"), Node("a")), 0, "d1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "p1");
        await taxonomy.SaveDraftAsync(Scheme("3.0.0", Node("root"), Node("a")), 2, "d3");
        await taxonomy.PublishAsync(new(Tenant, Id, "3.0.0"), 3, "p3");
        // Against 1.0.0, tombstoning "a" is admitted as a draft; only publishing makes it 3.0.0's predecessor.
        await taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root"), Node("a", TaxonomyNodeStatus.Tombstoned)), 4, "d2");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(() => taxonomy.PublishAsync(new(Tenant, Id, "2.0.0"), 5, "p2").AsTask());
        Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
        // The pointer is admission's, into the successor's body, which Target names by its immutable version id.
        Assert.Equal([new DefinitionRefusal("definition.tombstone_reactivated", "/nodes/1/status", "3.0.0")], refused.Refusals);
        Assert.Equal(5, (await catalogue.ListHistoryAsync(Key)).Count);
        Assert.Null(await catalogue.ResolvePublishedAsync(new(Key, "2.0.0")));
        Assert.Equal("3.0.0", (await catalogue.GetPublishedHeadAsync(Key))!.Document.Version);

        // A successor that drops nothing the arrival holds and revives none of its tombstones admits it.
        await taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root"), Node("a")), 5, "d2b");
        Assert.Equal(DefinitionStatus.Published, (await taxonomy.PublishAsync(new(Tenant, Id, "2.0.0"), 6, "p2b")).Status);

        // An arrival holding a code its successor lacks is refused at the successor's view of the arrival.
        await taxonomy.SaveDraftAsync(Scheme("2.5.0", Node("root"), Node("a"), Node("b")), 7, "d25");
        var dropped = await Assert.ThrowsAsync<DefinitionRefusalException>(() => taxonomy.PublishAsync(new(Tenant, Id, "2.5.0"), 8, "p25").AsTask());
        Assert.Equal([new DefinitionRefusal("definition.concept_deleted", "/previous/nodes/2/code", "3.0.0")], dropped.Refusals);
    }

    [Theory(DisplayName = "taxonomy-auth-15: dropping an Active or Tombstoned code on the store write path refuses and writes nothing")]
    [InlineData(TaxonomyNodeStatus.Active)]
    [InlineData(TaxonomyNodeStatus.Tombstoned)]
    [Trait("Holds", "taxonomy-auth-15")]
    public async Task taxonomy_auth_15_dropping_a_code_refuses_concept_deleted_and_writes_nothing(TaxonomyNodeStatus status)
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Scheme("1.0.0", Node("root"), Node("a", status)), 0, "d1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "p1");
        var before = await catalogue.ListHistoryAsync(Key);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(Scheme("1.1.0", Node("root")), 2, "drop").AsTask());

        Assert.Equal(DefinitionAdmissionPhase.Author, refused.Stage);
        Assert.Equal([new DefinitionRefusal("definition.concept_deleted", "/previous/nodes/1/code")], refused.Refusals);
        Assert.Equal(before, await catalogue.ListHistoryAsync(Key));
        // The refused request identity was not recorded, so it can carry the corrected version.
        await taxonomy.SaveDraftAsync(Scheme("1.1.0", Node("root"), Node("a", TaxonomyNodeStatus.Tombstoned)), 2, "drop");
    }

    [Fact(DisplayName = "taxonomy-auth-17: a three-version chain through the store refuses a drop at N and a reactivated tombstone at N+1")]
    [Trait("Holds", "taxonomy-auth-17")]
    [Trait("Holds", "taxonomy-auth-15")]
    public async Task taxonomy_auth_17_a_three_version_chain_refuses_a_drop_and_a_reactivated_tombstone()
    {
        var (catalogue, taxonomy) = Store();
        await taxonomy.SaveDraftAsync(Scheme("1.0.0", Node("root"), Node("a"), Node("b")), 0, "v1");
        await taxonomy.PublishAsync(new(Tenant, Id, "1.0.0"), 1, "p1");

        var drop = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root"), Node("a")), 2, "v2-drop").AsTask());
        Assert.Equal([new DefinitionRefusal("definition.concept_deleted", "/previous/nodes/2/code")], drop.Refusals);
        await taxonomy.SaveDraftAsync(Scheme("2.0.0", Node("root"), Node("a"), Node("b", TaxonomyNodeStatus.Tombstoned)), 2, "v2");
        await taxonomy.PublishAsync(new(Tenant, Id, "2.0.0"), 3, "p2");

        var revive = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => taxonomy.SaveDraftAsync(Scheme("3.0.0", Node("root"), Node("a"), Node("b")), 4, "v3-revive").AsTask());
        Assert.Equal([new DefinitionRefusal("definition.tombstone_reactivated", "/nodes/2/status")], revive.Refusals);
        await taxonomy.SaveDraftAsync(Scheme("3.0.0", Node("root"), Node("a"), Node("b", TaxonomyNodeStatus.Tombstoned)), 4, "v3");
        await taxonomy.PublishAsync(new(Tenant, Id, "3.0.0"), 5, "p3");

        // Restore makes a new version like any other, so bringing back 1.0.0's Active "b" above 3.0.0 is a reactivation too.
        var restored = await Assert.ThrowsAsync<DefinitionRefusalException>(
            () => catalogue.RestoreAsDraftAsync(Key, "1.0.0", "4.0.0", "4.0.0", 6, "restore").AsTask());
        Assert.Equal([new DefinitionRefusal("definition.tombstone_reactivated", "/nodes/2/status")], restored.Refusals);
        Assert.Equal(6, (await catalogue.ListHistoryAsync(Key)).Count);
    }

    [Fact(DisplayName = "taxonomy-eng-18: a store that admits Taxonomy without its predecessor admission refuses construction")]
    [Trait("Holds", "taxonomy-eng-18")]
    public void taxonomy_eng_18_a_store_admitting_taxonomy_without_the_predecessor_comparison_refuses_construction()
    {
        var plain = new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Taxonomy] = (_, _) => [] };
        foreach (var construct in new Func<InMemoryVersionedDefinitionStore>[]
        {
            () => new(plain),
            () => new(plain, null),
            () => new(plain, null, null),
            () => new(plain, null, new Dictionary<DefinitionKind, DefinitionPredecessorAdmission>()),
        })
        {
            var refused = Assert.Throws<DefinitionRefusalException>(construct);
            Assert.Equal([new DefinitionRefusal("definition.registry_unknown", "/predecessors")], refused.Refusals);
        }
    }

    [Fact(DisplayName = "taxonomy-auth-15: the interface refusal list carries the words for concept_deleted and tombstone_reactivated")]
    [Trait("Holds", "taxonomy-auth-15")]
    [Trait("Holds", "taxonomy-auth-17")]
    public void taxonomy_auth_15_the_interface_refusal_list_says_so_in_words()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "Harborline.Platform.slnx"))) root = root.Parent;
        Assert.NotNull(root);
        using var contract = JsonDocument.Parse(File.ReadAllText(Path.Combine(root.FullName,
            "specs/modules/blocks/hlp.blocks.builder-definitions/interface.yaml")));
        var errors = contract.RootElement.GetProperty("errors").EnumerateArray()
            .ToDictionary(error => error.GetProperty("code").GetString()!, error => error.GetProperty("when").GetString()!);

        // The foundation's own words for the drop, so the listed wording cannot drift from what admission says.
        var foundation = TaxonomyDefinitionAdmission.AdmitJson(Body(Scheme("2.0.0", Node("root"))), TaxonomyAdmissionPhase.Author,
            PlatformPackageSeed.ContractWindow, previous: Scheme("1.0.0", Node("root"), Node("a")));
        Assert.Contains(Assert.Single(foundation).Message!, errors["definition.concept_deleted"]);
        Assert.Contains("tombstoned", errors["definition.tombstone_reactivated"]);
        Assert.Contains("Active", errors["definition.tombstone_reactivated"]);
    }

    /// <summary>A store that answers every pin with one published body, standing in for a corrupted durable adapter.</summary>
    private sealed class OneRevisionStore(string body) : IVersionedDefinitionStore
    {
        public ValueTask<DefinitionRevision?> ResolvePublishedAsync(DefinitionBinding binding, CancellationToken cancellationToken = default)
            => ValueTask.FromResult<DefinitionRevision?>(new(new(binding.Key, binding.VersionId, binding.VersionId, body), 1, DefinitionStatus.Published, ""));
        public ValueTask<IReadOnlyList<DefinitionKey>> ListKeysAsync(string tenant, DefinitionKind kind, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask<DefinitionRevision> SaveDraftAsync(DefinitionDocument document, long expectedRevision, string requestId, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask<DefinitionRevision> PublishAsync(DefinitionKey key, string versionId, long expectedRevision, string requestId, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask<DefinitionRevision> RestoreAsDraftAsync(DefinitionKey key, string sourceVersionId, string draftVersionId, string draftVersion, long expectedRevision, string requestId, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask<IReadOnlyList<DefinitionRevision>> ListHistoryAsync(DefinitionKey key, CancellationToken cancellationToken = default) => throw new NotSupportedException();
        public ValueTask<DefinitionRevision?> GetPublishedHeadAsync(DefinitionKey key, CancellationToken cancellationToken = default) => throw new NotSupportedException();
    }

    private static InMemoryVersionedDefinitionStore Catalogue() => new(new Dictionary<DefinitionKind, DefinitionAdmission>(), null,
        new Dictionary<DefinitionKind, DefinitionPredecessorAdmission>
        {
            [DefinitionKind.Taxonomy] = TaxonomyDefinitionStore.Admission(PlatformPackageSeed.ContractWindow),
        });

    private static (InMemoryVersionedDefinitionStore Catalogue, TaxonomyDefinitionStore Taxonomy) Store()
    {
        var catalogue = Catalogue();
        return (catalogue, new TaxonomyDefinitionStore(catalogue));
    }

    private static string Body(TaxonomyDefinition definition) => Encoding.UTF8.GetString(TaxonomyDefinitionJson.SerializeCanonical(definition));

    private static TaxonomyDefinition Scheme(string version, params TaxonomyNode[] nodes) => Definition(version) with { Nodes = nodes };

    private static TaxonomyNode Node(string code, TaxonomyNodeStatus status = TaxonomyNodeStatus.Active)
        => new(code, $"Display {code}", $"Description {code}", status,
            [new($"Display {code}", $"Description {code}", DateTimeOffset.UnixEpoch)],
            DeprecationReason: status == TaxonomyNodeStatus.Tombstoned ? "Retired" : null);

    private static TaxonomyDefinition Definition(string version, string display = "Display root", TaxonomyDefinitionId? id = null)
    {
        var definitionId = id ?? Id;
        return new(Tenant, definitionId, version, TaxonomyGovernanceRegime.Enterprise, "author",
            [new("root", display, "Description root", TaxonomyNodeStatus.Active, [new(display, "Description root", DateTimeOffset.UnixEpoch)])],
            Envelope: new(definitionId.ToString(), version, Tenant, TaxonomyCascadeLayer.Tenant,
                JsonSerializer.SerializeToElement(new { source = "tenant" }), "regulated", false, [], new(1, 0)));
    }
}
