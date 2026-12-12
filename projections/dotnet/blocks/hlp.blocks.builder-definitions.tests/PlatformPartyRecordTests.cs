using System.Text.Json;
using Harborline.Foundation.Authorization;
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
