using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.Core;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

public sealed class PlatformPartyRecordTests
{
    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_published_party_keeps_the_exact_People_identity_across_write_reload_and_replay()
    {
        // Q59, Q68 and Q69: preserve the entire opaque string and settle by the stored source binding.
        const string peopleId = " People/Party-Δ_007 ";
        var host = Host();
        var party = PlatformPackageSeed.PartyRecordType(Tenant, "1.0.0", "eam.equipment");
        await host.Records.CreateDraftAsync(party, "party-draft");
        await host.Records.PublishAsync(Tenant, "platform.party", "1.0.0", 1, "party-publish");
        await host.Records.CreateDraftAsync(RoleGatedAssetClass("1.0.0"), "asset-draft");
        await host.Records.PublishAsync(Tenant, "eam.asset-class", "1.0.0", 1, "asset-publish");

        var directory = Directory.CreateTempSubdirectory("t1339-party-");
        try
        {
            var path = Path.Combine(directory.FullName, "records.json");
            var store = new FileJournalRecordWriteStore(path);
            var gate = new ProvisioningGate();
            var clock = TimeProvider.System;
            RecordWriteOperation Writer(FileJournalRecordWriteStore journal) => new(
                new AccessProvider(gate), host.Records, host.Registry, journal, journal, clock,
                RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(clock));

            var created = await Writer(store).ProvisionHostIdentityAsync(new(Tenant, "fixture-agent-a"),
                new("platform.party", "provision-first", []), Tenant, "People", peopleId);
            Assert.True(created.Committed, $"{created.Refusal}");
            Assert.False(created.Replayed);
            Assert.Equal(peopleId, created.Receipt!.RecordId);
            using (var journal = JsonDocument.Parse(await File.ReadAllBytesAsync(path)))
            {
                Assert.Equal("records-write-file-journal/4", journal.RootElement.GetProperty("Format").GetString());
                var entry = Assert.Single(journal.RootElement.GetProperty("Entries").EnumerateArray());
                Assert.Equal("provisioned/4", entry.GetProperty("Tag").GetString());
                var binding = entry.GetProperty("Binding");
                Assert.Equal("hlp.records.host-identity-binding/1", binding.GetProperty("Encoding").GetString());
                // Independently calculated from the fixed synthetic publication tuple and exact People id.
                Assert.Equal("4c79aacf5b8aa83b643d6cffb099d5b3d6d84807d894500a0c78a6908c966bc7",
                    binding.GetProperty("Hash").GetString());
            }

            var reopened = new FileJournalRecordWriteStore(path);
            var row = Assert.IsType<RecordWriteRow>(await reopened.FindAsync(Tenant, peopleId));
            Assert.Equal(("tenant-a", "platform.party", peopleId, "People"),
                (row.Tenant, row.RecordTypeId, row.RecordId, row.HostIdentitySource));
            Assert.Equal("{}"u8.ToArray(), row.Body.ToArray());
            var bytesAfterCreate = await File.ReadAllBytesAsync(path);

            var replay = await Writer(reopened).ProvisionHostIdentityAsync(new(Tenant, "fixture-agent-b"),
                new("platform.party", "provision-retry", []), Tenant, "People", peopleId);
            Assert.True(replay.Replayed, $"{replay.Refusal}");
            Assert.Equal(created.Receipt, replay.Receipt);
            Assert.Equal(bytesAfterCreate, await File.ReadAllBytesAsync(path));
            Assert.Single(await reopened.ReadCommittedAsync(Tenant, 0));
            Assert.Equal(["fixture-agent-a", "fixture-agent-b"], gate.AuthorizedPrincipals);

            var ordinary = await Writer(reopened).CreateAsync(new(Tenant, "fixture-asset-author"),
                new("eam.asset-class", "create-asset", new() { ["asset_tag"] = "A-100" }));
            Assert.True(ordinary.Committed, $"{ordinary.Refusal}");
            Assert.Equal(7, Guid.ParseExact(ordinary.Receipt!.RecordId, "N").Version);
            var mixed = new FileJournalRecordWriteStore(path);
            var preserved = Assert.IsType<RecordWriteRow>(await mixed.FindAsync(Tenant, peopleId));
            Assert.Equal((peopleId, "People"), (preserved.RecordId, preserved.HostIdentitySource));
            Assert.Null((await mixed.FindAsync(Tenant, ordinary.Receipt.RecordId))!.HostIdentitySource);
            using (var journal = JsonDocument.Parse(await File.ReadAllBytesAsync(path)))
                Assert.Equal("records-write-file-journal/4", journal.RootElement.GetProperty("Format").GetString());

            const int currentReadBudget = 16 * 1024 * 1024;
            var beforeCapacityBoundary = await File.ReadAllBytesAsync(path);
            // The journal base64-encodes the body. This valid note takes the next snapshot past the read budget.
            var notes = new string('n', currentReadBudget / 4 * 3);
            await Assert.ThrowsAsync<InvalidDataException>(async () => await Writer(mixed).CreateAsync(
                new(Tenant, "fixture-asset-author"),
                new("eam.asset-class", "create-capacity-fixture", new() { ["asset_tag"] = "A-101", ["notes"] = notes })));
            Assert.Equal(beforeCapacityBoundary, await File.ReadAllBytesAsync(path));
            var afterRefusal = new FileJournalRecordWriteStore(path);
            Assert.NotNull(await afterRefusal.FindAsync(Tenant, peopleId));
            Assert.NotNull(await afterRefusal.FindAsync(Tenant, ordinary.Receipt.RecordId));
            Assert.Null(await afterRefusal.FindAsync(new RecordWriteOperationKey(Tenant, "fixture-asset-author", "create-capacity-fixture")));
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    [Theory]
    [InlineData(null)]
    [InlineData("M1-ordinary-converts-to-2")]
    [InlineData("M5-temporal-after-ordinary-accepted")]
    [Trait("Holds", "T-1339")]
    public async Task T1339_first_provisioned_commit_preserves_the_prefix_and_V4_reopens_and_replays(string? vector)
    {
        const string peopleId = "fixture/Party-007";
        var host = Host();
        await host.Records.CreateDraftAsync(PlatformPackageSeed.PartyRecordType(Tenant, "1.0.0", "eam.equipment"), "party-draft");
        await host.Records.PublishAsync(Tenant, "platform.party", "1.0.0", 1, "party-publish");
        var clock = TimeProvider.System;
        var access = new AccessProvider(new ProvisioningGate());
        RecordWriteOperation Writer(FileJournalRecordWriteStore store) => new(
            access, host.Records, host.Registry, store, store, clock,
            RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(clock));
        var directory = Directory.CreateTempSubdirectory("t1339-format-");
        try
        {
            var path = Path.Combine(directory.FullName, "records.json");
            var originalBytes = vector is null
                ? await File.ReadAllBytesAsync(RecordWriteJournalBindingTests.Fixture("Q31/journal/records.json"))
                : FileJournalRecordTemporalTests.Mixed(vector);
            await File.WriteAllBytesAsync(path, originalBytes);
            using var original = JsonDocument.Parse(originalBytes);
            var originals = original.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
            var request = new RecordCreateRequest("platform.party", "provision-first", []);
            var faulted = new FileJournalRecordWriteStore(path, () => throw new IOException("Fixture replacement interrupted."));
            Assert.Null(await faulted.FindAsync(Tenant, peopleId));
            Assert.Equal(originalBytes, await File.ReadAllBytesAsync(path));
            await Assert.ThrowsAsync<IOException>(() => Writer(faulted).ProvisionHostIdentityAsync(
                new(Tenant, "fixture-agent-a"), request, Tenant, "People", peopleId).AsTask());
            Assert.Equal(originalBytes, await File.ReadAllBytesAsync(path));
            Assert.Null(await new FileJournalRecordWriteStore(path).FindAsync(Tenant, peopleId));

            // Simulate losing the successful response at the caller boundary.
            _ = await Writer(new FileJournalRecordWriteStore(path)).ProvisionHostIdentityAsync(
                new(Tenant, "fixture-agent-a"), request, Tenant, "People", peopleId);
            var committedBytes = await File.ReadAllBytesAsync(path);
            using var committed = JsonDocument.Parse(committedBytes);
            Assert.Equal("records-write-file-journal/4", committed.RootElement.GetProperty("Format").GetString());
            var entries = committed.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
            Assert.Equal(originals.Length + 1, entries.Length);
            for (var i = 0; i < originals.Length; i++)
            {
                var retained = vector is null ? entries[i].GetProperty("Legacy") : entries[i];
                Assert.Equal(originals[i].GetRawText(), retained.GetRawText());
                Assert.False((retained.TryGetProperty("Legacy", out var legacy) ? legacy : retained)
                    .GetProperty("Row").TryGetProperty("HostIdentitySource", out _));
            }
            Assert.Equal("provisioned/4", entries[^1].GetProperty("Tag").GetString());
            var reopened = new FileJournalRecordWriteStore(path, clock);
            var row = Assert.IsType<RecordWriteRow>(await reopened.FindAsync(Tenant, peopleId));
            Assert.Equal((peopleId, "People"), (row.RecordId, row.HostIdentitySource));
            var replay = await Writer(reopened).ProvisionHostIdentityAsync(new(Tenant, "fixture-agent-b"),
                request with { OperationId = "provision-retry" }, Tenant, "People", peopleId);
            Assert.True(replay.Replayed, $"{replay.Refusal}");
            FileJournalRecordTemporalTests.OriginalReceipt(entries[^1].GetProperty("Receipt"), replay.Receipt);
            Assert.Equal(committedBytes, await File.ReadAllBytesAsync(path));

            if (vector == "M1-ordinary-converts-to-2")
            {
                var appended = await FileJournalRecordTemporalTests.AppendTemporal(reopened, FileJournalRecordTemporalTests.Event("r1"));
                Assert.Equal(RecordTemporalCommitDisposition.Created, appended.Disposition);
                using var afterAppend = JsonDocument.Parse(await File.ReadAllBytesAsync(path));
                Assert.Equal("records-write-file-journal/4", afterAppend.RootElement.GetProperty("Format").GetString());
                Assert.Equal(entries.Select(entry => entry.GetRawText()), afterAppend.RootElement.GetProperty("Entries")
                    .EnumerateArray().Take(entries.Length).Select(entry => entry.GetRawText()));
                Assert.Equal("People", (await new FileJournalRecordWriteStore(path).FindAsync(Tenant, peopleId))!.HostIdentitySource);
            }
        }
        finally
        {
            directory.Delete(recursive: true);
        }
    }

    // T-1339 acceptance items 3 to 23. Oracles: the ticket and ADR-0219 text for every id, act, source and outcome below
    // (written here as literals, never read from production symbols); DES-0015 records-ck-10 for the reference refusal
    // code; the checked-in platform pack file, read from the repository, for the install digests. Every typed reference names
    // a real platform.party row written through the Records write path after the signed install (item 9); none uses a stub.
    private const string TenantB = "tenant-b";
    private const string PartyType = "platform.party";
    private const string People = "People";
    private const string ProvisionAct = "records:provision-identity";
    private const string HolderType = "eam.party-holder";
    private const string Collision = "records.write.host_identity_collision";
    private const string NotAdmitted = "records.write.host_identity_not_admitted";
    private const string HostIdentityRequired = "records.write.host_identity_required";
    private const string TargetUnresolved = "records.reference.target_unresolved";

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_after_signed_install_a_non_Guid_People_id_is_written_and_reloaded_unchanged()
    {
        // Items 2, 3, 12 and 22 (Questions 59, 65 and 70). The id is not a Guid, mixes case and carries a precomposed
        // letter, so a Guid conversion, case fold, trim or Unicode normalization would each change it.
        const string peopleId = "PARTY:Acme/0042-Ö";
        Assert.False(Guid.TryParse(peopleId, out _));

        // Signed install, then publication from what it carried (PartyWorld.InstallAndPublishPartyAsync, steps 1 to 4).
        using var world = await PartyWorld.Create();
        var install = world.Installs[Tenant];
        Assert.Equal([Tenant], world.InstalledTenants);
        var installedType = install.PartyDeclaration.GetProperty("recordTypeId").GetString()!;
        var document = await world.PublishedAsync(installedType);
        Assert.Equal(PartyType, document.RecordTypeId);
        Assert.Empty(document.Fields);

        // Write through the shared Records write path.
        var written = await world.Writer().ProvisionHostIdentityAsync(new(Tenant, "host-a"),
            new(installedType, "provision-0042", []), Tenant, People, peopleId);
        Assert.True(written.Committed, $"{written.Refusal}");
        Assert.Equal(peopleId, written.Receipt!.RecordId);

        // Reload: a new store over the same file, read through the ordinary read path bound to the published definition.
        var reader = new RecordReadOperation(world.Store(), new AccessProvider(world.Gate), world.Host.Records, world.Clock);
        var read = await reader.ReadAsync(new(Tenant, "reader"), new(peopleId));
        Assert.True(read.Found, read.Refusal);
        Assert.Equal((peopleId, PartyType), (read.Record!.RecordId, read.Record.RecordTypeId));
        Assert.Equal("{}"u8.ToArray(), read.Record.Body.ToArray());
        var row = Assert.IsType<RecordWriteRow>(await world.Store().FindAsync(Tenant, peopleId));
        Assert.Equal((Tenant, PartyType, peopleId, People), (row.Tenant, row.RecordTypeId, row.RecordId, row.HostIdentitySource));
        foreach (var variant in new[] { "party:acme/0042-ö", "PARTY:ACME/0042-Ö", " PARTY:Acme/0042-Ö",
            "PARTY:Acme/0042-Ö" })
        {
            Assert.Null(await world.Store().FindAsync(Tenant, variant));
            Assert.False((await reader.ReadAsync(new(Tenant, "reader"), new(variant))).Found);
        }

        // Item 12: an ordinary create of a type that is not admitted still receives a node-minted UUIDv7.
        var ordinary = await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "asset-after-install", new() { ["asset_tag"] = "A-42" }));
        Assert.True(ordinary.Committed, $"{ordinary.Refusal}");
        Assert.Equal(7, Guid.ParseExact(ordinary.Receipt!.RecordId, "N").Version);
    }

