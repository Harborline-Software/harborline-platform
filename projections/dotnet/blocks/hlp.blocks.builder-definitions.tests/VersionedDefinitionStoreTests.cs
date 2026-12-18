using System.Text.Json;

using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

public sealed class VersionedDefinitionStoreTests
{
    [Fact]
    public async Task CatalogueKeysStayInsideTheirTenantAndKindAndIncludeDraftsOnlyOnce()
    {
        IVersionedDefinitionStore store = Store();
        var draft = Document() with { Key = new("tenant-a", DefinitionKind.Rules, "z-rule") };
        var published = Document() with { Key = new("tenant-a", DefinitionKind.Rules, "a-rule") };
        var otherTenant = Document() with { Key = new("tenant-b", DefinitionKind.Rules, "foreign-rule") };
        var otherKind = Document() with { Key = new("tenant-a", DefinitionKind.Reports, "foreign-report") };
        await store.SaveDraftAsync(draft, 0, "draft-z");
        await store.SaveDraftAsync(published, 0, "draft-a");
        await store.PublishAsync(published.Key, published.VersionId, 1, "publish-a");
        await store.SaveDraftAsync(otherTenant, 0, "foreign-tenant");
        await store.SaveDraftAsync(otherKind, 0, "foreign-kind");

        var keys = await store.ListKeysAsync("tenant-a", DefinitionKind.Rules);

        Assert.Equal(new[] { published.Key, draft.Key }, keys);
        Assert.Empty(await store.ListKeysAsync("absent-tenant", DefinitionKind.Rules));
        Assert.Equal(otherKind.Key, Assert.Single(await store.ListKeysAsync("tenant-a", DefinitionKind.Reports)));
        Assert.Null(await store.GetPublishedHeadAsync(draft.Key));
    }

    [Fact]
    public async Task MutatingACatalogueListingCannotHideAnExistingDefinition()
    {
        IVersionedDefinitionStore store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");
        var keys = await store.ListKeysAsync("tenant-a", DefinitionKind.Rules);
        if (keys is DefinitionKey[] array)
            array[0] = source.Key with { DefinitionId = "replacement" };
        else if (keys is IList<DefinitionKey> mutable && !mutable.IsReadOnly)
            mutable[0] = source.Key with { DefinitionId = "replacement" };

        Assert.Equal(source.Key, Assert.Single(await store.ListKeysAsync("tenant-a", DefinitionKind.Rules)));
        Assert.Single(await store.ListHistoryAsync(source.Key));
    }

