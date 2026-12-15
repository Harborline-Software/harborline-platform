using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Harborline.Foundation.Authorization;
using Harborline.Kernel.SchemaValidation;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordWriteJournalBindingTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

public sealed class FileJournalFormatTransitionTests : IDisposable
{
    private readonly string _directory = Path.Combine(Path.GetTempPath(), "q32-transition-" + Guid.NewGuid().ToString("N"));
    private string PathName => Path.Combine(_directory, "records.json");

    private byte[] OldCopy(string relative = "Q31/journal/records.json")
    {
        var original = File.ReadAllBytes(Fixture(relative));
        Directory.CreateDirectory(_directory);
        File.WriteAllBytes(PathName, original);
        return original;
    }

    [Theory]
    [InlineData("42")]
    [InlineData("{\"DefinitionKey\":\"\",\"DefinitionVersion\":\"1.0.0\"}")]
    public async Task T616_legacy_delegated_actor_is_ignored_before_decoding_and_replay_survives_conversion(string actor)
    {
        // Oracle: T-616/reaction-write-identities, old-format acceptance; ADR-0154 does not invent legacy provenance.
        var original = $$$"""
        {"Format":"records-write-file-journal/1","Entries":[{"Key":"4:acme5:alice13:old-operation","Operation":{"CommandId":"old-record","IdempotencyKey":"4:acme5:alice13:old-operation","Fingerprint":"old-intent"},"Row":{"Tenant":"acme","RecordId":"old-record","RecordTypeId":"sales.customer","Version":"1.0.0","DefinitionDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Schema":"schema:old","ActorId":"alice","OperationId":"old-operation","RequestedVersion":null,"IntentEncodingVersion":"records-write-intent/1","IntentDigest":"old-intent","Body":"e30=","RecordedAt":"2030-01-02T03:04:05+00:00","OriginatorId":null,"AcceptedCommandId":null,"AcceptanceAuditId":null,"DelegatedActor":{{{actor}}}},"Audit":{"AuditId":"old-audit","ActorId":"alice","RecordedAt":"2030-01-02T03:04:05+00:00","Payload":"","AuthoritySnapshot":"","OriginatorId":null,"DelegatedActor":{{{actor}}}},"Receipt":{"RecordId":"old-record","OperationId":"old-operation","RecordTypeId":"sales.customer","Version":"1.0.0","DefinitionDigest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","Schema":"schema:old","RecordedAt":"2030-01-02T03:04:05+00:00"}}]}
        """;
        Directory.CreateDirectory(_directory);
        File.WriteAllText(PathName, original);
        var row = new RecordWriteRow("acme", "old-record", "sales.customer", "1.0.0", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", new("schema:old"),
            "alice", "old-operation", null, "records-write-intent/1", "old-intent", "{}"u8.ToArray(),
            new(2030, 1, 2, 3, 4, 5, TimeSpan.Zero));
        var receipt = new RecordWriteReceipt("old-record", "old-operation", "sales.customer", "1.0.0", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            new("schema:old"), new(2030, 1, 2, 3, 4, 5, TimeSpan.Zero));
        for (var phase = 0; phase < 2; phase++)
        {
            var store = new FileJournalRecordWriteStore(PathName);
            var bytes = File.ReadAllBytes(PathName);
            var current = await store.FindAsync("acme", "old-record");
            Assert.NotNull(current);
            Assert.Equal("alice", current.ActorId);
            Assert.Null(current.OriginatorId);
            Assert.Null(current.DelegatedActor);
            Assert.Equal("{}"u8.ToArray(), current.Body.ToArray());
            Assert.Equal(receipt, (await store.FindAsync(new RecordWriteOperationKey("acme", "alice", "old-operation")))!.Receipt);
            var replay = await Append(store, row with { PublicationVersionId = "1.0.0" });
            Assert.Equal(RecordWriteCommitDisposition.Replayed, replay.Disposition);
            Assert.Equal(receipt, replay.Receipt);
            Assert.Equal(bytes, File.ReadAllBytes(PathName));
            if (phase == 0)
            {
                Assert.Equal(original, File.ReadAllText(PathName));
                Assert.Equal(RecordWriteCommitDisposition.Created, (await Append(store)).Disposition);
                using var converted = JsonDocument.Parse(File.ReadAllBytes(PathName));
                Assert.Equal("legacy/1", converted.RootElement.GetProperty("Entries")[0].GetProperty("Tag").GetString());
                using var old = JsonDocument.Parse(original);
                Assert.Equal(old.RootElement.GetProperty("Entries")[0].GetRawText(),
                    converted.RootElement.GetProperty("Entries")[0].GetProperty("Legacy").GetRawText());
            }
        }
    }

