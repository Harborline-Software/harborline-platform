using System.Text;
using System.Text.Json.Nodes;
using Harborline.Foundation.Authorization;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// records-eng-35 (DES-0015; ADR-0207 decisions 7 and 8; T-617/hidden-reference-target) through real Records writes and
/// the real file journal: a by-id, as_of or history read never reveals a reference target the reader may not read now.
/// Only the authorization verdict and the clock are host fixtures. Oracles: the work order's redaction shape (one omitted,
/// many filtered in stored order, a Structured List row with a hidden part dropped whole), "hidden and absent are
/// byte-identical", "as_of picks the revision, never the grants", and "a reader who may read every target sees the
/// stored bytes".
/// </summary>
public sealed class RecordHiddenReferenceTargetTests
{
    private const string Party = "eam.party";
    private const string Ticket = "eam.ticket";
    private const string Equipment = "eam.equipment";
    private static readonly DateTimeOffset T0 = new(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset T1 = T0.AddDays(1);
    private static readonly DateTimeOffset T2 = T0.AddDays(2);

    [Fact]
    public async Task records_eng_35_hidden_required_condition_input_does_not_change_redaction_shape()
    {
        using var f = await Fixture.Create(watchersCondition: "{\"!!\":[{\"var\":\"owner\"}]}");
        var hiddenOwner = await f.WriteTicket("hidden-owner", new JsonObject { ["owner"] = Ref(Party, f.B), ["watchers"] = new JsonArray(Ref(Party, f.B)) });
        var unsetOwner = await f.WriteTicket("unset-owner", new JsonObject { ["watchers"] = new JsonArray(Ref(Party, f.B)) });
        f.Clock.Now = T2;
        f.Hide(f.B);
        var actual = await Reads(f.Reader(), f, hiddenOwner, T2);
        var twin = await Reads(f.Reader(), f, unsetOwner, T2);
        for (var i = 0; i < actual.Length; i++)
        {
            Assert.Equal("{}", Encoding.UTF8.GetString(actual[i]));
            Assert.Equal(twin[i], actual[i]);
        }
    }

    [Fact]
    public async Task records_eng_35_date_condition_does_not_change_redaction_shape_with_read_time()
    {
        using var f = await Fixture.Create(watchersCondition: "{\"==\":[{\"date.today\":[]},\"2030-01-03\"]}");
        var hidden = await f.WriteTicket("dated-hidden", new JsonObject { ["watchers"] = new JsonArray(Ref(Party, f.B)) });
        var unset = await f.WriteTicket("dated-unset", new JsonObject());
        f.Hide(f.B);
        f.Clock.Now = T0;
        var earlier = await Reads(f.Reader(), f, hidden, T0);
        f.Clock.Now = T2;
        var later = await Reads(f.Reader(), f, hidden, T2);
        var twin = await Reads(f.Reader(), f, unset, T2);
        for (var i = 0; i < later.Length; i++)
        {
            Assert.Equal("{}", Encoding.UTF8.GetString(later[i]));
            Assert.Equal(earlier[i], later[i]);
            Assert.Equal(twin[i], later[i]);
        }
    }

    [Fact]
    public async Task records_eng_35_optional_all_hidden_arrays_are_indistinguishable_from_unset_on_every_read()
    {
        using var f = await Fixture.Create();
        var hidden = await f.WriteTicket("hidden-arrays", new JsonObject {
            ["fleet"] = new JsonArray(),
            ["watchers"] = new JsonArray(Ref(Party, f.B)),
            ["parties"] = new JsonArray(new JsonObject { ["id"] = "r1", ["role"] = "assignee", ["party"] = Ref(Party, f.B) }) });
        var unset = await f.WriteTicket("unset-arrays", new JsonObject { ["fleet"] = new JsonArray() });
        f.Clock.Now = T2;
        f.Hide(f.B);
        var actual = await Reads(f.Reader(), f, hidden, T2);
        var expected = await Reads(f.Reader(), f, unset, T2);
        Assert.Equal(expected.Length, actual.Length);
        for (var i = 0; i < actual.Length; i++)
        {
            Assert.Equal("{\"fleet\":[]}", Encoding.UTF8.GetString(actual[i]));
            Assert.Equal(expected[i], actual[i]);
        }
    }

    [Fact]
    public async Task records_eng_35_stored_empty_and_partially_hidden_arrays_keep_their_shape_and_order_on_every_read()
    {
        using var f = await Fixture.Create();
        var empty = await f.WriteTicket("empty-arrays", new JsonObject { ["watchers"] = new JsonArray(), ["parties"] = new JsonArray() });
        var mixed = await f.WriteTicket("mixed-watchers", new JsonObject { ["watchers"] = new JsonArray(Ref(Party, f.A), Ref(Party, f.B), Ref(Party, f.C)) });
        f.Clock.Now = T2;
        f.Hide(f.B);
        var stored = (await f.Store.FindAsync(Fixture.TenantId, empty))!.Body.ToArray();
        Assert.All(await Reads(f.Reader(), f, empty, T2), body => Assert.Equal(stored, body));
        Assert.All(await Reads(f.Reader(), f, mixed, T2), body => Same(new JsonObject {
            ["watchers"] = new JsonArray(Ref(Party, f.A), Ref(Party, f.C)) }, body));
    }

    [Fact]
    public async Task records_eng_35_required_condition_and_minimum_rows_omit_all_hidden_arrays_on_every_read()
    {
        using var f = await Fixture.Create(requiredArrays: true);
        var id = await f.WriteTicket("required-arrays", new JsonObject {
            ["watchers"] = new JsonArray(Ref(Party, f.B)),
            ["parties"] = new JsonArray(new JsonObject { ["id"] = "r1", ["role"] = "assignee", ["party"] = Ref(Party, f.B) }) });
        f.Clock.Now = T2;
        f.Hide(f.B);
        Assert.All(await Reads(f.Reader(), f, id, T2), body => Assert.Equal("{}", Encoding.UTF8.GetString(body)));
    }

    [Fact]
    public async Task records_eng_35_current_read_redacts_hidden_type_and_class_targets_in_one_many_and_list_rows()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Hide(f.B);

        var read = await f.Reader().ReadAsync(f.Scope, new(f.TicketId));

        Assert.True(read.Found, read.Refusal);
        Assert.Equal(f.TicketId, read.Decision!.RecordId);
        Same(f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]), read.Record!.Body);
        Assert.DoesNotContain(f.B, Encoding.UTF8.GetString(read.Record.Body.Span), StringComparison.Ordinal);
        // One gate question for the record and one per distinct target, each at the read's single instant.
        Assert.Equal(new[] { f.TicketId, f.A, f.B, f.C }.Order(StringComparer.Ordinal),
            f.Gate.Requests.Select(r => r.Record.Id).Order(StringComparer.Ordinal));
        Assert.All(f.Gate.Requests, r => Assert.Equal(T2, r.At));
    }

    [Fact]
    public async Task records_eng_35_as_of_read_redacts_hidden_targets_and_targets_with_no_revision_at_as_of()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Hide(f.B);

        var read = await f.Reader().ReadAtAsync(f.Scope, new(f.TicketId, T0));

        Assert.Equal(RecordTemporalReadStatus.Found, read.Status);
        Assert.Equal(f.TicketId, read.Decision!.RecordId);
        // C is readable but has no revision at T0, so that read cannot serve it.
        Same(f.Expected(owner: null, holder: null, watchers: [f.A], fleet: [f.A]), read.Record!.Record.Body);
        Assert.Equal(new[] { f.TicketId, f.A, f.B }.Order(StringComparer.Ordinal),
            f.Gate.Requests.Select(r => r.Record.Id).Order(StringComparer.Ordinal));
        Assert.All(f.Gate.Requests, r => Assert.Equal(T2, r.At));
    }

    [Fact]
    public async Task records_eng_35_history_read_redacts_every_revision_with_one_question_per_target()
    {
        using var f = await Fixture.Create();
        await f.AmendTicket(owner: f.A);
        f.Clock.Now = T2;
        f.Hide(f.B);
        var lookups = new CountingStore(f.Store);

        var history = await f.Reader(lookups).ReadHistoryAsync(f.Scope, f.TicketId);

        Assert.Equal(RecordTemporalReadStatus.Found, history.Status);
        Assert.Equal(2, history.Records.Count);
        Assert.All(history.Decisions, d => Assert.Equal(f.TicketId, d.RecordId));
        Same(f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]), history.Records[0].Record.Body);
        Same(f.Expected(owner: f.A, holder: null, watchers: [f.A, f.C], fleet: [f.A]), history.Records[1].Record.Body);
        foreach (var target in new[] { f.A, f.B, f.C })
        {
            Assert.Equal(1, lookups.Finds[target]);
            Assert.Single(f.Gate.Requests, r => r.Record.Id == target);
        }
    }

    [Fact]
    public async Task records_eng_35_a_hidden_target_and_an_absent_target_redact_byte_for_byte_alike_in_every_read()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var onlyOwner = await f.WriteTicket("only-owner", new JsonObject { ["owner"] = Ref(Party, f.B) });
        var neverSet = await f.WriteTicket("never-set", []);

        f.Hide(f.B);
        var hidden = await Reads(f.Reader(), f, f.TicketId);
        var hiddenOwner = (await f.Reader().ReadAsync(f.Scope, new(onlyOwner))).Record!.Body.ToArray();
        f.Hide();
        var absentReader = f.Reader(new AbsentStore(f.Store, f.B));
        var absent = await Reads(absentReader, f, f.TicketId);
        var absentOwner = (await absentReader.ReadAsync(f.Scope, new(onlyOwner))).Record!.Body.ToArray();
        var unset = (await f.Reader().ReadAsync(f.Scope, new(neverSet))).Record!.Body.ToArray();

        Assert.Equal(hidden.Length, absent.Length);
        for (var i = 0; i < hidden.Length; i++) Assert.Equal(hidden[i], absent[i]);
        Assert.Equal(hiddenOwner, absentOwner);
        Assert.Equal(unset, hiddenOwner); // For a field that may be empty, hidden, absent and never set are one shape.
        Assert.Equal("{}", Encoding.UTF8.GetString(hiddenOwner));
    }

    [Fact]
    public async Task records_eng_35_a_grant_held_at_as_of_and_since_lost_reveals_nothing()
    {
        using var f = await Fixture.Create();
        // The reader could read B before T1 and cannot now.
        f.Gate.Predicate = r => r.Operation != "records:read" || r.Record.Id != f.B || r.At < T1;
        f.Clock.Now = T0;
        var then = await f.Reader().ReadAtAsync(f.Scope, new(f.TicketId, T0));
        Same(f.Expected(owner: f.B, holder: f.B, watchers: [f.A, f.B], fleet: [f.B, f.A], partyB: true, assetB: true),
            then.Record!.Record.Body);
        f.Gate.Requests.Clear();
        f.Clock.Now = T2;

        var now = await f.Reader().ReadAtAsync(f.Scope, new(f.TicketId, T0));
        var history = await f.Reader().ReadHistoryAsync(f.Scope, f.TicketId);

        Same(f.Expected(owner: null, holder: null, watchers: [f.A], fleet: [f.A]), now.Record!.Record.Body);
        Same(f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]), Assert.Single(history.Records).Record.Body);
        Assert.All(f.Gate.Requests, r => Assert.Equal(T2, r.At));
    }

    [Fact]
    public async Task records_eng_35_a_reader_who_may_read_every_target_gets_the_stored_bytes_in_every_read()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var stored = (await f.Store.FindAsync(Fixture.TenantId, f.TicketId))!.Body.ToArray();

        var reads = await Reads(f.Reader(), f, f.TicketId, asOf: T2);

        Assert.All(reads, body => Assert.Equal(stored, body));
        Same(f.Expected(owner: f.B, holder: f.B, watchers: [f.A, f.B, f.C], fleet: [f.B, f.A], partyB: true, assetB: true), stored);
    }

    [Fact]
    public async Task records_eng_35_target_faults_redact_and_never_throw_or_refuse_the_read()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Gate.Predicate = r => r.Record.Id == f.B ? throw new InvalidOperationException("target gate fault") : true;
        var expected = f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]);

        Same(expected, (await f.Reader().ReadAsync(f.Scope, new(f.TicketId))).Record!.Body);

        f.Gate.Predicate = null;
        // The store answers B's id with another record's row: an identity mismatch from the store.
        var swapped = f.Reader(new SwappedStore(f.Store, f.B, f.A));
        Same(expected, (await swapped.ReadAsync(f.Scope, new(f.TicketId))).Record!.Body);
        Same(expected, Assert.Single((await swapped.ReadHistoryAsync(f.Scope, f.TicketId)).Records).Record.Body);
    }

    [Fact]
    public async Task records_eng_35_the_referring_records_refusal_and_miss_are_unchanged_and_ask_nothing_about_targets()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Gate.Predicate = r => r.Record.Id != f.TicketId;

        var denied = await f.Reader().ReadAsync(f.Scope, new(f.TicketId));
        var deniedAt = await f.Reader().ReadAtAsync(f.Scope, new(f.TicketId, T0));
        var deniedHistory = await f.Reader().ReadHistoryAsync(f.Scope, f.TicketId);
        var miss = await f.Reader().ReadAsync(f.Scope, new("no-such-ticket"));

        Assert.Null(denied.Record);
        Assert.Equal("TemporalDenied", denied.Refusal);
        Assert.Equal(f.TicketId, denied.Decision!.RecordId);
        Assert.Equal(RecordTemporalReadStatus.Refused, deniedAt.Status);
        Assert.Equal(RecordTemporalReadStatus.Refused, deniedHistory.Status);
        Assert.Empty(deniedHistory.Records);
        Assert.Equal("records.read.not_found", miss.Refusal);
        Assert.All(f.Gate.Requests, r => Assert.Equal(f.TicketId, r.Record.Id));
    }

    [Fact]
    public async Task records_eng_35_a_gate_denying_a_target_with_no_reason_redacts_it_in_every_read()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var reader = f.Reader(gate: new NoReasonGate(f.Gate, r => r.Record.Id == f.B));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, body => Same(f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]), body));
    }

    [Fact]
    public async Task records_eng_35_a_gate_denying_the_referring_revision_with_no_reason_never_admits_it()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var reader = f.Reader(gate: new NoReasonGate(f.Gate, r => r.Record.Id == f.TicketId));

        var at = await Assert.ThrowsAsync<InvalidOperationException>(() => reader.ReadAtAsync(f.Scope, new(f.TicketId, T2)).AsTask());
        var history = await Assert.ThrowsAsync<InvalidOperationException>(() => reader.ReadHistoryAsync(f.Scope, f.TicketId).AsTask());
        Assert.Equal("The gate denied without a reason.", at.Message);
        Assert.Equal("The gate denied without a reason.", history.Message);
        Assert.Null((await reader.ReadAsync(f.Scope, new(f.TicketId))).Record);
    }

    [Theory]
    [InlineData("bad", "The committed record publication binding is invalid.")]
    [InlineData("0000000000000000000000000000000000000000000000000000000000000000", "The record's publication evidence does not match its published version.")]
    public async Task records_eng_35_invalid_referring_publication_binding_throws_its_direct_read_error(string digest, string message)
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { DefinitionDigest = digest } : row));

        var error = await Assert.ThrowsAsync<InvalidDataException>(() => reader.ReadAsync(f.Scope, new(f.TicketId)).AsTask());

        Assert.Equal(message, error.Message);
    }

    [Theory]
    [InlineData("object")]
    [InlineData("string-row")]
    [InlineData("duplicate-member")]
    [InlineData("many-object")]
    public async Task records_eng_35_a_body_that_disagrees_with_its_schema_withholds_every_reference_field_and_never_throws(string shape)
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Hide(f.B);
        var stored = f.Expected(owner: f.B, holder: f.B, watchers: [f.A, f.B, f.C], fleet: [f.B, f.A], partyB: true, assetB: true);
        stored["note"] = "kept"; // Not in the schema and not reference-capable: the withholding leaves it.
        // A list whose every part is a reference is reference-capable too.
        stored["pairs"] = new JsonArray(new JsonObject { ["id"] = "p1", ["from"] = Ref(Party, f.B), ["to"] = Ref(Party, f.A) });
        var body = shape switch
        {
            "object" => Set(stored, "parties", new JsonObject { ["id"] = "r1", ["role"] = "assignee", ["party"] = Ref(Party, f.B) }),
            "string-row" => Set(stored, "parties", new JsonArray("row")),
            "many-object" => Set(stored, "watchers", Ref(Party, f.A)),
            _ => Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(Set(stored, "owner", "DUPLICATE")).Replace("\"DUPLICATE\"",
                $"{{\"type\":\"{Party}\",\"id\":\"{f.A}\",\"id\":\"{f.B}\"}}", StringComparison.Ordinal)),
        };
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { Body = body } : row));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, read => Same(new JsonObject { ["note"] = "kept" }, read));
    }

    [Fact]
    public async Task records_eng_35_fault_after_redaction_withholds_remaining_reference_fields()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        f.Hide(f.B);
        var bytes = Encoding.UTF8.GetBytes($"{{\"owner\":{{\"type\":\"{Party}\",\"id\":\"{f.B}\"}},\"holder\":{{\"type\":\"{Party}\",\"id\":\"{f.A}\",\"id\":\"{f.B}\"}},\"note\":\"kept\"}}");
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { Body = bytes } : row));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, read => Same(new JsonObject { ["note"] = "kept" }, read));
    }

    [Fact]
    public async Task records_eng_35_as_of_read_redacts_a_target_written_without_temporal_provenance()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var ordinary = await f.SeedOrdinary("party-ordinary");
        var ticket = await f.WriteTicket("ordinary-owner", new JsonObject { ["owner"] = Ref(Party, ordinary) });

        var current = await f.Reader().ReadAsync(f.Scope, new(ticket));
        var at = await f.Reader().ReadAtAsync(f.Scope, new(ticket, T2));

        Same(new JsonObject { ["owner"] = Ref(Party, ordinary) }, current.Record!.Body);
        Same(new JsonObject(), at.Record!.Record.Body);
    }

    [Fact]
    public async Task records_eng_35_a_target_row_from_another_tenant_or_identity_redacts_instead_of_borrowing_its_verdict()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var ordinary = await f.SeedOrdinary("party-ordinary");
        var named = await f.WriteTicket("named-b", new JsonObject { ["owner"] = Ref(Party, f.B) });
        var foreign = await f.WriteTicket("named-ordinary", new JsonObject { ["owner"] = Ref(Party, ordinary) });

        // Ordinary rows skip the temporal identity check, so only the target check stands between them and the body.
        var swapped = await f.Reader(new SwappedStore(f.Store, f.B, ordinary)).ReadAsync(f.Scope, new(named));
        var moved = await f.Reader(new MapStore(f.Store, row => row.RecordId == ordinary ? row with { Tenant = "another-tenant" } : row))
            .ReadAsync(f.Scope, new(foreign));

        Same(new JsonObject(), swapped.Record!.Body);
        Same(new JsonObject(), moved.Record!.Body);
    }

    [Fact]
    public async Task records_eng_35_foreign_legacy_target_is_rejected_before_its_gate_question()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var target = await f.SeedOrdinary("foreign-legacy");
        var ticket = await f.WriteTicket("foreign-legacy-ticket", new JsonObject { ["owner"] = Ref(Party, target) });
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == target
            ? row with { Tenant = "another-tenant", PublicationVersionId = null } : row));
        f.Gate.Requests.Clear();

        var reads = await Reads(reader, f, ticket, asOf: T2);

        Assert.All(reads, read => Same(new JsonObject(), read));
        Assert.DoesNotContain(f.Gate.Requests, request => request.Record.Id == target);
    }

    [Fact]
    public async Task records_eng_35_a_target_stored_under_another_type_than_the_value_names_redacts()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var body = new JsonObject { ["owner"] = Ref("eam.other", f.B), ["watchers"] = new JsonArray(Ref(Party, f.B)) };
        var bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { Body = bytes } : row));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, read => Same(new JsonObject { ["watchers"] = new JsonArray(Ref(Party, f.B)) }, read));
    }

    [Theory]
    [InlineData("current", false)]
    [InlineData("at", false)]
    [InlineData("history", false)]
    [InlineData("current", true)]
    [InlineData("at", true)]
    [InlineData("history", true)]
    public async Task records_eng_35_cancellation_after_target_denial_or_miss_cancels_read(string path, bool miss)
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var ticket = await f.WriteTicket("cancel-denial", new JsonObject { ["owner"] = Ref(Party, f.B) });
        using var cancellation = new CancellationTokenSource();
        f.Gate.Predicate = request =>
        {
            if (request.Record.Id != f.B) return true;
            cancellation.Cancel();
            return false;
        };
        var reader = miss ? f.Reader(new LookupStore(f.Store, f.B, _ =>
        {
            cancellation.Cancel();
            return new(RecordTemporalLookupKind.NotFound, null, null);
        })) : f.Reader();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
        {
            if (path == "current") await reader.ReadAsync(f.Scope, new(ticket), cancellation.Token);
            else if (path == "at") await reader.ReadAtAsync(f.Scope, new(ticket, T2), cancellation.Token);
            else await reader.ReadHistoryAsync(f.Scope, ticket, cancellation.Token);
        });
    }

    [Fact]
    public async Task records_eng_35_cancellation_during_a_target_question_cancels_the_read_instead_of_redacting()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        using var cancel = new CancellationTokenSource();
        f.Gate.Predicate = r =>
        {
            if (r.Record.Id != f.B) return true;
            cancel.Cancel();
            throw new OperationCanceledException(cancel.Token);
        };

        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => f.Reader().ReadAsync(f.Scope, new(f.TicketId), cancel.Token).AsTask());
    }

    [Fact]
    public async Task records_eng_35_a_redacted_body_keeps_the_stored_escaping_of_the_members_it_keeps()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        JsonObject Body(bool owner)
        {
            var body = new JsonObject
            {
                ["parties"] = new JsonArray(new JsonObject { ["id"] = "r1", ["role"] = "café+<", ["party"] = Ref(Party, f.A) }),
            };
            if (owner) body["owner"] = Ref(Party, f.B);
            return body;
        }
        var withOwner = await f.WriteTicket("escaped-owner", Body(owner: true));
        var without = await f.WriteTicket("escaped-none", Body(owner: false));
        f.Hide(f.B);

        var read = await f.Reader().ReadAsync(f.Scope, new(withOwner));

        Assert.Equal((await f.Store.FindAsync(Fixture.TenantId, without))!.Body.ToArray(), read.Record!.Body.ToArray());
    }

    [Theory]
    [InlineData("indented")]
    [InlineData("row-without-its-part")]
    public async Task records_eng_35_a_reader_who_may_read_every_target_gets_stored_bytes_a_reserialisation_would_change(string shape)
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var stored = (JsonObject)JsonNode.Parse((await f.Store.FindAsync(Fixture.TenantId, f.TicketId))!.Body.Span)!;
        // Indented: any re-serialisation changes the bytes. A row without its reference part names nothing and stays.
        var indented = shape == "indented";
        if (!indented) stored["parties"]!.AsArray().Add(new JsonObject { ["id"] = "r9", ["role"] = "assignee" });
        var body = Encoding.UTF8.GetBytes(stored.ToJsonString(new() { WriteIndented = indented }));
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { Body = body } : row));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, read => Assert.Equal(body, read));
    }

    [Fact]
    public async Task records_eng_35_a_list_row_with_two_hidden_parts_is_dropped_once_and_the_rest_is_kept()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var ticket = await f.WriteTicket("pairs", new JsonObject
        {
            ["owner"] = Ref(Party, f.A),
            ["pairs"] = new JsonArray(
                new JsonObject { ["id"] = "p1", ["from"] = Ref(Party, f.B), ["to"] = Ref(Party, f.B) },
                new JsonObject { ["id"] = "p2", ["from"] = Ref(Party, f.A), ["to"] = Ref(Party, f.A) }),
        });
        f.Hide(f.B);

        var read = await f.Reader().ReadAsync(f.Scope, new(ticket));

        Same(new JsonObject
        {
            ["owner"] = Ref(Party, f.A),
            ["pairs"] = new JsonArray(new JsonObject { ["id"] = "p2", ["from"] = Ref(Party, f.A), ["to"] = Ref(Party, f.A) }),
        }, read.Record!.Body);
    }

    [Fact]
    public async Task records_eng_35_interleaved_hidden_list_rows_leave_visible_rows_in_order()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var rows = new JsonArray(
            new JsonObject { ["id"] = "r1", ["party"] = Ref(Party, f.B) },
            new JsonObject { ["id"] = "r2", ["party"] = Ref(Party, f.A) },
            new JsonObject { ["id"] = "r3", ["party"] = Ref(Party, f.B) },
            new JsonObject { ["id"] = "r4", ["party"] = Ref(Party, f.C) },
            new JsonObject { ["id"] = "r5", ["party"] = Ref(Party, f.B) });
        var body = new JsonObject { ["parties"] = rows };
        var bytes = Encoding.UTF8.GetBytes(body.ToJsonString());
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId == f.TicketId ? row with { Body = bytes } : row));
        f.Hide(f.B);

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        var expected = new JsonObject { ["parties"] = new JsonArray(
            new JsonObject { ["id"] = "r2", ["party"] = Ref(Party, f.A) },
            new JsonObject { ["id"] = "r4", ["party"] = Ref(Party, f.C) }) };
        Assert.All(reads, read => Same(expected, read));
    }

    [Fact]
    public async Task records_eng_35_as_of_read_redacts_a_target_whose_lookup_is_inconsistent()
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        // B's lookup claims a temporal revision and an ordinary row at once: a target-side fault, so B redacts.
        var reader = f.Reader(new LookupStore(f.Store, f.B, found => found with { NonTemporal = found.Temporal!.Row }));

        var read = await reader.ReadAtAsync(f.Scope, new(f.TicketId, T0));

        Same(f.Expected(owner: null, holder: null, watchers: [f.A], fleet: [f.A]), read.Record!.Record.Body);
    }

    [Theory]
    [InlineData("missing-publication")]
    [InlineData("wrong-digest")]
    public async Task records_eng_35_unservable_target_publication_is_redacted_in_every_read(string fault)
    {
        using var f = await Fixture.Create();
        f.Clock.Now = T2;
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId != f.B ? row : fault == "missing-publication"
            ? row with { PublicationVersionId = "missing-publication" }
            : row with { DefinitionDigest = new string('0', 64) }));

        var reads = await Reads(reader, f, f.TicketId, asOf: T2);

        Assert.All(reads, body => Same(f.Expected(owner: null, holder: null, watchers: [f.A, f.C], fleet: [f.A]), body));
    }

    [Theory]
    [InlineData("servable")]
    [InlineData("digest")]
    [InlineData("schema")]
    [InlineData("missing-publication")]
    [InlineData("missing-version")]
    public async Task records_eng_35_legacy_target_binding_controls_reference_visibility(string fault)
    {
        using var f = await Fixture.Create();
        var target = await f.SeedOrdinary("legacy-party");
        var ticket = await f.WriteTicket("legacy-ticket", new JsonObject { ["owner"] = Ref(Party, target) });
        var reader = f.Reader(new MapStore(f.Store, row => row.RecordId != target ? row : row with
        {
            PublicationVersionId = null,
            DefinitionDigest = fault == "digest" ? new string('0', 64) : row.DefinitionDigest,
            Schema = fault == "schema" ? new SchemaId("sha256:another") : row.Schema,
            Version = fault == "missing-publication" ? "missing-publication" : fault == "missing-version" ? null! : row.Version,
        }));

        var reads = await Reads(reader, f, ticket, asOf: T0);
        var visible = new JsonObject { ["owner"] = Ref(Party, target) };
        var hidden = new JsonObject();
        Same(fault == "servable" ? visible : hidden, reads[0]);
        Same(hidden, reads[1]); // An ordinary target has no temporal provenance at AsOf.
        foreach (var history in reads.Skip(2)) Same(fault == "servable" ? visible : hidden, history);
    }

    private static byte[] Set(JsonObject body, string key, JsonNode value)
    {
        var copy = body.DeepClone().AsObject();
        copy[key] = value;
        return Encoding.UTF8.GetBytes(copy.ToJsonString());
    }

    private static async Task<byte[][]> Reads(RecordReadOperation reader, Fixture f, string id, DateTimeOffset? asOf = null)
    {
        var current = await reader.ReadAsync(f.Scope, new(id));
        var at = await reader.ReadAtAsync(f.Scope, new(id, asOf ?? T0));
        var history = await reader.ReadHistoryAsync(f.Scope, id);
        Assert.True(current.Found, current.Refusal);
        Assert.Equal(RecordTemporalReadStatus.Found, at.Status);
        Assert.Equal(RecordTemporalReadStatus.Found, history.Status);
        return [current.Record!.Body.ToArray(), at.Record!.Record.Body.ToArray(), .. history.Records.Select(r => r.Record.Body.ToArray())];
    }

    private static JsonObject Ref(string type, string id) => new() { ["type"] = type, ["id"] = id };

    private static void Same(JsonNode expected, ReadOnlyMemory<byte> actual)
    {
        var parsed = JsonNode.Parse(actual.Span);
        Assert.True(JsonNode.DeepEquals(expected, parsed), $"Expected {expected.ToJsonString()} but found {parsed!.ToJsonString()}");
    }

    private sealed class Fixture : IDisposable
    {
        internal const string TenantId = Tenant;
        private readonly string _directory = Path.Combine(Path.GetTempPath(), "t617h-" + Guid.NewGuid().ToString("N"));
        internal RecordTemporalWriteOperationTests.Clock Clock { get; } = new(T0);
        internal RecordTemporalWriteOperationTests.Gate Gate { get; } = new();
        internal RecordReadScope Scope { get; } = new(Tenant, "reader-1");
        internal FileJournalRecordWriteStore Store { get; private set; } = null!;
        internal RecordWriteOperation Writer { get; private set; } = null!;
        internal RecordTypeDefinitionStore Records { get; private set; } = null!;
        internal string A { get; private set; } = null!;
        internal string B { get; private set; } = null!;
        internal string C { get; private set; } = null!;
        internal string TicketId { get; private set; } = null!;
        private RecordTemporalReceipt _ticket = null!;

        internal static async Task<Fixture> Create(bool requiredArrays = false, string? watchersCondition = null)
        {
            var host = Host();
            await Publish(host, "Party", []);
            await Publish(host, "Ticket",
            [
                new("owner", "Owner", Reference: new(Party, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
                new("holder", "Holder", Reference: new(null, Equipment, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
                new("watchers", "Watchers", Reference: new(Party, null, ReferenceCardinality.Many, ReferenceDeleteBehavior.Block))
                { RequiredCondition = watchersCondition is not null ? System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>(watchersCondition) : requiredArrays ? System.Text.Json.JsonSerializer.Deserialize<System.Text.Json.JsonElement>("{\"==\":[1,1]}") : null },
                new("fleet", "Fleet", Reference: new(null, Equipment, ReferenceCardinality.Many, ReferenceDeleteBehavior.Block)),
                List("parties", "party", new(Party, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block), requiredArrays),
                List("assets", "asset", new(null, Equipment, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
                new("pairs", "pairs")
                {
                    StructuredList = new(new(false, 0, 2, [], null),
                    [
                        new("from", "from", Reference: new(Party, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
                        new("to", "to", Reference: new(Party, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block)),
                    ]),
                },
            ]);
            var f = new Fixture { Records = host.Records };
            Directory.CreateDirectory(f._directory);
            f.Store = new FileJournalRecordWriteStore(Path.Combine(f._directory, "records.json"), f.Clock);
            f.Writer = new(new AccessProvider(f.Gate), host.Records, host.Registry, f.Store, f.Store, f.Clock,
                RecordWriteFieldRuntimeTests.FixtureKinds(), RecordWriteFieldRuntimeTests.FixtureDomains(f.Clock), f.Store, f.Store, f.Store);
            f.A = await f.Seed("party-a", T0);
            f.B = await f.Seed("party-b", T0);
            f.C = await f.Seed("party-c", T1); // No revision before T1.
            var created = await f.Writer.CreateEffectiveAsync(new(Tenant, "writer"), new(Ticket, "ticket", f.Expected(
                owner: f.B, holder: f.B, watchers: [f.A, f.B, f.C], fleet: [f.B, f.A], partyB: true, assetB: true), T0, null));
            Assert.True(created.Committed, created.Refusal?.Code);
            f._ticket = created.Receipt!;
            f.TicketId = f._ticket.Receipt.RecordId;
            f.Gate.Requests.Clear();
            return f;
        }

        // The ticket body with the given values; a list row naming B is included only when asked.
        internal JsonObject Expected(string? owner, string? holder, string[] watchers, string[] fleet, bool partyB = false, bool assetB = false)
        {
            var body = new JsonObject();
            if (owner is not null) body["owner"] = Ref(Party, owner);
            if (holder is not null) body["holder"] = Ref(Party, holder);
            body["watchers"] = new JsonArray([.. watchers.Select(id => (JsonNode)Ref(Party, id))]);
            body["fleet"] = new JsonArray([.. fleet.Select(id => (JsonNode)Ref(Party, id))]);
            body["parties"] = Rows("party", [("r1", A), .. partyB ? new[] { ("r2", B) } : []]);
            body["assets"] = Rows("asset", [.. assetB ? new[] { ("s1", B) } : [], ("s2", A)]);
            return body;
        }

        internal void Hide(params string[] ids)
            => Gate.Predicate = r => r.Operation != "records:read" || !ids.Contains(r.Record.Id, StringComparer.Ordinal);

        internal RecordReadOperation Reader(IRecordReadStore? store = null, IAuthorizationDecider? gate = null)
            => new(store ?? Store, new AccessProvider(gate ?? Gate), Records, Clock);

        // An ordinary (non-effective) write: the journal holds it with no temporal provenance.
        internal async Task<string> SeedOrdinary(string operation)
        {
            var seeded = await Writer.CreateAsync(new(Tenant, "writer"), new(Party, operation, []));
            Assert.True(seeded.Committed, seeded.Refusal?.Code);
            return seeded.Receipt!.RecordId;
        }

        internal async Task<string> WriteTicket(string operation, JsonObject body)
        {
            var hiddenBefore = Gate.Predicate;
            Gate.Predicate = null;
            var written = await Writer.CreateEffectiveAsync(new(Tenant, "writer"), new(Ticket, operation, body, T0, null));
            Gate.Predicate = hiddenBefore;
            Assert.True(written.Committed, written.Refusal?.Code);
            return written.Receipt!.Receipt.RecordId;
        }

        internal async Task AmendTicket(string owner)
        {
            var body = Expected(owner, holder: B, watchers: [A, B, C], fleet: [B, A], partyB: true, assetB: true);
            var amended = await Writer.AmendAsync(new(Tenant, "writer"), new(TicketId, "ticket-amend",
                new(_ticket.Temporal.Revision, _ticket.BindingHash), body, T1, null, "owner changed"));
            Assert.True(amended.Committed, amended.Refusal?.Code);
            Gate.Requests.Clear();
        }

        private static JsonArray Rows(string part, (string Id, string Target)[] rows)
            => new([.. rows.Select(row => (JsonNode)new JsonObject { ["id"] = row.Id, ["role"] = "assignee", [part] = Ref(Party, row.Target) })]);

        private async Task<string> Seed(string operation, DateTimeOffset from)
        {
            var seeded = await Writer.CreateEffectiveAsync(new(Tenant, "writer"), new(Party, operation, [], from, null));
            Assert.True(seeded.Committed, seeded.Refusal?.Code);
            return seeded.Receipt!.Receipt.RecordId;
        }

        private static FieldDefinition List(string key, string part, RecordReferenceDefinition reference, bool required = false) => new(key, key)
        {
            StructuredList = new(new(false, required ? 1 : 0, 2, [], null),
            [
                new("role", "Role", new(new("text", "1.0.0", new Dictionary<string, string>()), new(true, 1, 1, [], null))),
                new(part, part, Reference: reference),
            ]),
        };

        private static async Task Publish(TestHost host, string name, IReadOnlyList<FieldDefinition> fields)
        {
            var draft = await host.Records.CreateDraftAsync(new(Tenant, "eam", name, "1.0.0", fields, new(1, 0),
                ClassId: Equipment, RecordClass: RecordClass.Master, PackageId: "eam-core", CreationGate: RecordCreationGate.Role,
                CreationRoleId: "asset-author")
                { AmendmentPolicy = new(true) { Mode = RecordAmendmentMode.Supersession }, HistoryPolicy = RecordHistoryPolicy.Enabled },
                "draft-" + name);
            await host.Records.PublishAsync(Tenant, draft.RecordTypeId, "1.0.0", 1, "publish-" + name);
        }

        public void Dispose() { if (Directory.Exists(_directory)) Directory.Delete(_directory, true); }
    }

    // The journal with one identity removed: the target is not in the store at all.
    private sealed class AbsentStore(IRecordTemporalReadStore inner, string absent) : IRecordTemporalReadStore
    {
        public ValueTask<RecordWriteRow?> FindAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => recordId == absent ? ValueTask.FromResult<RecordWriteRow?>(null) : inner.FindAsync(tenant, recordId, cancellationToken);
        public ValueTask<RecordTemporalLookup> FindAtAsync(string tenant, string recordId, DateTimeOffset effectiveAt,
            CancellationToken cancellationToken = default) => recordId == absent
            ? ValueTask.FromResult(new RecordTemporalLookup(RecordTemporalLookupKind.NotFound, null, null))
            : inner.FindAtAsync(tenant, recordId, effectiveAt, cancellationToken);
        public ValueTask<RecordTemporalHistory> HistoryAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.HistoryAsync(tenant, recordId, cancellationToken);
        public ValueTask<RecordTemporalTarget?> FindTemporalTargetAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindTemporalTargetAsync(tenant, recordId, cancellationToken);
    }

    // A store fault: asked for one id, it answers with another record's revision.
    private sealed class SwappedStore(IRecordTemporalReadStore inner, string asked, string answered) : IRecordTemporalReadStore
    {
        public ValueTask<RecordWriteRow?> FindAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindAsync(tenant, recordId == asked ? answered : recordId, cancellationToken);
        public ValueTask<RecordTemporalLookup> FindAtAsync(string tenant, string recordId, DateTimeOffset effectiveAt,
            CancellationToken cancellationToken = default) => inner.FindAtAsync(tenant, recordId == asked ? answered : recordId, effectiveAt, cancellationToken);
        public ValueTask<RecordTemporalHistory> HistoryAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.HistoryAsync(tenant, recordId, cancellationToken);
        public ValueTask<RecordTemporalTarget?> FindTemporalTargetAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindTemporalTargetAsync(tenant, recordId, cancellationToken);
    }

    // A store whose every returned row passes through map: a stored body or identity the read must not trust.
    private sealed class MapStore(IRecordTemporalReadStore inner, Func<RecordWriteRow, RecordWriteRow> map) : IRecordTemporalReadStore
    {
        public async ValueTask<RecordWriteRow?> FindAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => await inner.FindAsync(tenant, recordId, cancellationToken) is { } row ? map(row) : null;
        public async ValueTask<RecordTemporalLookup> FindAtAsync(string tenant, string recordId, DateTimeOffset effectiveAt,
            CancellationToken cancellationToken = default)
        {
            var found = await inner.FindAtAsync(tenant, recordId, effectiveAt, cancellationToken);
            return found with { NonTemporal = found.NonTemporal is { } row ? map(row) : null, Temporal = Map(found.Temporal) };
        }
        public async ValueTask<RecordTemporalHistory> HistoryAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
        {
            var history = await inner.HistoryAsync(tenant, recordId, cancellationToken);
            return history with { Versions = [.. history.Versions.Select(version => Map(version)!)] };
        }
        public ValueTask<RecordTemporalTarget?> FindTemporalTargetAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindTemporalTargetAsync(tenant, recordId, cancellationToken);
        private RecordTemporalVersion? Map(RecordTemporalVersion? version) => version is null ? null : version with { Row = map(version.Row) };
    }

    // A store whose as_of lookup of one id passes through map: a lookup state the read must validate.
    private sealed class LookupStore(IRecordTemporalReadStore inner, string id, Func<RecordTemporalLookup, RecordTemporalLookup> map)
        : IRecordTemporalReadStore
    {
        public ValueTask<RecordWriteRow?> FindAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindAsync(tenant, recordId, cancellationToken);
        public async ValueTask<RecordTemporalLookup> FindAtAsync(string tenant, string recordId, DateTimeOffset effectiveAt,
            CancellationToken cancellationToken = default)
        {
            var found = await inner.FindAtAsync(tenant, recordId, effectiveAt, cancellationToken);
            return recordId == id ? map(found) : found;
        }
        public ValueTask<RecordTemporalHistory> HistoryAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.HistoryAsync(tenant, recordId, cancellationToken);
        public ValueTask<RecordTemporalTarget?> FindTemporalTargetAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindTemporalTargetAsync(tenant, recordId, cancellationToken);
    }

    // A host decider that denies some requests without a refusal reason.
    private sealed class NoReasonGate(IAuthorizationDecider inner, Func<AccessRequest, bool> deny) : IAuthorizationDecider
    {
        public async ValueTask<AuthorizationDecisionEvidence> DecideAsync(AccessRequest request, CancellationToken cancellationToken = default)
            => deny(request) ? new(request, false, null!, "no-reason-fixture", [], []) : await inner.DecideAsync(request, cancellationToken);
    }

    private sealed class CountingStore(IRecordTemporalReadStore inner) : IRecordTemporalReadStore
    {
        public Dictionary<string, int> Finds { get; } = [];
        public ValueTask<RecordWriteRow?> FindAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
        { Count(recordId); return inner.FindAsync(tenant, recordId, cancellationToken); }
        public ValueTask<RecordTemporalLookup> FindAtAsync(string tenant, string recordId, DateTimeOffset effectiveAt,
            CancellationToken cancellationToken = default)
        { Count(recordId); return inner.FindAtAsync(tenant, recordId, effectiveAt, cancellationToken); }
        public ValueTask<RecordTemporalHistory> HistoryAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.HistoryAsync(tenant, recordId, cancellationToken);
        public ValueTask<RecordTemporalTarget?> FindTemporalTargetAsync(string tenant, string recordId, CancellationToken cancellationToken = default)
            => inner.FindTemporalTargetAsync(tenant, recordId, cancellationToken);
        private void Count(string id) => Finds[id] = Finds.GetValueOrDefault(id) + 1;
    }
}