    [RequiresControlRepositoryFact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_the_install_receipt_checker_accepts_the_install_the_Party_rows_follow()
    {
        // Items 3, 9 and 22: the receipt of the install every Party write in this file follows is checked against the
        // published artifact, the installed node and DES-0007's sealed-type rows in the control checkout.
        using var world = await PartyWorld.Create();
        var install = world.Installs[Tenant];
        var corpus = SealedTypeCorpus.ReadControlRepository(Environment.GetEnvironmentVariable("HARBORLINE_CONTROL_REPO")!);

        var check = await InstallReceiptChecker.CheckAsync(install.Receipt, install.Published, install.Node, corpus);

        Assert.True(check.Accepted, $"{check.RefusalCode} {check.Field}");
        Assert.True((await world.ProvisionAsync("host-a", "party-after-checked-install")).Committed);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_reference_to_another_tenants_Party_is_refused()
    {
        // Items 8 and 9: the Party exists only in tenant-b, written there by tenant-b's authorized host after the signed
        // pack was installed on both tenants.
        using var world = await PartyWorld.Create();
        await world.PublishPartyAsync(TenantB);
        Assert.Equal([Tenant, TenantB], world.InstalledTenants);
        var elsewhere = await world.ProvisionAsync("host-b", "party-7", TenantB);
        Assert.True(elsewhere.Committed, $"{elsewhere.Refusal}");
        var before = world.Bytes();

        var refused = await world.HoldAsync("hold-cross-tenant", PartyType, "party-7");

        Assert.False(refused.Committed);
        Assert.Equal(TargetUnresolved, refused.Refusal!.Code);
        Assert.Equal(["/party"], refused.Refusal.Pointers);
        Assert.Equal(before, world.Bytes());
        // Control: the same reference resolves once this tenant holds its own Party with that id.
        Assert.True((await world.ProvisionAsync("host-a", "party-7")).Committed);
        var resolved = await world.HoldAsync("hold-same-tenant", PartyType, "party-7");
        Assert.True(resolved.Committed, $"{resolved.Refusal}");
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_Party_reference_naming_a_record_of_another_type_is_refused()
    {
        // Item 10 (records-ck-10): the holder's field targets platform.party.
        using var world = await PartyWorld.Create();
        Assert.Equal([Tenant], world.InstalledTenants);
        Assert.True((await world.ProvisionAsync("host-a", "party-9")).Committed);
        var asset = await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "asset-9", new() { ["asset_tag"] = "A-9" }));
        Assert.True(asset.Committed, $"{asset.Refusal}");
        var before = world.Bytes();

        var assetAsParty = await world.HoldAsync("hold-asset-as-party", PartyType, asset.Receipt!.RecordId);
        var partyAsAsset = await world.HoldAsync("hold-party-as-asset", "eam.asset-class", "party-9");
        var assetAsAsset = await world.HoldAsync("hold-asset-as-asset", "eam.asset-class", asset.Receipt.RecordId);

        // The stored row's type is checked against the claimed type: an Asset Class row claimed as a Party.
        Assert.False(assetAsParty.Committed);
        Assert.Equal((TargetUnresolved, "/party"), (assetAsParty.Refusal!.Code, Assert.Single(assetAsParty.Refusal.Pointers)));
        // A reference claiming any type but the field's target is refused before the store is read.
        foreach (var refused in new[] { partyAsAsset, assetAsAsset })
        {
            Assert.False(refused.Committed);
            Assert.Equal(("validate", "/party/type"), (refused.Refusal!.Stage, Assert.Single(refused.Refusal.Pointers)));
        }
        Assert.Equal(before, world.Bytes());
        Assert.True((await world.HoldAsync("hold-party", PartyType, "party-9")).Committed);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_an_id_held_by_an_ordinary_row_collides_and_the_row_is_unchanged()
    {
        // Items 4 and 20: a different type on an existing id, and a row with no stored binding.
        using var world = await PartyWorld.Create();
        var asset = await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "asset-1", new() { ["asset_tag"] = "A-1" }));
        Assert.True(asset.Committed, $"{asset.Refusal}");
        var before = world.Bytes();

        var outcome = await world.ProvisionAsync("host-a", asset.Receipt!.RecordId);

        Assert.False(outcome.Committed);
        Assert.False(outcome.Replayed);
        Assert.Equal(Collision, outcome.Refusal!.Code);
        Assert.Equal(before, world.Bytes());
        var kept = Assert.IsType<RecordWriteRow>(await world.Store().FindAsync(Tenant, asset.Receipt.RecordId));
        Assert.Equal(("eam.asset-class", (string?)null), (kept.RecordTypeId, kept.HostIdentitySource));
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_Party_row_without_a_stored_binding_collides_and_is_unchanged()
    {
        // Item 20: same tenant, type and id, but no binding stored with the row, is a collision and never a replay.
        using var world = await PartyWorld.Create();
        const string id = "party-unbound";
        var store = world.Store();
        await using (var transaction = await store.BeginAsync())
        {
            await transaction.StageOperationAsync(new(id, new RecordWriteOperationKey(Tenant, "legacy", "legacy-op").IdempotencyKey, "intent"));
            await transaction.StageRecordAsync(new RecordWriteRow(Tenant, id, PartyType, "1.0.0", new string('a', 64),
                new SchemaId("schema:fixture"), "legacy", "legacy-op", null, "records-write-intent/1", "intent", "{}"u8.ToArray(),
                new DateTimeOffset(2030, 1, 2, 3, 4, 5, TimeSpan.Zero)) { PublicationVersionId = "1.0.0" });
            await transaction.StageAuditAsync(new("audit-legacy", "legacy", new DateTimeOffset(2030, 1, 2, 3, 4, 5, TimeSpan.Zero), "{}"u8.ToArray()));
            Assert.Equal(RecordWriteCommitDisposition.Created, (await transaction.CommitAsync()).Disposition);
        }
        var before = world.Bytes();

        var outcome = await world.ProvisionAsync("host-a", id);

        Assert.False(outcome.Committed);
        Assert.False(outcome.Replayed);
        Assert.Equal(Collision, outcome.Refusal!.Code);
        Assert.Equal(before, world.Bytes());
        Assert.Null((await world.Store().FindAsync(Tenant, id))!.HostIdentitySource);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_another_tenants_Party_is_never_aliased_and_a_foreign_source_tenant_is_refused()
    {
        // Item 20, different tenant: ids are tenant-scoped (Question 59, "within the tenant"), so tenant-a's row is its own
        // record and tenant-b's row is neither replayed into tenant-a nor changed. A host in tenant-a cannot provision a
        // Party whose source tenant is another (Question 60, "using the source tenant").
        using var world = await PartyWorld.Create();
        await world.PublishPartyAsync(TenantB);
        Assert.True((await world.ProvisionAsync("host-b", "party-3", TenantB)).Committed);
        var theirs = (await world.Store().FindAsync(TenantB, "party-3"))!;

        var ours = await world.ProvisionAsync("host-a", "party-3");
        Assert.True(ours.Committed, $"{ours.Refusal}");
        Assert.False(ours.Replayed);
        var after = (await world.Store().FindAsync(TenantB, "party-3"))!;
        Assert.Equal((theirs.ActorId, theirs.OperationId, theirs.RecordedAt), (after.ActorId, after.OperationId, after.RecordedAt));
        Assert.Equal("host-a", (await world.Store().FindAsync(Tenant, "party-3"))!.ActorId);

        var before = world.Bytes();
        var foreign = await world.Writer().ProvisionHostIdentityAsync(new(Tenant, "host-a"),
            new(PartyType, "provision-foreign", []), TenantB, People, "party-4");
        Assert.False(foreign.Committed);
        Assert.Equal(NotAdmitted, foreign.Refusal!.Code);
        Assert.Equal(before, world.Bytes());
    }

    [Theory]
    [Trait("Holds", "T-1339")]
    [InlineData(PartyType, "HR")]
    [InlineData(PartyType, "people")]
    [InlineData(PartyType, "People ")]
    [InlineData("eam.contact", People)]
    public async Task T1339_a_pair_off_the_closed_allowlist_cannot_keep_its_id_whatever_the_host_may_do(string type, string source)
    {
        // Item 14: the only R1 pair is (platform.party, People). The host here may provision anything in the tenant.
        using var world = await PartyWorld.Create([new("host-any", ProvisionAct, Tenant)]);
        await world.PublishAsync(new(Tenant, "eam", "Contact", "1.0.0", [], new(1, 0), ClassId: "eam.equipment",
            RecordClass: RecordClass.Master, PackageId: "eam-core", CreationGate: RecordCreationGate.Engine));

        var outcome = await world.Writer().ProvisionHostIdentityAsync(new(Tenant, "host-any"),
            new(type, "provision-off-list", []), Tenant, source, "contact-1");

        Assert.False(outcome.Committed);
        Assert.Equal(NotAdmitted, outcome.Refusal!.Code);
        Assert.Empty(world.Bytes());
    }

    public static TheoryData<string, Grant> MissingGrants() => new()
    {
        { "another tenant", new("host-x", ProvisionAct, TenantB, PartyType, People) },
        { "another type", new("host-x", ProvisionAct, Tenant, "eam.asset-class", People) },
        { "another source", new("host-x", ProvisionAct, Tenant, PartyType, "HR") },
        { "ordinary create only", new("host-x", "records:write", Tenant) },
    };

    [Theory]
    [Trait("Holds", "T-1339")]
    [MemberData(nameof(MissingGrants))]
    public async Task T1339_a_host_missing_tenant_type_or_source_is_refused_on_first_write_and_on_replay(string _, Grant grant)
    {
        // Item 15: admission is not permission. host-a holds the full grant; host-x lacks one of the three, or knows only
        // the ordinary create contract, and is refused before any write or replay no-op.
        using var world = await PartyWorld.Create([.. PartyWorld.DefaultGrants, grant]);
        Assert.True((await world.ProvisionAsync("host-a", "party-1")).Committed);
        var before = world.Bytes();

        var replay = await world.ProvisionAsync("host-x", "party-1", operation: "replay-by-x");
        var fresh = await world.ProvisionAsync("host-x", "party-2", operation: "fresh-by-x");

        foreach (var refused in new[] { replay, fresh })
        {
            Assert.False(refused.Committed);
            Assert.False(refused.Replayed);
            Assert.Equal("authorize", refused.Refusal!.Stage);
        }
        Assert.Equal(before, world.Bytes());
        var asked = world.Gate.Seen.Where(request => request.Principal == "host-x").ToArray();
        Assert.Equal(2, asked.Length);
        Assert.All(asked, request => Assert.Equal((ProvisionAct, Tenant, PartyType, People),
            (request.Operation, request.Tenant, request.Record.RecordTypeId, Source(request))));
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_source_named_in_the_request_body_or_the_pack_never_becomes_the_source()
    {
        // Item 16: the pack this tenant's node installed declares another source on its Party member, and the request body
        // names another. The write engine takes no pack input at write time; the source the gate sees and the row stores is
        // the trusted host path's.
        var source = PlatformPackageSeed.Manifest;
        var variant = new PlatformPackageManifest(source.SchemaVersion, source.PackageKey, source.Revision, source.Items.Select(item =>
        {
            if (item.Id != "platform-package-ck-2") return item;
            var members = JsonNode.Parse(item.Content.Payload.Span)!.AsObject();
            foreach (var member in members["members"]!.AsArray())
                if ((string?)member!["id"] == "platform.definition-type.party") member["identitySource"] = "HR";
            return new PlatformPackageItem(item.Id, item.Stage, item.Dependencies,
                PlatformPackageContent.PresentJson(Encoding.UTF8.GetBytes(members.ToJsonString())));
        }))
        { CapabilityRequirements = source.CapabilityRequirements };
        using var world = await PartyWorld.Create(pack: variant);
        Assert.Equal("HR", world.Installs[Tenant].PartyDeclaration.GetProperty("identitySource").GetString());

        var named = await world.ProvisionAsync("host-a", "party-11",
            body: new() { ["identity_source"] = "HR", ["source"] = "HR" }, operation: "named-in-body");
        var plain = await world.ProvisionAsync("host-a", "party-12", operation: "plain");

        // The identity-only type refuses a body that names a source, at validation, after the gate saw the host's source.
        Assert.False(named.Committed);
        Assert.Equal("validate", named.Refusal!.Stage);
        Assert.Null(await world.Store().FindAsync(Tenant, "party-11"));
        Assert.True(plain.Committed, $"{plain.Refusal}");
        Assert.Equal(People, (await world.Store().FindAsync(Tenant, "party-12"))!.HostIdentitySource);
        Assert.Equal(2, world.Gate.Seen.Count(request => request.Operation == ProvisionAct));
        Assert.All(world.Gate.Seen.Where(request => request.Operation == ProvisionAct), request => Assert.Equal(People, Source(request)));
    }

    [Theory]
    [Trait("Holds", "T-1339")]
    [InlineData("engine")]
    [InlineData("role")]
    [InlineData("form-only")]
    public async Task T1339_an_ordinary_create_of_platform_party_is_refused_on_every_create_path_and_mints_nothing(string gate)
    {
        // Item 17: every ordinary create path. With the seed's engine gate; with a role gate the author holds, so only the
        // admission refuses a direct, joined or effective create; and with a form_only gate, so only the admission refuses
        // an accepted command.
        using var world = await PartyWorld.Create(
            [.. PartyWorld.DefaultGrants, new("worker", "records:complete-accepted", Tenant)],
            partyGate: gate switch { "role" => RecordCreationGate.Role, "form-only" => RecordCreationGate.FormOnly, _ => null });
        var asset = await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "reaction-source", new() { ["asset_tag"] = "A-17" }));
        Assert.True(asset.Committed, $"{asset.Refusal}");
        var source = Assert.Single(await world.Store().ReadCommittedAsync(Tenant, 0));
        var before = world.Bytes();
        var at = new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);
        var acceptance = AuthoritySnapshotEncoding.Encode(new AuthorizationDecisionEvidence(
            new AccessRequest("forms:submit-gate", "submitter", Tenant,
                new AccessRecord(Tenant, "form", "capture@1.0.0", new Dictionary<string, JsonNode?>()), at),
            true, "None", "grant:fixture@1", [], [], kind: "Gate"));
        JsonObject body = [];
        var command = new AcceptedRecordCreate(Tenant, "cmd-party", "submitter", "accepted-party", PartyType, body,
            "records-write-intent/1", RecordWriteIntent.Digest(RecordWriteIntent.Encode(PartyType, null, body)), "capture@1.0.0",
            "acceptance-audit-party", at, at, acceptance);

        var direct = await world.Writer().CreateAsync(new(Tenant, "author"), new(PartyType, "ordinary-party", []));
        var joined = await world.Writer().CreateJoinedAsync(new(Tenant, "author"), new(PartyType, "joined-party", []),
            new RefusingParticipant(), "fixture-joined");
        var effective = await world.Writer().CreateEffectiveAsync(new(Tenant, "author"),
            new(PartyType, "effective-party", [], at, null));
        var reaction = await world.Writer().CreateReactionAsync(new(Tenant, "author"), new(source,
            new("wf.fixture", "1.0.0", "on-created"), new("run-1", 0, "make-party", "create"), PartyType, [], Executor: source.Executor));
        var accepted = await world.Writer().CompleteAcceptedAsync(new(Tenant, "worker"), command);

        foreach (var outcome in new[] { direct, joined, reaction, accepted })
        {
            Assert.False(outcome.Committed);
            Assert.Equal(("bind", HostIdentityRequired), (outcome.Refusal!.Stage, outcome.Refusal.Code));
        }
        Assert.Equal(RecordTemporalWriteStatus.Refused, effective.Status);
        Assert.Equal(HostIdentityRequired, effective.Refusal!.Code);
        Assert.Equal(before, world.Bytes());

        // The pack ships platform.party engine-gated (the seed's creation gate). A Party type published with a role or
        // form_only gate is not that type, and an authorized host cannot keep its id through it either.
        if (gate != "engine")
        {
            var provisioned = await world.ProvisionAsync("host-a", "party-17", operation: "provision-on-" + gate);
            Assert.False(provisioned.Committed);
            Assert.False(provisioned.Replayed);
            Assert.Equal(("bind", "records.write.host_identity_not_admitted"), (provisioned.Refusal!.Stage, provisioned.Refusal.Code));
            Assert.Equal(before, world.Bytes());
        }
    }