    [Fact]
    public async Task authentic_old_four_entries_keep_raw_spans_rows_receipts_and_replay_on_conversion_and_later_appends()
    {
        var original = OldCopy();
        using var old = JsonDocument.Parse(original);
        var originals = old.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
        Assert.Equal(4, originals.Length); // Independent authentic capture count, not candidate output.
        var store = new FileJournalRecordWriteStore(PathName);
        var settlements = new List<RecordWriteCommittedOperation>();
        var rows = new List<RecordWriteRow>();
        foreach (var entry in originals)
        {
            var row = entry.GetProperty("Row");
            var key = new RecordWriteOperationKey(row.GetProperty("Tenant").GetString()!, row.GetProperty("ActorId").GetString()!,
                row.GetProperty("OperationId").GetString()!);
            settlements.Add((await store.FindAsync(key))!);
            AssertOriginalReceipt(entry.GetProperty("Receipt"), settlements[^1].Receipt);
            rows.Add((await store.FindAsync(row.GetProperty("Tenant").GetString()!, row.GetProperty("RecordId").GetString()!))!);
            Assert.Null(rows[^1].DelegatedActor);
        }
        Assert.Equal(original, File.ReadAllBytes(PathName)); // Open/read/receipt lookup did not convert.
        for (var append = 0; append < 3; append++)
        {
            Assert.Equal(RecordWriteCommitDisposition.Created,
                (await Append(store, Row("new-" + append, "append-" + append))).Disposition);
            using var converted = JsonDocument.Parse(File.ReadAllBytes(PathName));
            Assert.Equal("records-write-file-journal/2", converted.RootElement.GetProperty("Format").GetString());
            Assert.Equal(4, converted.RootElement.GetProperty("LegacyEntryCount").GetInt32());
            var entries = converted.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
            Assert.Equal(5 + append, entries.Length);
            for (var i = 0; i < 4; i++)
            {
                Assert.Equal("legacy/1", entries[i].GetProperty("Tag").GetString());
                Assert.Equal(Encoding.UTF8.GetBytes(originals[i].GetRawText()), Encoding.UTF8.GetBytes(entries[i].GetProperty("Legacy").GetRawText()));
                var row = rows[i];
                var key = new RecordWriteOperationKey(row.Tenant, row.ActorId, row.OperationId);
                Assert.Equal(settlements[i], await store.FindAsync(key));
                AssertOriginalReceipt(originals[i].GetProperty("Receipt"), (await store.FindAsync(key))!.Receipt);
                var current = (await store.FindAsync(row.Tenant, row.RecordId))!;
                Assert.Null(current.PublicationVersionId);
                Assert.Equal(row with { Body = default }, current with { Body = default });
                Assert.Equal(row.Body.ToArray(), current.Body.ToArray());
                var bytes = File.ReadAllBytes(PathName);
                var replay = await Append(store, row with { PublicationVersionId = "1.0.0" });
                Assert.Equal(RecordWriteCommitDisposition.Replayed, replay.Disposition);
                Assert.Equal(settlements[i].Receipt, replay.Receipt);
                AssertOriginalReceipt(originals[i].GetProperty("Receipt"), replay.Receipt);
                var conflict = await Append(store, row with { PublicationVersionId = "1.0.0", IntentDigest = "different-intent" });
                Assert.Equal(RecordWriteCommitDisposition.Conflict, conflict.Disposition);
                Assert.Equal(settlements[i].Receipt, conflict.Receipt);
                AssertOriginalReceipt(originals[i].GetProperty("Receipt"), conflict.Receipt);
                Assert.Equal(bytes, File.ReadAllBytes(PathName));
            }
        }
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    private static void AssertOriginalReceipt(JsonElement original, RecordWriteReceipt? actual)
    {
        Assert.NotNull(actual);
        Assert.Equal(original.GetProperty("RecordId").GetString(), actual.RecordId);
        Assert.Equal(original.GetProperty("OperationId").GetString(), actual.OperationId);
        Assert.Equal(original.GetProperty("RecordTypeId").GetString(), actual.RecordTypeId);
        Assert.Equal(original.GetProperty("Version").GetString(), actual.Version);
        Assert.Equal(original.GetProperty("DefinitionDigest").GetString(), actual.DefinitionDigest);
        Assert.Equal(original.GetProperty("Schema").GetString(), actual.Schema.Value);
        Assert.True(DateTimeOffset.Parse(original.GetProperty("RecordedAt").GetString()!, System.Globalization.CultureInfo.InvariantCulture)
            .EqualsExact(actual.RecordedAt));
    }

    [Fact]
    public async Task authentic_old_publications_and_cold_registries_bind_identical_current_rows_before_and_after_conversion()
    {
        var original = OldCopy();
        var host = RecordTypeDefinitionStoreTests.Host();
        foreach (var item in new[] { ("eam.asset-class", "1.0.0", 0L), ("eam.asset-class", "1.1.0", 2L), ("eam.meter-class", "1.0.0", 0L) })
        {
            var key = RecordTypeDefinitionStore.KeyOf("tenant-a", item.Item1);
            var body = File.ReadAllText(Fixture("Q31/publications/record-type." + item.Item1 + "@" + item.Item2 + ".json"));
            await host.Catalogue.SaveDraftAsync(new(key, item.Item2, item.Item2, body), item.Item3, "capture-draft-" + item.Item1 + item.Item2);
            await host.Catalogue.PublishAsync(key, item.Item2, item.Item3 + 1, "capture-publish-" + item.Item1 + item.Item2);
        }
        using var captured = JsonDocument.Parse(original);
        var store = new FileJournalRecordWriteStore(PathName);
        for (var phase = 0; phase < 2; phase++)
        {
            if (phase == 1) await Append(store);
            var bytes = File.ReadAllBytes(PathName);
            var cold = new InMemorySchemaRegistry(fieldKindRuntime: RecordWriteFieldRuntimeTests.FixtureKinds());
            var records = new RecordTypeDefinitionStore(host.Catalogue, host.Compiler, host.Defaults, cold,
                RecordTypeDefinitionStoreTests.Window, roles: RecordTypeDefinitionStoreTests.CreationRoles);
            var read = new RecordReadOperation(store, new AccessProvider(new ReadGate()), records, TimeProvider.System);
            foreach (var entry in captured.RootElement.GetProperty("Entries").EnumerateArray())
            {
                var row = entry.GetProperty("Row");
                var id = row.GetProperty("RecordId").GetString()!;
                var result = await read.ReadAsync(new("tenant-a", "reader"), new(id));
                Assert.True(result.Found);
                Assert.Equal(row.GetProperty("RecordTypeId").GetString(), result.Record!.RecordTypeId);
                Assert.Equal(row.GetProperty("Version").GetString(), result.Record.Version);
                Assert.Equal(row.GetProperty("DefinitionDigest").GetString(), result.Record.DefinitionDigest);
                Assert.Equal(row.GetProperty("Schema").GetString(), result.Record.Schema.Value);
                Assert.Equal(Convert.FromBase64String(row.GetProperty("Body").GetString()!), result.Record.Body.ToArray());
                Assert.True(DateTimeOffset.Parse(row.GetProperty("RecordedAt").GetString()!, System.Globalization.CultureInfo.InvariantCulture)
                    .EqualsExact(result.Record.RecordedAt));
                Assert.Null((await store.FindAsync("tenant-a", id))!.PublicationVersionId);
            }
            Assert.Equal(bytes, File.ReadAllBytes(PathName));
        }
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    private sealed class ReadGate : IAuthorizationDecider
    {
        public ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
            => ValueTask.FromResult(new AuthorizationDecisionEvidence(request, true, "None", "literal-read-grant", [], []));
    }

    [Theory]
    [InlineData("null")]
    [InlineData("missing")]
    [InlineData("unreadable")]
    public async Task legacy_unreadable_receipts_remain_unsupported_after_conversion(string variant)
    {
        OldCopy();
        var root = JsonNode.Parse(File.ReadAllBytes(PathName))!;
        var entry = root["Entries"]![0]!.AsObject();
        if (variant == "missing") entry.Remove("Receipt");
        else entry["Receipt"] = variant == "null" ? null : JsonValue.Create("old-unreadable");
        File.WriteAllText(PathName, root.ToJsonString());
        var store = new FileJournalRecordWriteStore(PathName);
        var row = entry["Row"]!;
        var key = new RecordWriteOperationKey(row["Tenant"]!.GetValue<string>(), row["ActorId"]!.GetValue<string>(), row["OperationId"]!.GetValue<string>());
        var before = await store.FindAsync(key);
        Assert.NotNull(before); Assert.Null(before.Receipt);
        var raw = entry.ToJsonString();
        await Append(store);
        Assert.Equal(before, await store.FindAsync(key));
        Assert.Null((await store.FindAsync(key))!.Receipt);
        using var after = JsonDocument.Parse(File.ReadAllBytes(PathName));
        Assert.Equal(raw, after.RootElement.GetProperty("Entries")[0].GetProperty("Legacy").GetRawText());
    }

    [Fact]
    public async Task cancellation_after_flush_keeps_original_and_retry_converts_once_then_replays()
    {
        var original = OldCopy();
        using var cancellation = new CancellationTokenSource();
        var reached = 0;
        var store = new FileJournalRecordWriteStore(PathName, () => { reached++; cancellation.Cancel(); });
        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Append(store, cancellationToken: cancellation.Token));
        Assert.Equal(cancellation.Token, error.CancellationToken); Assert.Equal(1, reached);
        Assert.Equal(original, File.ReadAllBytes(PathName)); Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
        var retry = new FileJournalRecordWriteStore(PathName);
        var created = await Append(retry);
        var converted = File.ReadAllBytes(PathName);
        var replay = await Append(new FileJournalRecordWriteStore(PathName));
        Assert.Equal(RecordWriteCommitDisposition.Created, created.Disposition);
        Assert.Equal(RecordWriteCommitDisposition.Replayed, replay.Disposition);
        Assert.Equal(created.Receipt, replay.Receipt); Assert.Equal(converted, File.ReadAllBytes(PathName));
    }

    [Fact]
    public async Task file_move_failure_at_the_pre_replace_boundary_preserves_source_and_retry()
    {
        var original = OldCopy();
        var reached = 0;
        var store = new FileJournalRecordWriteStore(PathName, () =>
        {
            reached++;
            // A real BCL move to an existing directory fails; the source journal remains untouched.
            File.Move(PathName, _directory);
        });
        var error = await Record.ExceptionAsync(() => Append(store));
        Assert.True(error is IOException or UnauthorizedAccessException);
        Assert.Equal(1, reached); Assert.Equal(original, File.ReadAllBytes(PathName));
        Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
        Assert.Equal(RecordWriteCommitDisposition.Created, (await Append(new FileJournalRecordWriteStore(PathName))).Disposition);
    }

    [Theory]
    [InlineData("a-ignored-invalid-utf8")]
    [InlineData("b-ignored-lone-surrogate")]
    public async Task authentic_old_reader_positive_inputs_still_read_but_conversion_refuses_without_repair(string variant)
    {
        var original = OldCopy("Q44/variants/" + variant + "/records.json");
        // The authenticated Q44 evidence records old5ec acceptance; this assertion executes the candidate /1 path.
        var store = new FileJournalRecordWriteStore(PathName);
        await Assert.ThrowsAsync<InvalidDataException>(() => Append(store));
        Assert.Equal(original, File.ReadAllBytes(PathName)); Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
    }

    [Theory]
    [InlineData("\"Ignored\":\"\\ud800\",")]
    [InlineData("\"Ignored\\ud800\":0,")]
    [InlineData("\"Ignored\":{\"nested\":[\"\\udc00\"]},")]
    [InlineData("\"Ignored\":{\"nested\\ud800\":[0]},")]
    public async Task invalid_unicode_in_ignored_root_and_nested_members_refuses_without_writes(string inserted)
    {
        var original = OldCopy();
        var poisoned = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(original).Insert(1, inserted));
        File.WriteAllBytes(PathName, poisoned);
        // Invalid root member names can refuse during inherited typed /1 decoding. Other ignored
        // Unicode reaches conversion; an earlier refusal is not evidence that its scanner ran.
        await Assert.ThrowsAsync<InvalidDataException>(async () =>
        {
            var store = new FileJournalRecordWriteStore(PathName);
            await Append(store);
        });
        Assert.Equal(poisoned, File.ReadAllBytes(PathName)); Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("\u0085\u3000")]
    public async Task a_new_invalid_binding_never_creates_files_or_converts_a_legacy_journal(string? publication)
    {
        var original = OldCopy();
        var store = new FileJournalRecordWriteStore(PathName);
        await Assert.ThrowsAsync<InvalidOperationException>(() => Append(store, Row() with { PublicationVersionId = publication }));
        Assert.Equal(original, File.ReadAllBytes(PathName)); Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
    }