    [Fact]
    public async Task CatalogueListingRejectsUnknownNamespacesAndHonorsCancellation()
    {
        IVersionedDefinitionStore store = Store();
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.ListKeysAsync("", DefinitionKind.Rules)), "definition.tenant_required", "/tenant");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.ListKeysAsync("tenant-a", (DefinitionKind)999)), "definition.registry_unknown", "/registry");
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await store.ListKeysAsync("tenant-a", DefinitionKind.Rules, cancellation.Token));
    }

    [Fact]
    public async Task RepublishingAPublishedVersionIsANoOpThatDoesNotAdvanceTheStream()
    {
        var store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish");

        var repeated = await store.PublishAsync(source.Key, source.VersionId, 2, "repeat-publish");

        Assert.Equal(published, repeated);
        Assert.Equal(2, repeated.Revision);
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
        Assert.Equal(repeated, await store.PublishAsync(source.Key, source.VersionId, 2, "repeat-publish"));
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "repeat-publish")),
            "definition.replay_conflict", "/requestId");

        var restored = await store.RestoreAsDraftAsync(source.Key, source.VersionId,
            "version-b", "1.1.0", 2, "restore-after-repeat");
        Assert.Equal(3, restored.Revision);
        Assert.Equal(published, await store.ResolvePublishedAsync(new(source.Key, source.VersionId)));
    }

    [Theory]
    [InlineData(DefinitionKind.Reports)]
    [InlineData(DefinitionKind.Schedules)]
    [InlineData(DefinitionKind.DataExchange)]
    public async Task OneStorePublishesEveryRegistryWithoutLeakingDrafts(DefinitionKind kind)
    {
        var store = Store();
        var document = Document(kind);
        await store.SaveDraftAsync(document, 0, "draft");

        Assert.Null(await store.GetPublishedHeadAsync(document.Key));
        Assert.Null(await store.ResolvePublishedAsync(new(document.Key, document.VersionId)));

        var published = await store.PublishAsync(document.Key, document.VersionId, 1, "publish");
        Assert.Equal(DefinitionStatus.Published, published.Status);
        Assert.Equal(document, (await store.GetPublishedHeadAsync(document.Key))!.Document);
        Assert.Null(await store.GetPublishedHeadAsync(document.Key with { Tenant = "tenant-b" }));
    }

    [Fact]
    public async Task EqualSemanticVersionWithAnotherBodyRefusesBeforeAnyHistoryChange()
    {
        var store = Store();
        var original = Document();
        await store.SaveDraftAsync(original, 0, "draft-1");
        await store.PublishAsync(original.Key, original.VersionId, 1, "publish-1");
        var replacement = original with { VersionId = "version-b", BodyJson = "{\"gap\":2}" };
        await store.SaveDraftAsync(replacement, 2, "draft-2");

        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(replacement.Key, replacement.VersionId, 3, "publish-2"));

        AssertRefusal(error, "definition.version_conflict", "/version");
        Assert.Equal(3, (await store.ListHistoryAsync(original.Key)).Count);
        Assert.Equal(original.BodyJson, (await store.ResolvePublishedAsync(new(original.Key, original.VersionId)))!.Document.BodyJson);
    }

    [Fact]
    public async Task RestoreAppendsANewDraftAndPreservesThePublishedBytesAndPin()
    {
        var store = Store();
        var original = Document() with { BodyJson = "{ \"gap\": 1, \"caption\": \"Å\" }" };
        await store.SaveDraftAsync(original, 0, "draft");
        var published = await store.PublishAsync(original.Key, original.VersionId, 1, "publish");
        var pin = new DefinitionBinding(original.Key, original.VersionId);

        var restored = await store.RestoreAsDraftAsync(original.Key, original.VersionId,
            "version-b", "1.1.0", 2, "restore");
        var resolved = await store.ResolvePublishedAsync(pin);

        Assert.Equal(DefinitionStatus.Draft, restored.Status);
        Assert.Equal("version-a", restored.RestoredFromVersionId);
        Assert.Equal("version-b", restored.Document.VersionId);
        Assert.Equal("1.1.0", restored.Document.Version);
        Assert.Equal(original.BodyJson, restored.Document.BodyJson);
        Assert.Equal(published, resolved);
        Assert.Equal(original.BodyJson, resolved!.Document.BodyJson);
        Assert.Equal(new[] { 1L, 2L, 3L }, (await store.ListHistoryAsync(original.Key)).Select(item => item.Revision));
        Assert.Null(await store.ResolvePublishedAsync(new(original.Key, "version-b")));
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.ResolvePublishedAsync(new(original.Key, ""))), "definition.version_id_required", "/versionId");
    }

    [Fact]
    public async Task ConsumerPinStillResolvesTheOldBodyAfterTheHeadAdvances()
    {
        var store = Store();
        var original = Document();
        await store.SaveDraftAsync(original, 0, "draft-1");
        await store.PublishAsync(original.Key, original.VersionId, 1, "publish-1");
        var pin = new DefinitionBinding(original.Key, original.VersionId);
        var later = original with { VersionId = "version-b", Version = "2.0.0", BodyJson = "{\"gap\":2}" };
        await store.SaveDraftAsync(later, 2, "draft-2");
        await store.PublishAsync(later.Key, later.VersionId, 3, "publish-2");

        Assert.Equal(later, (await store.GetPublishedHeadAsync(original.Key))!.Document);
        Assert.Equal(original, (await store.ResolvePublishedAsync(pin))!.Document);
        Assert.Null(await store.ResolvePublishedAsync(pin with { Key = pin.Key with { DefinitionId = "different" } }));
    }

    [Fact]
    public async Task PublishPreservesMemberRefusalsAndDoesNotClampTheDraft()
    {
        var store = Store((document, phase) =>
        {
            using var body = JsonDocument.Parse(document.BodyJson);
            return phase == DefinitionAdmissionPhase.Publish && body.RootElement.GetProperty("gap").GetInt32() > 12
                ? [new("fixture.range", "/body/gap")] : [];
        });
        var invalid = Document() with { BodyJson = "{\"gap\":13}" };
        await store.SaveDraftAsync(invalid, 0, "draft");

        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(invalid.Key, invalid.VersionId, 1, "publish"));

        AssertRefusal(error, "fixture.range", "/body/gap");
        Assert.Equal(invalid.BodyJson, Assert.Single(await store.ListHistoryAsync(invalid.Key)).Document.BodyJson);
        Assert.Null(await store.GetPublishedHeadAsync(invalid.Key));
    }

    [Theory]
    [InlineData("99.bad.0")]
    [InlineData("01.0.0")]
    [InlineData("1.0.0-")]
    [InlineData("1.0.0+bad..build")]
    [InlineData("1.0.0-01")]
    [InlineData("1.0.0 ")]
    public async Task MalformedVersionsRefuseWithoutMutation(string version)
    {
        var store = Store();
        var invalid = Document() with { Version = version };
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(invalid, 0, "draft"));
        AssertRefusal(error, "definition.version_invalid", "/version");
        Assert.Empty(await store.ListHistoryAsync(invalid.Key));
    }

    [Fact]
    public async Task UnknownRegistryRefusesRatherThanUsingAnotherValidator()
    {
        var store = Store();
        var unknown = Document((DefinitionKind)999);
        var error = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(unknown, 0, "draft"));
        AssertRefusal(error, "definition.registry_unknown", "/registry");
    }

    [Fact]
    public async Task ARecognizedRegistryStillRequiresExplicitHostAdmission()
    {
        var store = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>());
        var source = Document();

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(source, 0, "draft")), "definition.registry_unknown", "/registry");
    }

    [Theory]
    [InlineData("{")]
    [InlineData("")]
    [InlineData(null)]
    public async Task InvalidJsonRefusesWithoutAppendingHistory(string? body)
    {
        var store = Store();
        var source = Document() with { BodyJson = body! };

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(source, 0, "draft")), "definition.body_invalid", "/body");
        Assert.Empty(await store.ListHistoryAsync(source.Key));
    }

    [Fact]
    public async Task RestoreCannotPromoteADraftAsPublishedSource()
    {
        var store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.RestoreAsDraftAsync(source.Key, source.VersionId, "version-b", "2.0.0", 1, "restore")),
            "definition.published_version_required", "/sourceVersionId");
        Assert.Single(await store.ListHistoryAsync(source.Key));
        Assert.Null(await store.ResolvePublishedAsync(new(source.Key, "version-b")));
    }

    [Fact]
    public async Task PublishedHeadUsesNumericSemverPrecedenceWithoutInt32Truncation()
    {
        var store = Store();
        var source = Document();
        var versions = new[] { "1.0.0-alpha.10", "1.0.0-alpha.2", "1.0.0+build.01", "2147483648.0.0", "2.0.0" };
        long revision = 0;
        for (int i = 0; i < versions.Length; i++)
        {
            var item = source with { Version = versions[i], VersionId = "version-" + i };
            await store.SaveDraftAsync(item, revision++, "draft-" + i);
            await store.PublishAsync(item.Key, item.VersionId, revision++, "publish-" + i);
            string expectedHead = i switch { 0 or 1 => "1.0.0-alpha.10", 2 => "1.0.0+build.01", _ => "2147483648.0.0" };
            Assert.Equal(expectedHead, (await store.GetPublishedHeadAsync(source.Key))!.Document.Version);
        }
    }

    [Fact]
    public async Task MutatingAReturnedHistoryArrayCannotReplaceAPublishedBody()
    {
        var store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish");
        var history = await store.ListHistoryAsync(source.Key);
        if (history is IList<DefinitionRevision> list && !list.IsReadOnly)
            list[1] = published with { Document = source with { BodyJson = "{}" } };
        else if (history is DefinitionRevision[] array)
            array[1] = published with { Document = source with { BodyJson = "{}" } };

        Assert.Equal(source.BodyJson, (await store.ResolvePublishedAsync(new(source.Key, source.VersionId)))!.Document.BodyJson);
        Assert.Equal(published.Digest, (await store.ListHistoryAsync(source.Key))[1].Digest);
    }

    [Fact]
    public async Task PublishedVersionRejectsDraftEditsAndRestoreOverItsIdentity()
    {
        var store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish");

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(source with { BodyJson = "{\"gap\":2}" }, 2, "edit")),
            "definition.version_immutable", "/versionId");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.RestoreAsDraftAsync(source.Key, source.VersionId, source.VersionId, "2.0.0", 2, "restore")),
            "definition.version_conflict", "/versionId");

        Assert.Equal(published, await store.ResolvePublishedAsync(new(source.Key, source.VersionId)));
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
    }

    [Fact]
    public async Task PublishCannotCommitTheSnapshotAfterAdmissionChangesTheDraft()
    {
        var source = Document();
        InMemoryVersionedDefinitionStore? store = null;
        store = Store((_, phase) =>
        {
            if (phase == DefinitionAdmissionPhase.Publish)
            {
                var edit = store!.SaveDraftAsync(source with { BodyJson = "{\"gap\":2}" }, 1, "edit-during-admission");
                Assert.True(edit.IsCompletedSuccessfully);
                Assert.Equal(2, edit.Result.Revision);
            }
            return [];
        });
        await store.SaveDraftAsync(source, 0, "draft");

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "publish")),
            "definition.revision_conflict", "/expectedRevision");

        Assert.Null(await store.ResolvePublishedAsync(new(source.Key, source.VersionId)));
        var history = await store.ListHistoryAsync(source.Key);
        Assert.Equal(2, history.Count);
        Assert.Equal("{\"gap\":2}", history[1].Document.BodyJson);
        Assert.All(history, item => Assert.Equal(DefinitionStatus.Draft, item.Status));
    }

    [Fact]
    public async Task CancellationDuringAdmissionLeavesTheDraftAndHistoryUntouched()
    {
        using var cancellation = new CancellationTokenSource();
        var store = Store((_, phase) =>
        {
            if (phase == DefinitionAdmissionPhase.Publish) cancellation.Cancel();
            return [];
        });
        var source = Document();
        await store.SaveDraftAsync(source, 0, "draft");

        await Assert.ThrowsAsync<OperationCanceledException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "publish", cancellation.Token));

        Assert.Equal(source, Assert.Single(await store.ListHistoryAsync(source.Key)).Document);
        Assert.Null(await store.GetPublishedHeadAsync(source.Key));
    }

    [Fact]
    public async Task ReplayRequiresTheSameOperationFenceAndBody()
    {
        var store = Store();
        var source = Document();
        var first = await store.SaveDraftAsync(source, 0, "request");
        Assert.Equal(first, await store.SaveDraftAsync(source, 0, "request"));
        foreach (var (body, fence) in new[] { ("{\"gap\":2}", 0L), (source.BodyJson, 1L) })
            AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
                await store.SaveDraftAsync(source with { BodyJson = body }, fence, "request")),
                "definition.replay_conflict", "/requestId");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "request")),
            "definition.replay_conflict", "/requestId");
        Assert.Single(await store.ListHistoryAsync(source.Key));
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish");
        Assert.Equal(published, await store.PublishAsync(source.Key, source.VersionId, 1, "publish"));
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
    }

    [Fact]
    public async Task ConcurrentEditsOfOneRevisionHaveOneWinnerAndLoseNoHistory()
    {
        var store = Store();
        var source = Document();
        await store.SaveDraftAsync(source, 0, "initial");
        async Task<bool> Edit(string body, string request)
        {
            try { await store.SaveDraftAsync(source with { BodyJson = body }, 1, request); return true; }
            catch (DefinitionRefusalException error)
            {
                AssertRefusal(error, "definition.revision_conflict", "/expectedRevision");
                return false;
            }
        }
        var outcomes = await Task.WhenAll(Task.Run(() => Edit("{\"gap\":2}", "a")),
            Task.Run(() => Edit("{\"gap\":3}", "b")));
        Assert.Single(outcomes, result => result);
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
    }

    [Fact]
    public async Task GuardedPublicationChecksHeadsAfterReentrantAdmissionAndDoesNotAppendOnConflict()
    {
        InMemoryVersionedDefinitionStore store = null!;
        var source = Document();
        var target = source with { Key = source.Key with { DefinitionId = "target" } };
        var intervene = false;
        DefinitionPublishedHeadCondition[] conditions = [new(target.Key, 2, "/edge")];
        store = Store((document, phase) =>
        {
            if (intervene && document.Key == source.Key && phase == DefinitionAdmissionPhase.Publish)
            {
                intervene = false;
                store.PublishAsync(target.Key, "next", 3, "next-publish").GetAwaiter().GetResult();
                // The caller cannot replace the observed condition while admission runs.
                conditions[0] = new(target.Key, 4, "/edge");
            }
            return [];
        });
        await store.SaveDraftAsync(target, 0, "target-draft");
        await store.PublishAsync(target.Key, target.VersionId, 1, "target-publish");
        await store.SaveDraftAsync(target with { VersionId = "next", Version = "2.0.0" }, 2, "next-draft");
        await store.SaveDraftAsync(source, 0, "source-draft");
        intervene = true;
        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "source-publish", conditions));
        AssertRefusal(refusal, "definition.published_head_conflict", "/edge");
        Assert.Null(await store.GetPublishedHeadAsync(source.Key));
        Assert.Single(await store.ListHistoryAsync(source.Key));
        // A refused operation does not consume the replay id.
        Assert.Equal(DefinitionStatus.Published, (await store.PublishAsync(source.Key, source.VersionId, 1,
            "source-publish", [new(target.Key, 4, "/edge")])).Status);
    }

    [Fact]
    public async Task GuardedPublicationCanonicalizesReplayConditionsAndReturnsReplayAfterTargetsMove()
    {
        var store = Store();
        var source = Document();
        var target = source with { Key = source.Key with { DefinitionId = "target" } };
        await store.SaveDraftAsync(target, 0, "target-draft");
        await store.PublishAsync(target.Key, target.VersionId, 1, "target-publish");
        await store.SaveDraftAsync(source, 0, "source-draft");
        DefinitionPublishedHeadCondition[] conditions = [new(target.Key, 2, "/b"), new(target.Key, 2, "/a")];
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish", conditions);
        await store.SaveDraftAsync(target with { VersionId = "next", Version = "2.0.0" }, 2, "next-draft");
        await store.PublishAsync(target.Key, "next", 3, "next-publish");
        Assert.Equal(published, await store.PublishAsync(source.Key, source.VersionId, 1, "publish", conditions.Reverse().ToArray()));
        var refusal = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "publish", [new(target.Key, 4, "/a"), new(target.Key, 4, "/b")]));
        AssertRefusal(refusal, "definition.replay_conflict", "/requestId");
    }

    [Fact]
    public async Task PublicationReplayLookupMatchesTheOriginalOperationVersionFenceAndKey()
    {
        var store = Store();
        var source = Document();
        var other = source.Key with { DefinitionId = "other" };
        Assert.Null(await store.GetPublicationReplayAsync(source.Key, source.VersionId, 0, "missing"));
        await store.SaveDraftAsync(source, 0, "draft");
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish");
        Assert.Equal(published, await store.GetPublicationReplayAsync(source.Key, source.VersionId, 1, "publish"));
        Assert.Null(await store.GetPublicationReplayAsync(other, source.VersionId, 1, "publish"));
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.GetPublicationReplayAsync(source.Key, source.VersionId, 0, "draft")),
            "definition.replay_conflict", "/requestId");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.GetPublicationReplayAsync(source.Key, "other-version", 1, "publish")),
            "definition.replay_conflict", "/requestId");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.GetPublicationReplayAsync(source.Key, source.VersionId, 2, "publish")),
            "definition.replay_conflict", "/requestId");
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task GuardedPublicationWithNoPublishedTargetRefusesWithoutAppendingOrConsumingTheRequest(bool targetHasDraft)
    {
        var store = Store();
        var source = Document();
        var target = source with { Key = source.Key with { DefinitionId = "target" } };
        await store.SaveDraftAsync(source, 0, "source-draft");
        if (targetHasDraft) await store.SaveDraftAsync(target, 0, "target-draft");

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(source.Key, source.VersionId, 1, "publish", [new(target.Key, 2, "/fields/0/reference")]));

        // Atomic preconditions refuse absent published heads, whether the target is missing or still a draft.
        Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
        AssertRefusal(refused, "definition.published_head_conflict", "/fields/0/reference");
        Assert.Null(await store.GetPublishedHeadAsync(source.Key));
        Assert.Single(await store.ListHistoryAsync(source.Key));
        Assert.Null(await store.GetPublicationReplayAsync(source.Key, source.VersionId, 1, "publish"));
        if (!targetHasDraft) await store.SaveDraftAsync(target, 0, "target-draft");
        await store.PublishAsync(target.Key, target.VersionId, 1, "target-publish");
        var published = await store.PublishAsync(source.Key, source.VersionId, 1, "publish", [new(target.Key, 2, "/fields/0/reference")]);
        Assert.Equal(DefinitionStatus.Published, published.Status);
        Assert.Equal(2, published.Revision);
        Assert.Equal(2, (await store.ListHistoryAsync(source.Key)).Count);
    }

    [Fact(DisplayName = "views-eng-16: a store that admits Views without its dependency derivation refuses construction, through either constructor")]
    public void AStoreAdmittingViewsWithoutItsDerivationRefusesConstruction()
    {
        var admissions = new Dictionary<DefinitionKind, DefinitionAdmission>
        {
            [DefinitionKind.Views] = (_, _) => [],
            [DefinitionKind.Classes] = (_, _) => [],
        };

        var admissionOnly = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(admissions));
        var otherDerivationOnly = Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(admissions,
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.Classes] = ClassDefinitionStore.Dependencies }));

        AssertRefusal(admissionOnly, "definition.registry_unknown", "/dependencies");
        AssertRefusal(otherDerivationOnly, "definition.registry_unknown", "/dependencies");
    }

    [Fact(DisplayName = "taxonomy-eng-18: a predecessor admission is handed the highest published version below the candidate, never a draft or a higher one")]
    [Trait("Holds", "taxonomy-eng-18")]
    public async Task APredecessorAdmissionIsHandedTheHighestPublishedVersionBelowTheCandidate()
    {
        var calls = new List<string>();
        var plain = new List<string>();
        var store = new InMemoryVersionedDefinitionStore(
            new Dictionary<DefinitionKind, DefinitionAdmission>
            {
                [DefinitionKind.Classes] = (document, phase) => { plain.Add($"{document.Version}/{phase}"); return []; },
            },
            null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission>
            {
                [DefinitionKind.Rules] = (document, phase, predecessor) =>
                {
                    calls.Add($"{document.Version}/{phase}/{predecessor?.Version ?? "none"}");
                    return [];
                },
            });
        var key = Document().Key;
        long revision = 0;
        async Task Save(string version) => await store.SaveDraftAsync(Document() with { VersionId = $"v{version}", Version = version }, revision, $"save-{++revision}");
        async Task Publish(string version) => await store.PublishAsync(key, $"v{version}", revision, $"publish-{++revision}");

        await Save("1.0.0");
        await Publish("1.0.0");
        await Save("1.5.0");
        await Save("1.6.0");
        await Save("3.0.0");
        await Publish("3.0.0");
        await Save("2.0.0");
        await Publish("2.0.0");
        await Save("4.0.0");
        await store.RestoreAsDraftAsync(key, "v1.0.0", "v2.5.0", "2.5.0", revision, $"restore-{++revision}");
        // An equal-precedence version (build metadata only) is neither its predecessor nor its successor; the commit
        // then refuses it as a version conflict.
        await Save("2.0.0+b");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(() => Publish("2.0.0+b")),
            "definition.version_conflict", "/version");

        Assert.Equal(
        [
            "1.0.0/Author/none", "1.0.0/Publish/none",
            "1.5.0/Author/1.0.0", "1.6.0/Author/1.0.0",
            "3.0.0/Author/1.0.0", "3.0.0/Publish/1.0.0",
            "2.0.0/Author/1.0.0", "2.0.0/Publish/1.0.0", "3.0.0/Publish/2.0.0",
            "4.0.0/Author/3.0.0", "2.5.0/Author/2.0.0",
            "2.0.0+b/Author/1.0.0", "2.0.0+b/Publish/1.0.0", "3.0.0/Publish/2.0.0+b",
        ], calls);

        // Other kinds are passed exactly what they were before, with no predecessor lookup.
        var classes = Document(DefinitionKind.Classes);
        await store.SaveDraftAsync(classes, 0, "classes-draft");
        await store.PublishAsync(classes.Key, classes.VersionId, 1, "classes-publish");
        Assert.Equal(["1.0.0/Author", "1.0.0/Publish"], plain);
        Assert.Equal(14, calls.Count);
    }

    [Fact(DisplayName = "taxonomy-eng-14: an older arrival's publish re-admits its immediate published successor and refuses with the successor named, writing nothing")]
    [Trait("Holds", "taxonomy-eng-14")]
    public async Task AnOlderArrivalIsRefusedWhenItsSuccessorWouldNotBeAdmittedAgainstIt()
    {
        var store = PredecessorStore((document, phase, predecessor) =>
            document.Version == "3.0.0" && predecessor?.Version == "2.0.0"
                ? [new("member.successor_refused", "/nodes/0")]
                : []);
        var key = Document().Key;
        await store.SaveDraftAsync(Document() with { VersionId = "v1", Version = "1.0.0" }, 0, "d1");
        await store.PublishAsync(key, "v1", 1, "p1");
        await store.SaveDraftAsync(Document() with { VersionId = "v3", Version = "3.0.0" }, 2, "d3");
        await store.PublishAsync(key, "v3", 3, "p3");
        // v4 is admitted against v2 too, so only the immediate successor, v3, can refuse it.
        await store.SaveDraftAsync(Document() with { VersionId = "v4", Version = "4.0.0" }, 4, "d4");
        await store.PublishAsync(key, "v4", 5, "p4");
        await store.SaveDraftAsync(Document() with { VersionId = "v2", Version = "2.0.0" }, 6, "d2");
        var before = await store.ListHistoryAsync(key);

        var refused = await Assert.ThrowsAsync<DefinitionRefusalException>(async () => await store.PublishAsync(key, "v2", 7, "p2"));

        Assert.Equal(DefinitionAdmissionPhase.Publish, refused.Stage);
        Assert.Equal([new DefinitionRefusal("member.successor_refused", "/nodes/0", "v3")], refused.Refusals);
        Assert.Equal(before, await store.ListHistoryAsync(key));
        Assert.Null(await store.ResolvePublishedAsync(new(key, "v2")));
        Assert.Null(await store.GetPublicationReplayAsync(key, "v2", 7, "p2"));
    }

    [Fact(DisplayName = "taxonomy-eng-18: a predecessor admission that returns no list refuses admission_invalid, for the candidate and for its successor")]
    [Trait("Holds", "taxonomy-eng-18")]
    public async Task APredecessorAdmissionThatReturnsNoListRefuses()
    {
        var store = PredecessorStore((document, _, predecessor) => document.Version == "9.0.0" || predecessor?.Version == "2.0.0" ? null! : []);
        var key = Document().Key;
        await store.SaveDraftAsync(Document() with { VersionId = "v3", Version = "3.0.0" }, 0, "d3");
        await store.PublishAsync(key, "v3", 1, "p3");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.SaveDraftAsync(Document() with { VersionId = "v9", Version = "9.0.0" }, 2, "d9")), "definition.admission_invalid", "/body");
        await store.SaveDraftAsync(Document() with { VersionId = "v2", Version = "2.0.0" }, 2, "d2");
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(key, "v2", 3, "p2")), "definition.admission_invalid", "/body");
        Assert.Equal(3, (await store.ListHistoryAsync(key)).Count);
    }

    [Fact(DisplayName = "taxonomy-eng-18: a version published while the candidate is admitted is caught by the stream fence, never missed as a predecessor")]
    [Trait("Holds", "taxonomy-eng-18")]
    public async Task AVersionPublishedDuringAdmissionIsCaughtByTheFence()
    {
        InMemoryVersionedDefinitionStore store = null!;
        var key = Document().Key;
        var interleaved = false;
        store = PredecessorStore((document, phase, predecessor) =>
        {
            if (document.Version == "2.0.0" && phase == DefinitionAdmissionPhase.Publish && !interleaved)
            {
                interleaved = true;
                store.PublishAsync(key, "v1", 2, "p1").AsTask().GetAwaiter().GetResult();
            }
            return [];
        });
        await store.SaveDraftAsync(Document() with { VersionId = "v1", Version = "1.0.0" }, 0, "d1");
        await store.SaveDraftAsync(Document() with { VersionId = "v2", Version = "2.0.0" }, 1, "d2");

        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.PublishAsync(key, "v2", 2, "p2")), "definition.revision_conflict", "/expectedRevision");
        Assert.Equal("1.0.0", (await store.GetPublishedHeadAsync(key))!.Document.Version);
        Assert.Null(await store.ResolvePublishedAsync(new(key, "v2")));
    }

    [Fact(DisplayName = "taxonomy-eng-18: the predecessor registry is checked at construction and joins the admitted registries")]
    [Trait("Holds", "taxonomy-eng-18")]
    public async Task ThePredecessorRegistryIsCheckedAtConstruction()
    {
        DefinitionPredecessorAdmission compare = (_, _, _) => [];
        var plain = new Dictionary<DefinitionKind, DefinitionAdmission> { [DefinitionKind.Rules] = (_, _) => [] };
        foreach (var predecessors in new Dictionary<DefinitionKind, DefinitionPredecessorAdmission>[]
        {
            new() { [DefinitionKind.Rules] = compare },
            new() { [DefinitionKind.Classes] = null! },
            new() { [(DefinitionKind)999] = compare },
        })
            AssertRefusal(Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(plain, null, predecessors)),
                "definition.registry_unknown", "/predecessors");

        // Views compared against its predecessor still needs its derivation; a derivation may name a compared kind.
        AssertRefusal(Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(plain, null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Views] = compare })),
            "definition.registry_unknown", "/dependencies");
        var store = new InMemoryVersionedDefinitionStore(plain,
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.Classes] = ClassDefinitionStore.Dependencies },
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Classes] = compare });
        Assert.Empty(await store.ListKeysAsync("tenant-a", DefinitionKind.Classes));
        Assert.Empty(await store.ListKeysAsync("tenant-a", DefinitionKind.Rules));
        AssertRefusal(await Assert.ThrowsAsync<DefinitionRefusalException>(async () =>
            await store.ListKeysAsync("tenant-a", DefinitionKind.Records)), "definition.registry_unknown", "/registry");
        Assert.Throws<ArgumentNullException>(() => new InMemoryVersionedDefinitionStore(null!, null, null));

        // Empty registries add nothing, and a derivation must still name a kind admitted one way or the other.
        Assert.Empty(await new InMemoryVersionedDefinitionStore(plain, new Dictionary<DefinitionKind, DefinitionDependencyDerivation>(),
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission>()).ListKeysAsync("tenant-a", DefinitionKind.Rules));
        AssertRefusal(Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(plain,
            new Dictionary<DefinitionKind, DefinitionDependencyDerivation> { [DefinitionKind.Records] = ClassDefinitionStore.Dependencies },
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Classes] = compare })),
            "definition.registry_unknown", "/dependencies");
    }

    [Fact(DisplayName = "records-ck-45: a catalogue admission takes a kind no other registry admits and is never null")]
    [Trait("Holds", "records-ck-45")]
    public async Task TheCatalogueRegistryAdmitsEachKindOnceAndRefusesANullAdmission()
    {
        DefinitionPredecessorAdmission compare = (_, _, _) => [];
        DefinitionCatalogueAdmission reading = (_, _, _) => [];
        var none = new Dictionary<DefinitionKind, DefinitionAdmission>();

        var besideTaxonomy = new InMemoryVersionedDefinitionStore(none, null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Taxonomy] = compare },
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Records] = reading });
        Assert.Empty(await besideTaxonomy.ListKeysAsync("tenant-a", DefinitionKind.Records));
        Assert.Empty(await besideTaxonomy.ListKeysAsync("tenant-a", DefinitionKind.Taxonomy));

        AssertRefusal(Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(none, null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Records] = compare },
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Records] = reading })),
            "definition.registry_unknown", "/catalogueAdmissions");
        AssertRefusal(Assert.Throws<DefinitionRefusalException>(() => new InMemoryVersionedDefinitionStore(none, null, null,
            new Dictionary<DefinitionKind, DefinitionCatalogueAdmission> { [DefinitionKind.Records] = reading, [DefinitionKind.Classes] = null! })),
            "definition.registry_unknown", "/catalogueAdmissions");
    }

    private static InMemoryVersionedDefinitionStore PredecessorStore(DefinitionPredecessorAdmission admission)
        => new(new Dictionary<DefinitionKind, DefinitionAdmission>(), null,
            new Dictionary<DefinitionKind, DefinitionPredecessorAdmission> { [DefinitionKind.Rules] = admission });

    // Every kind but Views and RecordSets, whose publish needs catalogue checks and dependency derivation, Taxonomy, whose admission must be handed its
    // published predecessor, and Traits, beside which Records needs its catalogue admission; these tests exercise the
    // store, not those kinds.
    private static InMemoryVersionedDefinitionStore Store(DefinitionAdmission? admission = null)
        => new(Enum.GetValues<DefinitionKind>().Where(kind => kind is not DefinitionKind.Views and not DefinitionKind.Taxonomy
                and not DefinitionKind.Traits and not DefinitionKind.RecordSets)
            .ToDictionary(kind => kind, _ => admission ?? ((_, _) => Array.Empty<DefinitionRefusal>())));

    private static DefinitionDocument Document(DefinitionKind kind = DefinitionKind.Rules)
        => new(new("tenant-a", kind, "definition-a"), "version-a", "1.0.0", "{\"gap\":1}");

    private static void AssertRefusal(DefinitionRefusalException error, string code, string pointer)
    {
        var refusal = Assert.Single(error.Refusals);
        Assert.Equal(code, refusal.Code);
        Assert.Equal(pointer, refusal.Pointer);
    }
}