    // A joined participant that must never be reached: the create is refused before anything is staged.
    private sealed class RefusingParticipant : IRecordWriteParticipant
    {
        public ValueTask StageAsync(RecordWriteRow row, CancellationToken cancellationToken)
            => throw new InvalidOperationException("A refused create stages nothing.");

        public ValueTask<RecordWriteCommit> CommitAsync(Func<CancellationToken, ValueTask<RecordWriteCommit>> commit,
            CancellationToken cancellationToken) => throw new InvalidOperationException("A refused create commits nothing.");
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_replay_with_other_content_is_a_no_op_and_ordinary_idempotency_is_untouched()
    {
        // Items 19 and 21: the binding alone settles a replay; the content is not compared and the row is not rewritten.
        using var world = await PartyWorld.Create([.. PartyWorld.DefaultGrants, new("host-a", "records:write", Tenant)]);
        var first = await world.ProvisionAsync("host-a", "party-5", operation: "shared-op");
        Assert.True(first.Committed, $"{first.Refusal}");
        var committed = world.Bytes();

        var otherHost = await world.ProvisionAsync("host-b", "party-5", body: new() { ["display_name"] = "Changed" }, operation: "p-2");
        var sameOperation = await world.ProvisionAsync("host-a", "party-5", body: new() { ["display_name"] = "Again" }, operation: "shared-op");

        foreach (var replay in new[] { otherHost, sameOperation })
        {
            Assert.True(replay.Replayed, $"{replay.Refusal}");
            Assert.Equal(first.Receipt, replay.Receipt);
        }
        Assert.Equal(committed, world.Bytes());

        // The same actor and operation id on an ordinary create is its own operation, and replays as one.
        var asset = await world.Writer().CreateAsync(new(Tenant, "host-a"), new("eam.asset-class", "shared-op", new() { ["asset_tag"] = "A-5" }));
        Assert.True(asset.Committed, $"{asset.Refusal}");
        Assert.False(asset.Replayed);
        Assert.NotEqual("party-5", asset.Receipt!.RecordId);
        var again = await world.Writer().CreateAsync(new(Tenant, "host-a"), new("eam.asset-class", "shared-op", new() { ["asset_tag"] = "A-5" }));
        Assert.True(again.Replayed);
        Assert.Equal(asset.Receipt, again.Receipt);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_provisioned_row_still_passes_normal_validation()
    {
        // Items 5 and 23: the identity-only type admits no field, and an invalid operation id is refused as for any write.
        using var world = await PartyWorld.Create();

        var field = await world.ProvisionAsync("host-a", "party-20", body: new() { ["display_name"] = "Ada" }, operation: "with-field");
        var operation = await world.ProvisionAsync("host-a", "party-21", operation: "");

        Assert.False(field.Committed);
        Assert.Equal("validate", field.Refusal!.Stage);
        Assert.False(operation.Committed);
        Assert.Equal(("validate", "records.write.operation_id_invalid"), (operation.Refusal!.Stage, operation.Refusal.Code));
        Assert.Empty(world.Bytes());
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public void T1339_no_public_create_request_carries_a_record_id_or_an_identity_source()
    {
        // Item 13: a request-type proof, not a route proof. The exact public create surface is pinned: every public Create*
        // and Complete* method's parameters, and every public property and field of each type they take. The ticket names
        // RecordCreateRequest's members; the rest are the declarations at the branch's fork point f14689d, before this slice. None
        // names a record id or an identity source, and any new member or parameter fails here until it is reviewed. The
        // reaction's Source is the committed event it reacts to, whose own RecordId names that source record, not the new one.
        var methods = typeof(RecordWriteOperation).GetMethods(BindingFlags.Public | BindingFlags.Instance | BindingFlags.DeclaredOnly)
            .Where(method => method.Name.StartsWith("Create", StringComparison.Ordinal)
                || method.Name.StartsWith("Complete", StringComparison.Ordinal))
            .ToDictionary(method => method.Name, method => string.Join(", ",
                method.GetParameters().Select(parameter => parameter.ParameterType.Name + " " + parameter.Name)));
        Assert.Equal(new Dictionary<string, string>
        {
            ["CompleteAcceptedAsync"] = "RecordWorkerScope worker, AcceptedRecordCreate command, CancellationToken cancellationToken",
            ["CreateAsync"] = "RecordWriteScope scope, RecordCreateRequest request, CancellationToken cancellationToken",
            ["CreateEffectiveAsync"] = "RecordWriteScope scope, RecordTemporalCreateRequest request, CancellationToken cancellationToken",
            ["CreateJoinedAsync"] = "RecordWriteScope scope, RecordCreateRequest request, IRecordWriteParticipant participant, "
                + "String operationOrigin, CancellationToken cancellationToken",
            ["CreateReactionAsync"] = "RecordWriteScope scope, RecordReactionCreate reaction, CancellationToken cancellationToken",
        }, methods);

        var expected = new Dictionary<Type, string[]>
        {
            [typeof(RecordWriteScope)] = ["ActorId", "Tenant"],
            [typeof(RecordWorkerScope)] = ["Tenant", "WorkerId"],
            [typeof(RecordCreateRequest)] = ["Body", "OperationId", "RecordTypeId", "Version"],
            [typeof(RecordTemporalCreateRequest)] = ["Body", "EffectiveFrom", "EffectiveTo", "OperationId", "RecordTypeId", "Version"],
            [typeof(AcceptedRecordCreate)] = ["AcceptanceAuditId", "AcceptanceDecidedAt", "AcceptanceSnapshot", "AcceptedAt", "Body",
                "BodyDigest", "BodyDigestEncoding", "CommandId", "FormRevision", "OperationId", "RecordTypeId", "SubmitterId", "Tenant"],
            [typeof(RecordReactionCreate)] = ["Body", "Effect", "Executor", "Reaction", "RecordTypeId", "Source", "Version"],
        };
        foreach (var (type, members) in expected)
        {
            Assert.Equal(members, type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
                .Select(property => property.Name).Order(StringComparer.Ordinal));
            Assert.Empty(type.GetFields(BindingFlags.Public | BindingFlags.Instance));
        }
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_provisioned_row_records_the_provisioning_act_in_its_audit_and_its_authority_snapshot()
    {
        // Item 15 (Question 72: T-1339's dedicated provisioning action): the persisted trace of a provisioning write names
        // the dedicated act in both the audit payload and the stored authority snapshot; an ordinary create names records:write.
        // Oracle: the act literals, the audit payload's "act" member (D6) and the snapshot grammar's act step, whose facts
        // carry "act:<act>" (DES-0004 authority_snapshot).
        using var world = await PartyWorld.Create();
        Assert.True((await world.ProvisionAsync("host-a", "party-30")).Committed);
        Assert.True((await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "asset-30", new() { ["asset_tag"] = "A-30" }))).Committed);

        var entries = JsonNode.Parse(world.Bytes())!["Entries"]!.AsArray();
        Assert.Equal(2, entries.Count);
        foreach (var (entry, act) in new[] { (entries[0]!, "records:provision-identity"), (entries[1]!, "records:write") })
        {
            var audit = entry["Audit"]!;
            var payload = JsonNode.Parse(Convert.FromBase64String((string)audit["Payload"]!))!;
            Assert.Equal(act, (string?)payload["act"]);
            var snapshot = JsonNode.Parse(Convert.FromBase64String((string)audit["AuthoritySnapshot"]!))!;
            var actStep = snapshot["steps"]!.AsArray()[0]!;
            Assert.Equal("act", (string?)actStep["stage"]);
            Assert.Contains("act:" + act, actStep["facts"]!.AsArray().Select(fact => (string?)fact));
        }
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_the_gate_decision_comes_back_whenever_the_write_persisted_none()
    {
        // ADR-0219 decision 10: the gate authorizes every attempt, replays included. A replay, a collision, a refusal after
        // the gate and a denial persist nothing, so the outcome's Decision is their only trace; a commit persists the decision
        // as its audit's authority snapshot, so the outcome carries none. Oracle: the RecordWriteOutcome.Decision contract
        // (RW-1), unchanged from the branch's fork point f14689d, and the act literal.
        using var world = await PartyWorld.Create();
        var asset = await world.Writer().CreateAsync(new(Tenant, "author"),
            new("eam.asset-class", "asset-40", new() { ["asset_tag"] = "A-40" }));
        Assert.True(asset.Committed);

        var committed = await world.ProvisionAsync("host-a", "party-40");
        var replay = await world.ProvisionAsync("host-b", "party-40", operation: "replay-40");
        var collision = await world.ProvisionAsync("host-a", asset.Receipt!.RecordId, operation: "collide-40");
        var notAdmitted = await world.Writer().ProvisionHostIdentityAsync(new(Tenant, "host-a"),
            new(PartyType, "foreign-40", []), TenantB, People, "party-41");
        var denied = await world.ProvisionAsync("host-x", "party-42", operation: "denied-42");

        Assert.True(committed.Committed);
        Assert.Null(committed.Decision);
        Assert.True(replay.Replayed);
        Assert.False(collision.Committed);
        Assert.False(notAdmitted.Committed);
        Assert.False(denied.Committed);
        foreach (var (outcome, principal, id, allowed) in new[]
        {
            (replay, "host-b", "party-40", true),
            (collision, "host-a", asset.Receipt.RecordId, true),
            (notAdmitted, "host-a", "party-41", true),
            (denied, "host-x", "party-42", false),
        })
        {
            var decision = Assert.IsType<AuthorizationDecisionEvidence>(outcome.Decision);
            Assert.Equal(("records:provision-identity", principal, Tenant, id, allowed),
                (decision.Operation, decision.Principal, decision.Tenant, decision.RecordId, decision.Allowed));
        }
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_legacy_row_that_names_an_identity_source_gains_no_binding()
    {
        // Question 69: only a binding persisted on first write lets a replay settle. A format-1 journal predates bindings, so
        // an identity source written into one of its rows is ignored on load, and provisioning that id collides. Oracle: the
        // ticket's item 20 (a row with no stored binding collides) and the format-1 grammar (no Tag, Binding or
        // PublicationVersionId), converted here from a journal the store wrote, as FileJournalRecordWriteStoreTests does.
        using var world = await PartyWorld.Create();
        const string id = "party-legacy";
        var store = world.Store();
        await using (var transaction = await store.BeginAsync())
        {
            await transaction.StageOperationAsync(new(id, new RecordWriteOperationKey(Tenant, "legacy", "legacy-op").IdempotencyKey, "intent"));
            await transaction.StageRecordAsync(new RecordWriteRow(Tenant, id, PartyType, "1.0.0", new string('a', 64),
                new SchemaId("schema:fixture"), "legacy", "legacy-op", null, "records-write-intent/1", "intent", "{}"u8.ToArray(),
                new DateTimeOffset(2030, 1, 2, 3, 4, 5, TimeSpan.Zero)) { PublicationVersionId = "1.0.0" });
            await transaction.StageAuditAsync(new("audit-legacy", "legacy", new DateTimeOffset(2030, 1, 2, 3, 4, 5, TimeSpan.Zero), "{}"u8.ToArray()));
            Assert.Equal(RecordWriteCommitDisposition.Created, (await transaction.CommitAsync()).Disposition);
        }
        var journal = JsonNode.Parse(world.Bytes())!.AsObject();
        journal["Format"] = "records-write-file-journal/1";
        journal.Remove("LegacyEntryCount");
        foreach (var entry in journal["Entries"]!.AsArray())
        {
            entry!.AsObject().Remove("Tag");
            entry.AsObject().Remove("Binding");
            entry["Row"]!.AsObject().Remove("PublicationVersionId");
            entry["Row"]!["HostIdentitySource"] = People;
        }
        world.Write(Encoding.UTF8.GetBytes(journal.ToJsonString()));
        var before = world.Bytes();

        Assert.Null((await world.Store().FindAsync(Tenant, id))!.HostIdentitySource);
        var outcome = await world.ProvisionAsync("host-a", id);

        Assert.False(outcome.Replayed);
        Assert.Equal(Collision, outcome.Refusal!.Code);
        Assert.Equal(before, world.Bytes());
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_provisioned_journal_keeps_a_temporal_revision_chain_that_shares_one_identity()
    {
        // ADR-0219 decision 12 gives one identity one row and one binding; a temporal revision chain is one record whose
        // revisions share its identity (ADR-0162), so a format-4 journal still loads with one. The chain is written through
        // the ordinary temporal write path after a Party row made the journal a format-4 journal.
        using var world = await PartyWorld.Create();
        await world.PublishAsync(new(Tenant, "eam", "Node", "1.0.0", [], new(1, 0), ClassId: "eam.equipment",
            RecordClass: RecordClass.Master, PackageId: "eam-core", CreationGate: RecordCreationGate.Role, CreationRoleId: "asset-author")
        { AmendmentPolicy = new(true) { Mode = RecordAmendmentMode.Supersession }, HistoryPolicy = RecordHistoryPolicy.Enabled });
        Assert.True((await world.ProvisionAsync("host-a", "party-50")).Committed);
        var from = new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);

        var created = await world.Writer(world.Clock).CreateEffectiveAsync(new(Tenant, "author"), new("eam.node", "node-1", [], from, null));
        Assert.Equal(RecordTemporalWriteStatus.Created, created.Status);
        var first = created.Receipt!;
        var amended = await world.Writer(world.Clock).AmendAsync(new(Tenant, "author"), new(first.Receipt.RecordId, "node-2",
            new(first.Temporal.Revision, first.BindingHash), [], from.AddDays(1), null, "correction"));
        Assert.Equal(RecordTemporalWriteStatus.Created, amended.Status);

        var journal = JsonNode.Parse(world.Bytes())!;
        Assert.Equal("records-write-file-journal/4", (string?)journal["Format"]);
        Assert.Equal(2, journal["Entries"]!.AsArray().Count(entry => (string?)entry!["Row"]!["RecordId"] == first.Receipt.RecordId));
        Assert.Equal(3, (await new FileJournalRecordWriteStore(world.PathName, world.Clock).ReadCommittedAsync(Tenant, 0)).Count);
    }

    private static string? Source(AccessRequest request)
        => request.Record.Fields.TryGetValue("identity_source", out var named) ? named?.GetValue<string>() : null;

    public sealed record Grant(string Principal, string Act, string Tenant, string? Type = null, string? Source = null);

    // A fixture decider that proves the contract's specification, not production enforcement (T-1340, T-619): it allows
    // a request only when one grant matches its principal, act and tenant, and its type and identity source when named.
    private sealed class GrantGate(IReadOnlyList<Grant> grants) : IAuthorizationDecider
    {
        public List<AccessRequest> Seen { get; } = [];

        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
        {
            lock (Seen) Seen.Add(request);
            var allowed = grants.Any(grant => grant.Principal == request.Principal && grant.Act == request.Operation
                && grant.Tenant == request.Tenant && (grant.Type is null || grant.Type == request.Record.RecordTypeId)
                && (grant.Source is null || grant.Source == Source(request)));
            return ValueTask.FromResult(new AuthorizationDecisionEvidence(request, allowed, allowed ? "None" : "NoEffectiveRole",
                "fixture-t1339-gate", [], []));
        }
    }

    private sealed record PartyInstall(InstalledPlatformCatalogue Node, byte[] Receipt, PublishedArtifact Published,
        JsonElement PartyDeclaration);

    private sealed class PartyWorld : IDisposable
    {
        public static readonly Grant[] DefaultGrants =
        [
            new("host-a", ProvisionAct, Tenant, PartyType, People),
            new("host-b", ProvisionAct, Tenant, PartyType, People),
            new("host-b", ProvisionAct, TenantB, PartyType, People),
            new("author", "records:write", Tenant),
            new("reader", "records:read", Tenant),
        ];

        private readonly string _directory = Path.Combine(Path.GetTempPath(), "harborline", "t1339-party", Guid.NewGuid().ToString("N"));
        public TestHost Host { get; } = RecordTypeDefinitionStoreTests.Host();
        public GrantGate Gate { get; private init; } = null!;
        public TimeProvider Clock { get; } = TimeProvider.System;
        public string PathName => Path.Combine(_directory, "records.json");

        // The Party type is published only through the signed install, except for item 17's creation-gate variants, which
        // publish a changed type outside the install on purpose and record no install.
        public static async Task<PartyWorld> Create(Grant[]? grants = null, RecordCreationGate? partyGate = null,
            PlatformPackageManifest? pack = null)
        {
            var world = new PartyWorld { Gate = new GrantGate(grants ?? DefaultGrants) };
            var party = PlatformPackageSeed.PartyRecordType(Tenant, "1.0.0", "eam.equipment");
            if (partyGate is null) await world.InstallAndPublishPartyAsync(Tenant, pack);
            else await world.PublishAsync(party with
            {
                CreationGate = partyGate.Value,
                CreationRoleId = partyGate == RecordCreationGate.Role ? "asset-author" : null,
            });
            await world.PublishAsync(RoleGatedAssetClass("1.0.0"));
            await world.PublishAsync(new(Tenant, "eam", "Party Holder", "1.0.0",
                [new("party", "Party", Reference: new(PartyType, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block))],
                new(1, 0), ClassId: "eam.equipment", RecordClass: RecordClass.Transactional, PackageId: "harborline.platform",
                CreationGate: RecordCreationGate.Role, CreationRoleId: "asset-author"));
            return world;
        }

        /// <summary>The tenants whose node installed the signed platform pack before any Party row was written there.</summary>
        public List<string> InstalledTenants { get; } = [];

        public async Task<string> PublishAsync(NewRecordType type)
        {
            var draft = await Host.Records.CreateDraftAsync(type, "draft-" + type.Tenant + "-" + type.Name);
            await Host.Records.PublishAsync(type.Tenant, draft.RecordTypeId, type.Version, 1, "publish-" + type.Tenant + "-" + draft.RecordTypeId);
            return draft.RecordTypeId;
        }

        public async Task PublishPartyAsync(string tenant)
        {
            await Host.Classes.CreateDraftAsync(new(tenant, "eam", "Equipment", "1.0.0", new(1, 0), "eam-core"), "equipment-" + tenant);
            await Host.Classes.PublishAsync(tenant, "eam.equipment", "1.0.0", 1, "equipment-publish-" + tenant);
            await InstallAndPublishPartyAsync(tenant, null);
        }

        /// <summary>Each tenant's install: the node, the receipt it wrote, the artifact and the Party declaration it carried.</summary>
        public Dictionary<string, PartyInstall> Installs { get; } = new(StringComparer.Ordinal);

        // Item 9 (Question 60): Party rows are written only after the signed platform pack is installed on the tenant's node,
        // and the Party type is published only from what that install carried:
        // 1. the pack is the checked-in file, read here from the repository independently of the embedded resource, and its
        //    stamped digest is checked against the seed (or, for item 16, a variant pack's own export);
        // 2. a clean node replays it, and the receipt it writes parses with its own digest and reports, as the installed
        //    digest the node recomputes from what it stored, the digest stamped in that file;
        // 3. the Party declaration is read from the file's own ck-2 payload, and the node's recorded ck-2 digest must be the
        //    sha256 of exactly those payload bytes, so the declaration is the one the node installed;
        // 4. the type that declaration names is drafted, admitted by the Records install gate, and only then published.
        private async Task InstallAndPublishPartyAsync(string tenant, PlatformPackageManifest? pack)
        {
            byte[] export;
            var manifest = pack ?? PlatformPackageSeed.Manifest;
            if (pack is null)
            {
                export = File.ReadAllBytes(CheckedInExportPath());
                Assert.Equal(export, PlatformPackageSeed.LoadCheckedInExport());
            }
            else export = PlatformPackageExporter.Export(pack);
            Assert.True(PlatformPackageExporter.Verify(manifest, export));
            using var file = JsonDocument.Parse(export);
            var stampedDigest = file.RootElement.GetProperty("digest").GetProperty("value").GetString();

            var node = new InstalledPlatformCatalogue(tenant, "t1339-install-" + tenant);
            var replay = await PlatformPackageReplayer.ReplayAsync(manifest, node);
            Assert.True(replay.Succeeded, $"{replay.RefusalCode} {replay.ItemId}");
            var published = PublishedArtifact.FromExport(export);
            var receiptBytes = await InstallReceiptWriter.WriteAsync(published, node);
            var (receipt, refusal) = InstallReceiptDocument.Parse(receiptBytes);
            Assert.Null(refusal);
            Assert.Equal(stampedDigest, Assert.Single(receipt!.Installed).Digest);

            var ck2Payload = file.RootElement.GetProperty("items").EnumerateArray()
                .Single(item => item.GetProperty("id").GetString() == "platform-package-ck-2")
                .GetProperty("content").GetProperty("payload");
            Assert.Equal(Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(ck2Payload.GetRawText()))),
                Assert.Single(receipt.Records, record => record.Id == "platform-package-ck-2").Digest);
            var declaration = ck2Payload.GetProperty("members").EnumerateArray()
                .Single(member => member.GetProperty("id").GetString() == "platform.definition-type.party").Clone();
            var declaredType = declaration.GetProperty("recordTypeId").GetString()!;
            Assert.Equal(PartyType, declaredType);
            Assert.Empty(declaration.GetProperty("fields").EnumerateArray());

            // The admission reads the drafted document, so the draft comes first; a draft is not a publication. The store
            // does not itself require an admission before PublishAsync: the order here is the fixture's sequence, pinned by
            // the asserts that nothing is published for the type until the admission has passed.
            var type = PlatformPackageSeed.PartyRecordType(tenant, "1.0.0", "eam.equipment");
            Assert.Empty(type.Fields);
            Assert.Null(await Host.Records.ResolvePublishedSchemaAsync(tenant, PartyType));
            var draft = await Host.Records.CreateDraftAsync(type, "draft-" + tenant + "-party");
            Assert.Equal(declaredType, draft.RecordTypeId);
            var document = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(draft.Revision.Document.BodyJson));
            var admitted = await Host.Records.AdmitInstallAsync(tenant, new(declaredType, "1.0.0",
                PlatformPackageContent.PresentJson(RecordTypeDefinitionJson.SerializeCanonical(document))),
                new([new(DefinitionKind.Records, declaredType)], []));
            Assert.Empty(admitted.Refusals);
            Assert.Null(await Host.Records.ResolvePublishedSchemaAsync(tenant, PartyType));
            await Host.Records.PublishAsync(tenant, declaredType, "1.0.0", 1, "publish-" + tenant + "-party");
            Assert.NotNull(await Host.Records.ResolvePublishedSchemaAsync(tenant, PartyType));

            Installs[tenant] = new(node, receiptBytes, published, declaration);
            InstalledTenants.Add(tenant);
        }

        private static string CheckedInExportPath()
        {
            for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
            {
                var candidate = Path.Combine(directory.FullName, "_shared", "packs", "platform", "platform-pack.export.json");
                if (File.Exists(candidate)) return candidate;
            }
            throw new FileNotFoundException("The checked-in platform pack was not found above the test output directory.");
        }

        public async Task<RecordTypeDocument> PublishedAsync(string type)
        {
            var publication = await Host.Records.ResolvePublishedSchemaAsync(Tenant, type);
            return RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(publication!.Revision.Document.BodyJson));
        }