    [Fact]
    public async Task every_invalid_encoder_vector_leaves_the_authentic_old_journal_unchanged_on_new_write()
    {
        var original = OldCopy();
        using var vectors = JsonDocument.Parse(File.ReadAllBytes(Fixture("RecordJournalBinding-v2-vectors.json")));
        foreach (var vector in vectors.RootElement.GetProperty("invalid_inputs").EnumerateArray())
        {
            var error = await Record.ExceptionAsync(async () =>
            {
                var row = FromInputs(vector.GetProperty("inputs"));
                await Append(new FileJournalRecordWriteStore(PathName), row);
            });
            Assert.True(error is InvalidOperationException or ArgumentException, vector.GetProperty("id").GetString());
            Assert.Equal(original, File.ReadAllBytes(PathName)); Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
        }
    }

    [Fact]
    public async Task a_valid_legacy_downgrade_is_accepted_and_loses_the_bound_operation_documenting_the_cutover_hazard()
    {
        var old = OldCopy();
        await Append(new FileJournalRecordWriteStore(PathName));
        Assert.NotNull(await new FileJournalRecordWriteStore(PathName).FindAsync(new RecordWriteOperationKey("acme", "alice", "new-operation")));
        // Models an old process renaming a valid previously loaded /1 snapshot over /2. No downgrade detector is claimed.
        File.WriteAllBytes(PathName, old);
        var downgraded = new FileJournalRecordWriteStore(PathName);
        Assert.Null(await downgraded.FindAsync(new RecordWriteOperationKey("acme", "alice", "new-operation")));
        Assert.Equal(old, File.ReadAllBytes(PathName));
    }

    [Fact]
    public async Task Legacy_depth_64_converts_and_reopens_without_losing_rows_or_receipts()
    {
        var original = OldCopy();
        var depth64 = LegacyWithIgnoredArrays(original, 61);
        using var source = JsonDocument.Parse(depth64);
        var originals = source.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
        Assert.Equal(4, originals.Length);
        File.WriteAllBytes(PathName, depth64);
        var store = new FileJournalRecordWriteStore(PathName);
        var rows = new List<RecordWriteRow>();
        foreach (var entry in originals)
        {
            var row = entry.GetProperty("Row");
            rows.Add((await store.FindAsync(row.GetProperty("Tenant").GetString()!,
                row.GetProperty("RecordId").GetString()!))!);
        }
        await AssertDepthLegacyRows(store, originals, rows);
        Assert.Equal(depth64, File.ReadAllBytes(PathName));

        for (var append = 0; append < 2; append++)
        {
            var added = Row("depth-record-" + append, "depth-operation-" + append);
            var committed = await Append(store, added);
            Assert.Equal(RecordWriteCommitDisposition.Created, committed.Disposition);
            Assert.Equal(added.RecordId, committed.Receipt!.RecordId);
            var converted = File.ReadAllBytes(PathName);
            AssertDepthPrefix(depth64, converted, 5 + append);
            store = new FileJournalRecordWriteStore(PathName);
            await AssertDepthLegacyRows(store, originals, rows);
            for (var retained = 0; retained <= append; retained++)
            {
                var expected = Row("depth-record-" + retained, "depth-operation-" + retained);
                var current = await store.FindAsync("acme", expected.RecordId);
                Assert.NotNull(current);
                Assert.Equal(expected with { Body = default }, current with { Body = default });
                Assert.Equal("{}"u8.ToArray(), current.Body.ToArray());
                var settlement = await store.FindAsync(new RecordWriteOperationKey("acme", "alice", expected.OperationId));
                Assert.NotNull(settlement);
                Assert.NotNull(settlement.Receipt);
                Assert.Equal(expected.RecordId, settlement.Receipt.RecordId);
                Assert.Equal(expected.OperationId, settlement.Receipt.OperationId);
            }
            Assert.Equal(converted, File.ReadAllBytes(PathName));
        }
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    [Fact]
    public async Task Legacy_depth_65_remains_refused_by_every_journal_path()
    {
        var original = OldCopy();
        var depth65 = LegacyWithIgnoredArrays(original, 62);
        Assert.ThrowsAny<JsonException>(() => { using var document = JsonDocument.Parse(depth65); });
        await AllPaths(depth65, false);
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    [Fact]
    public async Task Independent_v2_depth_65_is_readable_replayable_and_appendable()
    {
        var original = OldCopy();
        var legacy64 = LegacyWithIgnoredArrays(original, 61);
        var bound65 = WrapDepthLegacy(legacy64);
        using var source = JsonDocument.Parse(legacy64);
        var originals = source.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
        File.WriteAllBytes(PathName, bound65);
        var store = new FileJournalRecordWriteStore(PathName);
        var rows = new List<RecordWriteRow>();
        foreach (var entry in originals)
        {
            var row = entry.GetProperty("Row");
            rows.Add((await store.FindAsync(row.GetProperty("Tenant").GetString()!,
                row.GetProperty("RecordId").GetString()!))!);
        }
        await AssertDepthLegacyRows(store, originals, rows);
        Assert.Equal(bound65, File.ReadAllBytes(PathName));
        AssertDepthPrefix(legacy64, bound65, 5);
        var added = Row("independent-depth-record", "independent-depth-operation");
        var committed = await Append(store, added);
        Assert.Equal(RecordWriteCommitDisposition.Created, committed.Disposition);
        Assert.Equal("independent-depth-record", committed.Receipt!.RecordId);
        var appended = File.ReadAllBytes(PathName);
        AssertDepthPrefix(legacy64, appended, 6);
        store = new FileJournalRecordWriteStore(PathName);
        await AssertDepthLegacyRows(store, originals, rows);
        var current = await store.FindAsync("acme", "independent-depth-record");
        Assert.NotNull(current);
        Assert.Equal(added with { Body = default }, current with { Body = default });
        Assert.Equal("{}"u8.ToArray(), current.Body.ToArray());
        Assert.Equal(appended, File.ReadAllBytes(PathName));
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    [Fact]
    public async Task Independent_v2_depth_66_is_refused_by_every_journal_path()
    {
        var original = OldCopy();
        var depth66 = WrapDepthLegacy(LegacyWithIgnoredArrays(original, 62));
        Assert.ThrowsAny<JsonException>(() =>
        {
            using var document = JsonDocument.Parse(depth66, new JsonDocumentOptions { MaxDepth = 65 });
        });
        await AllPaths(depth66, false);
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    [Fact]
    public async Task Commit_refuses_an_overdepth_replacement_before_publication()
    {
        var original = OldCopy();
        var reached = 0;
        var store = new FileJournalRecordWriteStore(PathName, () => reached++);
        var depth66 = WrapDepthLegacy(LegacyWithIgnoredArrays(original, 62));
        File.WriteAllBytes(PathName, depth66);
        await Assert.ThrowsAsync<InvalidDataException>(() =>
            Append(store, Row("refused-depth-record", "refused-depth-operation")));
        Assert.Equal(0, reached);
        Assert.Equal(depth66, File.ReadAllBytes(PathName));
        Assert.Empty(Directory.GetFiles(_directory, "*.tmp"));
        Assert.Equal(original, File.ReadAllBytes(Fixture("Q31/journal/records.json")));
    }

    private static byte[] LegacyWithIgnoredArrays(byte[] original, int arrays)
    {
        using var document = JsonDocument.Parse(original);
        var first = document.RootElement.GetProperty("Entries")[0].GetRawText();
        var extended = first[..^1] + ",\"IgnoredDepth\":" + new string('[', arrays) +
            "0" + new string(']', arrays) + "}";
        return Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(original)
            .Replace(first, extended, StringComparison.Ordinal));
    }

    private static byte[] WrapDepthLegacy(byte[] legacy)
    {
        using var document = JsonDocument.Parse(legacy, new JsonDocumentOptions { MaxDepth = 65 });
        var entries = document.RootElement.GetProperty("Entries").EnumerateArray()
            .Select(entry => "{\"Tag\":\"legacy/1\",\"Legacy\":" + entry.GetRawText() + "}");
        return Encoding.UTF8.GetBytes("{\"Format\":\"records-write-file-journal/2\",\"LegacyEntryCount\":4,\"Entries\":[" +
            string.Join(",", entries) + "," + Bound().ToJsonString() + "]}");
    }

    private static void AssertDepthPrefix(byte[] legacy, byte[] converted, int count)
    {
        using var original = JsonDocument.Parse(legacy);
        using var document = JsonDocument.Parse(converted, new JsonDocumentOptions { MaxDepth = 65 });
        Assert.Equal("records-write-file-journal/2", document.RootElement.GetProperty("Format").GetString());
        Assert.Equal(4, document.RootElement.GetProperty("LegacyEntryCount").GetInt32());
        var oldEntries = original.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
        var entries = document.RootElement.GetProperty("Entries").EnumerateArray().ToArray();
        Assert.Equal(4, oldEntries.Length);
        Assert.Equal(count, entries.Length);
        for (var i = 0; i < 4; i++)
        {
            Assert.Equal("legacy/1", entries[i].GetProperty("Tag").GetString());
            Assert.Equal(Encoding.UTF8.GetBytes(oldEntries[i].GetRawText()),
                Encoding.UTF8.GetBytes(entries[i].GetProperty("Legacy").GetRawText()));
        }
    }

    private async Task AssertDepthLegacyRows(FileJournalRecordWriteStore store, JsonElement[] originals,
        IReadOnlyList<RecordWriteRow> rows)
    {
        for (var i = 0; i < 4; i++)
        {
            var original = originals[i].GetProperty("Row");
            var tenant = original.GetProperty("Tenant").GetString()!;
            var recordId = original.GetProperty("RecordId").GetString()!;
            var key = new RecordWriteOperationKey(tenant, original.GetProperty("ActorId").GetString()!,
                original.GetProperty("OperationId").GetString()!);
            var settlement = await store.FindAsync(key);
            Assert.NotNull(settlement);
            AssertOriginalReceipt(originals[i].GetProperty("Receipt"), settlement.Receipt);
            var current = await store.FindAsync(tenant, recordId);
            Assert.NotNull(current);
            Assert.Equal(tenant, current.Tenant);
            Assert.Equal(recordId, current.RecordId);
            Assert.Null(current.PublicationVersionId);
            Assert.Equal(rows[i] with { Body = default }, current with { Body = default });
            Assert.Equal(Convert.FromBase64String(original.GetProperty("Body").GetString()!), current.Body.ToArray());
            var before = File.ReadAllBytes(PathName);
            var replay = await Append(store, rows[i] with { PublicationVersionId = "1.0.0" });
            Assert.Equal(RecordWriteCommitDisposition.Replayed, replay.Disposition);
            AssertOriginalReceipt(originals[i].GetProperty("Receipt"), replay.Receipt);
            var conflict = await Append(store, rows[i] with
            {
                PublicationVersionId = "1.0.0",
                IntentDigest = "different-depth-intent"
            });
            Assert.Equal(RecordWriteCommitDisposition.Conflict, conflict.Disposition);
            AssertOriginalReceipt(originals[i].GetProperty("Receipt"), conflict.Receipt);
            Assert.Equal(before, File.ReadAllBytes(PathName));
        }
    }

    // T-1339 journal format 4 (ADR-0219 decision 12; Question 69: the binding is persisted with the row). Every journal here
    // is one the store itself wrote from rows staged straight into it. Each test then edits only what the row's binding hash
    // does not cover (the root Format, an entry's Tag, or a member that must be absent), and first shows that the same
    // journal rewritten without that edit still loads, so only the check under test can refuse it. Oracle: the format
    // names and tags are literals from the journal grammar; a refused journal is invalid data and is left unchanged.
    private static readonly DateTimeOffset T1339At = new(2030, 1, 2, 3, 4, 5, TimeSpan.Zero);

    private static async Task T1339CommitAsync(FileJournalRecordWriteStore store, string id, string? source, string type,
        string? operation = null)
    {
        var op = operation ?? "op-" + id;
        var key = new RecordWriteOperationKey("tenant-a", "host-a", op);
        await using var transaction = await store.BeginAsync();
        await transaction.StageOperationAsync(new(id, key.IdempotencyKey, "intent-" + op));
        await transaction.StageRecordAsync(new RecordWriteRow("tenant-a", id, type, "1.0.0", new string('a', 64),
            new SchemaId("schema:fixture"), "host-a", op, null, "records-write-intent/1", "intent-" + op, "{}"u8.ToArray(), T1339At)
        { PublicationVersionId = "1.0.0", HostIdentitySource = source });
        await transaction.StageAuditAsync(new("audit-" + op, "host-a", T1339At, "{}"u8.ToArray()));
        Assert.Equal(RecordWriteCommitDisposition.Created, (await transaction.CommitAsync()).Disposition);
    }

    private JsonObject T1339Journal() => JsonNode.Parse(File.ReadAllBytes(PathName))!.AsObject();

    private async Task T1339LoadsAsync(JsonObject journal)
    {
        File.WriteAllText(PathName, journal.ToJsonString());
        Assert.Null(await new FileJournalRecordWriteStore(PathName).FindAsync("tenant-a", "absent"));
    }

    private async Task T1339RefusedAsync(JsonObject journal)
    {
        File.WriteAllText(PathName, journal.ToJsonString());
        var bytes = File.ReadAllBytes(PathName);
        await Assert.ThrowsAsync<InvalidDataException>(() => new FileJournalRecordWriteStore(PathName).FindAsync("tenant-a", "absent").AsTask());
        Assert.Equal(bytes, File.ReadAllBytes(PathName));
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_v4_journal_without_a_provisioned_row_is_refused()
    {
        await T1339CommitAsync(new FileJournalRecordWriteStore(PathName), "asset-1", null, "eam.asset-class");
        var journal = T1339Journal();
        Assert.Equal("records-write-file-journal/2", (string?)journal["Format"]);
        await T1339LoadsAsync(journal);

        journal["Format"] = "records-write-file-journal/4";
        await T1339RefusedAsync(journal);
    }

    [Theory]
    [Trait("Holds", "T-1339")]
    [InlineData("records-write-file-journal/2")]
    [InlineData("records-write-file-journal/3")]
    public async Task T1339_a_provisioned_entry_is_refused_in_a_journal_of_another_format(string format)
    {
        await T1339CommitAsync(new FileJournalRecordWriteStore(PathName), "party-1", "People", "platform.party");
        // A format-3 journal is a temporal journal, so that row also carries the reference temporal event: without it a
        // format-3 journal is refused for having no temporal entry, and the row would not isolate the provisioned tag.
        if (format == "records-write-file-journal/3")
            Assert.Equal(RecordTemporalCommitDisposition.Created, (await FileJournalRecordTemporalTests.AppendTemporal(
                new FileJournalRecordWriteStore(PathName, TimeProvider.System), FileJournalRecordTemporalTests.Event("r1"))).Disposition);
        var journal = T1339Journal();
        Assert.Equal("records-write-file-journal/4", (string?)journal["Format"]);
        Assert.Equal("provisioned/4", (string?)journal["Entries"]![0]!["Tag"]);
        await T1339LoadsAsync(journal);

        journal["Format"] = format;
        await T1339RefusedAsync(journal);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_bound_v2_entry_that_carries_an_identity_source_is_refused()
    {
        await T1339CommitAsync(new FileJournalRecordWriteStore(PathName), "party-1", "People", "platform.party");
        var journal = T1339Journal();
        await T1339LoadsAsync(journal);

        journal["Entries"]![0]!["Tag"] = "bound/2";
        await T1339RefusedAsync(journal);
    }

    [Fact]
    [Trait("Holds", "T-1339")]
    public async Task T1339_a_provisioned_entry_without_an_identity_source_is_refused()
    {
        // The first entry is an ordinary row with its ordinary binding; the second keeps the journal a format-4 journal.
        var store = new FileJournalRecordWriteStore(PathName);
        await T1339CommitAsync(store, "asset-1", null, "eam.asset-class");
        await T1339CommitAsync(store, "party-1", "People", "platform.party");
        var journal = T1339Journal();
        Assert.Equal(["bound/2", "provisioned/4"], journal["Entries"]!.AsArray().Select(entry => (string?)entry!["Tag"]));
        await T1339LoadsAsync(journal);

        journal["Entries"]![0]!["Tag"] = "provisioned/4";
        journal["Entries"]![0]!["Row"]!["HostIdentitySource"] = null;
        await T1339RefusedAsync(journal);
    }

    [Theory]
    [Trait("Holds", "T-1339")]
    [InlineData("platform.party", "People")]
    [InlineData("eam.asset-class", null)]
    public async Task T1339_a_v4_journal_with_two_rows_for_one_identity_is_refused(string otherType, string? otherSource)
    {
        // Questions 59 and 69: one tenant and record id has one row and one binding. The store never writes a second row
        // for a provisioned journal's identity (its commit refuses it), so a format-4 journal that holds two is not one it
        // wrote, and it is refused at load rather than at a later read. The second entry is a valid entry the store wrote
        // into another journal, under another operation key; the control shows that entry joins cleanly under another id.
        await T1339CommitAsync(new FileJournalRecordWriteStore(PathName), "party-1", "People", "platform.party", "op-1");
        var journal = T1339Journal();
        var other = Path.Combine(_directory, "other.json");
        await T1339CommitAsync(new FileJournalRecordWriteStore(other), "party-2", otherSource, otherType, "op-2");
        var distinct = JsonNode.Parse(File.ReadAllBytes(other))!["Entries"]![0]!.DeepClone();
        await T1339CommitAsync(new FileJournalRecordWriteStore(other + ".same"), "party-1", otherSource, otherType, "op-2");
        var duplicate = JsonNode.Parse(File.ReadAllBytes(other + ".same"))!["Entries"]![0]!.DeepClone();

        var control = journal.DeepClone().AsObject();
        control["Entries"]!.AsArray().Add(distinct);
        await T1339LoadsAsync(control);

        journal["Entries"]!.AsArray().Add(duplicate);
        await T1339RefusedAsync(journal);
    }

    public void Dispose() { if (Directory.Exists(_directory)) Directory.Delete(_directory, true); }
}