        public FileJournalRecordWriteStore Store() => new(PathName);

        public RecordWriteOperation Writer(TimeProvider? authorityClock = null)
        {
            var store = authorityClock is null ? Store() : new FileJournalRecordWriteStore(PathName, authorityClock);
            return new(new AccessProvider(Gate), Host.Records, Host.Registry, store, store, Clock,
                RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(Clock), store, store, store);
        }

        public byte[] Bytes() => File.Exists(PathName) ? File.ReadAllBytes(PathName) : [];

        public void Write(byte[] bytes) => File.WriteAllBytes(PathName, bytes);

        public Task<RecordWriteOutcome> ProvisionAsync(string host, string id, string tenant = Tenant, JsonObject? body = null,
            string operation = "provision")
            => Writer().ProvisionHostIdentityAsync(new(tenant, host), new(PartyType, operation, body ?? []), tenant, People, id).AsTask();

        public Task<RecordWriteOutcome> HoldAsync(string operation, string type, string id)
            => Writer().CreateAsync(new(Tenant, "author"), new(HolderType, operation,
                new() { ["party"] = new JsonObject { ["type"] = type, ["id"] = id } })).AsTask();

        public void Dispose()
        {
            if (Directory.Exists(_directory)) Directory.Delete(_directory, recursive: true);
        }
    }

    private sealed class ProvisioningGate : IAuthorizationDecider
    {
        public List<string> AuthorizedPrincipals { get; } = [];

        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
        {
            var provisioning = request.Operation == "records:provision-identity" && request.Tenant == "tenant-a"
                && request.Record.RecordTypeId == "platform.party"
                && request.Record.Fields.TryGetValue("identity_source", out var source) && source?.GetValue<string>() == "People"
                && request.Principal is "fixture-agent-a" or "fixture-agent-b";
            if (provisioning) AuthorizedPrincipals.Add(request.Principal);
            var allowed = provisioning || (request.Operation == "records:write" && request.Tenant == "tenant-a"
                && request.Principal == "fixture-asset-author" && request.Record.RecordTypeId == "eam.asset-class");
            return ValueTask.FromResult(new AuthorizationDecisionEvidence(request, allowed, allowed ? "None" : "NoEffectiveRole",
                "fixture-party-provisioner", [], []));
        }
    }
}
