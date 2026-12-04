using System.Text.Json.Nodes;
using Harborline.Contracts.Fields;
using Harborline.Contracts.Rules;
using Harborline.Foundation.Authorization;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.RuleEngine;
using Harborline.Foundation.RuleEngine.Context;
using Harborline.Foundation.RuleEngine.Environments;
using Harborline.Foundation.RuleEngine.Model;
using Harborline.Kernel.Core;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;
using TenantId = Harborline.Foundation.Assets.Common.TenantId;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests;

/// <summary>
/// T-1252 acceptance lines 1 to 6 through real Records writes: the published-type binder, the schema registry, the
/// field kind and domain runtimes, the reference check and the file journal all run. Only the authorization verdict,
/// the clock and the value-domain source facts are host fixtures.
/// Oracles: the ticket's acceptance lines and its Log rulings of 2026-11-30 and 2026-12-01, DES-0030 section 2.1 and
/// DES-0015 records-ck-10. Every expected body is the literal body the test submitted, and every expected stage, code
/// and RFC 6901 pointer is a literal from those records. Record identities are minted by the write, so a body names
/// the party it seeded.
/// </summary>
public sealed class RecordStructuredListWriteTests
{
    private const string Actor = "writer";
    private const string Worker = "worker-1";
    private const string Party = "eam.party";
    private const string Site = "eam.site";
    private const string Ticket = "eam.ticket";
    private const string FormTicket = "eam.form-ticket";
    private const string BodyInvalid = "entity.validation.body_invalid";
    private const string TargetUnresolved = "records.reference.target_unresolved";
    private static readonly DateTimeOffset T0 = new(2030, 1, 1, 0, 0, 0, TimeSpan.Zero);
    private static readonly DateTimeOffset T1 = T0.AddDays(1);

    public static TheoryData<string> Channels => ["direct", "form", "reaction", "effective", "amend"];

    // Acceptance 1 (declared bound): the bound is two rows.
    [Fact]
    public async Task Acceptance_1_two_rows_are_stored_as_submitted_and_a_third_is_refused_without_truncation()
    {
        using var f = await Fixture.Create();
        var two = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}}]}""";
        var three = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}},{{Row("r3", "queue", f.PartyA)}}]}""";

        var admitted = await f.Submit("direct", "two-rows", two);
        Assert.True(admitted.Committed);
        Same(two, await f.Read(admitted.RecordId!));

        var refused = await f.Submit("direct", "three-rows", three);
        Refused(refused, BodyInvalid, "/relatedParty");
    }

    [Theory]
    [InlineData("""{}""")]
    [InlineData("""{"relatedParty":[]}""")]
    public async Task Acceptance_1_an_absent_or_empty_list_fits_a_bound_with_no_minimum(string body)
    {
        using var f = await Fixture.Create();
        var admitted = await f.Submit("direct", "none", body);
        Assert.True(admitted.Committed);
        Same(body, await f.Read(admitted.RecordId!));
    }

    // Acceptance 2 (duplicate identity): the pointer names the repeated row's identity, not the first holder's.
    [Fact]
    public async Task Acceptance_2_a_repeated_row_identity_is_refused_at_the_repeated_row()
    {
        using var f = await Fixture.Create();
        var body = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r1", "requester", f.PartyB)}}]}""";

        Refused(await f.Submit("direct", "duplicate", body), BodyInvalid, "/relatedParty/1/id");
    }

    // Acceptance 3 (reorder): a Records amendment that only moves rows keeps each row's identity and values.
    [Fact]
    public async Task Acceptance_3_reordering_rows_through_a_records_amendment_keeps_each_identity_and_its_values()
    {
        using var f = await Fixture.Create();
        var original = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}}]}""";
        var reordered = $$"""{"relatedParty":[{{Row("r2", "requester", f.PartyB)}},{{Row("r1", "assignee", f.PartyA)}}]}""";
        var created = await f.Writer.CreateEffectiveAsync(new(Tenant, Actor), new(Ticket, "create", Json(original), T0, null));
        Assert.True(created.Committed);
        var receipt = created.Receipt!;

        var amended = await f.Writer.AmendAsync(new(Tenant, Actor), new(receipt.Receipt.RecordId, "reorder",
            new(receipt.Temporal.Revision, receipt.BindingHash), Json(reordered), T1, null, "correction"));

        Assert.True(amended.Committed);
        Assert.Equal(receipt.Receipt.RecordId, amended.Receipt!.Receipt.RecordId);
        var history = await f.Reader.ReadHistoryAsync(new(Tenant, Actor), receipt.Receipt.RecordId);
        Assert.Equal(RecordTemporalReadStatus.Found, history.Status);
        Assert.Equal(2, history.Records.Count);
        Same(original, JsonNode.Parse(history.Records[0].Record.Body.Span)!);
        Same(reordered, JsonNode.Parse(history.Records[1].Record.Body.Span)!);
    }

    // Acceptance 4 (same-row query, ruling 2026-11-30): harborline-jsonlogic/v1 `some` evaluates its predicate against
    // one row at a time. The admission is this test's own declaration; rules-bound-7 and records-auth-12 are untouched.
    [Fact]
    public async Task Acceptance_4_a_same_row_query_matches_only_when_one_row_holds_both_the_role_and_the_party()
    {
        using var f = await Fixture.Create();
        var body = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}}]}""";
        var written = await f.Submit("direct", "query", body);
        Assert.True(written.Committed);
        var stored = await f.Read(written.RecordId!);
        var context = RuleContextSnapshot.FromJsonText(new JsonObject { ["root"] = stored.DeepClone() }.ToJsonString());
        var admission = BorrowerEnvironmentAdmission.Admit(new BorrowerEnvironmentDeclaration(
            Borrower: "t-1252-same-row-query-test",
            Grammar: BorrowerEnvironmentAdmission.Grammar,
            Variables: new Dictionary<string, string> { ["field"] = "the stored record body" },
            Operations: ["var", "some", "and", "=="],
            Effects: [BorrowerEnvironmentAdmission.FieldRead],
            MissingValues: "missing-field-reads-null",
            TimeSource: "resolver-clock",
            TimeZone: "utc",
            Phases: Enum.GetValues<EvaluationPhase>().ToDictionary(phase => phase, phase => phase is EvaluationPhase.Run),
            Replay: "deterministic-over-pinned-clock-and-snapshot")).For(EvaluationPhase.Run);
        var guard = new GuardEvaluator(TimeProvider.System);
        ComputedValue Evaluate(string expression) => guard.EvaluateValue(new RuleDefinition
        {
            Id = "same-row", Tier = RuleTier.JsonLogic, Scope = RuleScope.Schema, ScopeTarget = "",
            Expression = expression, Action = RuleActionKind.Validate,
        }, context, RuleEvalScope.Root, admission);
        string SameRow(string role, string partyId) => $$"""{"some":[{"var":"relatedParty"},{"and":[{"==":[{"var":"role"},"{{role}}"]},{"==":[{"var":"party.type"},"eam.party"]},{"==":[{"var":"party.id"},"{{partyId}}"]}]}]}""";

        // The value reaches the rule context as the array of row objects that was written.
        var rows = Evaluate("""{"var":"relatedParty"}""");
        Assert.Null(rows.Error);
        Same($$"""[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}}]""", rows.Value!);

        Assert.True(Evaluate(SameRow("assignee", f.PartyA)).Value!.GetValue<bool>());
        Assert.True(Evaluate(SameRow("requester", f.PartyB)).Value!.GetValue<bool>());
        // Another id: no row holds it.
        Assert.False(Evaluate(SameRow("assignee", "no-such-party")).Value!.GetValue<bool>());
        // The role is on row 1 and the requested party only on row 2: a cross-row match is not a match.
        Assert.False(Evaluate(SameRow("assignee", f.PartyB)).Value!.GetValue<bool>());
    }

    // Acceptance 5 (typed-reference admission, records-ck-10): the stored reference is {type, id}.
    [Fact]
    public async Task Acceptance_5_a_typed_party_reference_row_round_trips_through_a_records_write()
    {
        using var f = await Fixture.Create();
        var body = $$"""{"owner":{"type":"eam.party","id":"{{f.PartyB}}"},"relatedParty":[{{Row("r1", "queue", f.PartyA)}}]}""";

        var written = await f.Submit("direct", "round-trip", body);

        Assert.True(written.Committed);
        Same(body, await f.Read(written.RecordId!));
    }

    [Theory]
    // A record that is not a party, named under the declared party type.
    [InlineData("site-as-party", TargetUnresolved, "/relatedParty/0/party")]
    // No record holds this id.
    [InlineData("unknown-id", TargetUnresolved, "/relatedParty/0/party")]
    // The fault sits in the second row; the first row's reference is sound.
    [InlineData("second-row", TargetUnresolved, "/relatedParty/1/party")]
    // The submitted type is not the declared party type: the published schema pins the type, as for any type-targeted reference.
    [InlineData("wrong-type", BodyInvalid, "/relatedParty/0/party/type")]
    // Not {type, id}.
    [InlineData("bare-id", BodyInvalid, "/relatedParty/0/party")]
    [InlineData("no-id", BodyInvalid, "/relatedParty/0/party")]
    [InlineData("no-type", BodyInvalid, "/relatedParty/0/party")]
    public async Task Acceptance_5_a_row_whose_party_is_not_a_party_reference_is_refused(string fault, string code, string pointer)
    {
        using var f = await Fixture.Create();
        var body = fault switch
        {
            "site-as-party" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.SiteRecord)}}]}""",
            "unknown-id" => $$"""{"relatedParty":[{{Row("r1", "assignee", "no-such-record")}}]}""",
            "second-row" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.SiteRecord)}}]}""",
            "wrong-type" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.SiteRecord, Site)}}]}""",
            "bare-id" => $$"""{"relatedParty":[{"id":"r1","role":"assignee","party":"{{f.PartyA}}"}]}""",
            "no-id" => """{"relatedParty":[{"id":"r1","role":"assignee","party":{"type":"eam.party"}}]}""",
            "no-type" => $$$"""{"relatedParty":[{"id":"r1","role":"assignee","party":{"id":"{{{f.PartyA}}}"}}]}""",
            _ => throw new ArgumentOutOfRangeException(nameof(fault)),
        };

        Refused(await f.Submit("direct", fault, body), code, pointer);
    }

    // The same fault on a top-level reference of the same declaration draws the same existing refusal.
    [Fact]
    public async Task Acceptance_5_a_row_reference_draws_the_refusal_a_top_level_reference_draws()
    {
        using var f = await Fixture.Create();

        Refused(await f.Submit("direct", "top-level", $$$"""{"owner":{"type":"eam.party","id":"{{{f.SiteRecord}}}"}}"""),
            TargetUnresolved, "/owner");
        Refused(await f.Submit("direct", "in-row", $$"""{"relatedParty":[{{Row("r1", "assignee", f.SiteRecord)}}]}"""),
            TargetUnresolved, "/relatedParty/0/party");
    }

    // Ruling 2026-12-01: the role part carries a literal-set domain, which the write checks as it checks a field's.
    [Theory]
    [InlineData(0, "/relatedParty/0/role")]
    [InlineData(1, "/relatedParty/1/role")]
    public async Task A_role_outside_the_declared_literal_set_is_refused_at_that_rows_role(int row, string pointer)
    {
        using var f = await Fixture.Create();
        var roles = new[] { "assignee", "requester" };
        roles[row] = "observer";
        var body = $$"""{"relatedParty":[{{Row("r1", roles[0], f.PartyA)}},{{Row("r2", roles[1], f.PartyB)}}]}""";

        Refused(await f.Submit("direct", "role", body), BodyInvalid, pointer);
    }

    // RFC 6901: "~" is written "~0" and "/" is written "~1" in the list key and in the part key.
    [Theory]
    [InlineData("role", BodyInvalid, "/linked~1party~0x/0/ro~1le~0")]
    [InlineData("party", TargetUnresolved, "/linked~1party~0x/0/who~1m~0")]
    public async Task A_row_refusal_pointer_escapes_the_list_key_and_the_part_key(string fault, string code, string pointer)
    {
        using var f = await Fixture.Create();
        var body = fault == "role"
            ? $$$"""{"linked/party~x":[{"id":"r1","ro/le~":"observer","who/m~":{"type":"eam.party","id":"{{{f.PartyA}}}"}}]}"""
            : $$$"""{"linked/party~x":[{"id":"r1","ro/le~":"assignee","who/m~":{"type":"eam.party","id":"{{{f.SiteRecord}}}"}}]}""";

        Refused(await f.Submit("direct", fault, body), code, pointer);
    }

    // Acceptance 6 (every write channel): the Records write entries this repository has are the direct create, the
    // accepted form command, the workflow reaction, the effective-dated create and the amendment. It has no import entry.
    [Theory]
    [MemberData(nameof(Channels))]
    public async Task Acceptance_6_every_write_channel_stores_the_same_rows(string channel)
    {
        using var f = await Fixture.Create();
        var body = $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}}]}""";

        var written = await f.Submit(channel, "valid", body);

        Assert.True(written.Committed);
        Same(body, await f.ReadLatest(written.RecordId!));
    }

    [Theory]
    [MemberData(nameof(ChannelFaults))]
    public async Task Acceptance_6_every_write_channel_refuses_the_same_fixture_with_the_same_code_and_pointer(
        string channel, string fixture, string code, string pointer)
    {
        using var f = await Fixture.Create();
        var body = fixture switch
        {
            "over-bound" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r2", "requester", f.PartyB)}},{{Row("r3", "queue", f.PartyA)}}]}""",
            "duplicate-id" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.PartyA)}},{{Row("r1", "requester", f.PartyB)}}]}""",
            "wrong-target" => $$"""{"relatedParty":[{{Row("r1", "assignee", f.SiteRecord)}}]}""",
            "role-outside-set" => $$"""{"relatedParty":[{{Row("r1", "observer", f.PartyA)}}]}""",
            _ => throw new ArgumentOutOfRangeException(nameof(fixture)),
        };

        Refused(await f.Submit(channel, fixture, body), code, pointer);
    }

    public static TheoryData<string, string, string, string> ChannelFaults()
    {
        var data = new TheoryData<string, string, string, string>();
        foreach (var channel in Channels)
        {
            data.Add(channel, "over-bound", BodyInvalid, "/relatedParty");
            data.Add(channel, "duplicate-id", BodyInvalid, "/relatedParty/1/id");
            data.Add(channel, "wrong-target", TargetUnresolved, "/relatedParty/0/party");
            data.Add(channel, "role-outside-set", BodyInvalid, "/relatedParty/0/role");
        }
        return data;
    }

    private static string Row(string id, string role, string partyId, string type = Party)
        => $$$"""{"id":"{{{id}}}","role":"{{{role}}}","party":{"type":"{{{type}}}","id":"{{{partyId}}}"}}""";

    private static JsonObject Json(string text) => JsonNode.Parse(text)!.AsObject();

    private static void Same(string expected, JsonNode actual)
        => Assert.True(JsonNode.DeepEquals(JsonNode.Parse(expected), actual), $"Expected {expected} but found {actual.ToJsonString()}");

    // A refusal names the validate stage, one code and one pointer, and leaves the journal's bytes as they were.
    private static void Refused(Submission result, string code, string pointer)
    {
        Assert.False(result.Committed);
        Assert.Null(result.RecordId);
        Assert.Equal("validate", result.Stage);
        Assert.Equal(code, result.Code);
        Assert.Equal([pointer], result.Pointers);
        Assert.True(result.JournalUnchanged, "A refused write changed the journal.");
    }

    private sealed record Submission(bool Committed, string? RecordId, string? Stage, string? Code,
        IReadOnlyList<string> Pointers, bool JournalUnchanged);

    private sealed class Fixture : IDisposable
    {
        private RecordCommittedEvent _trigger = null!;
        public string PathName { get; } = Path.Combine(Path.GetTempPath(), "harborline", "t1252-structured-list", "test-runs",
            Guid.NewGuid().ToString("N"), "records.json");
        public RecordWriteOperation Writer { get; private set; } = null!;
        public RecordReadOperation Reader { get; private set; } = null!;
        public string PartyA { get; private set; } = null!;
        public string PartyB { get; private set; } = null!;
        public string SiteRecord { get; private set; } = null!;

        public static async Task<Fixture> Create()
        {
            var host = Host();
            await Publish(host, "Party", [], RecordCreationGate.Role);
            await Publish(host, "Site", [], RecordCreationGate.Role);
            await Publish(host, "Ticket", Fields(), RecordCreationGate.Role);
            await Publish(host, "Form Ticket", Fields(), RecordCreationGate.FormOnly);
            var f = new Fixture();
            var clock = new RecordTemporalWriteOperationTests.Clock(T0);
            var gate = new RecordTemporalWriteOperationTests.Gate();
            var store = new FileJournalRecordWriteStore(f.PathName, clock);
            f.Writer = new(new AccessProvider(gate), host.Records, host.Registry, store, store, clock,
                RecordWriteFieldRuntimeTests.FixtureKinds(), new ValueDomainRuntime(new Source(), new ReadAuthority(), clock),
                store, store, store);
            f.Reader = new(store, new AccessProvider(gate), host.Records, clock);
            f.PartyA = await f.Seed(Party, "party-a");
            f.PartyB = await f.Seed(Party, "party-b");
            f.SiteRecord = await f.Seed(Site, "site");
            f._trigger = (await store.ReadCommittedAsync(Tenant, 0))[0];
            return f;
        }

        private static IReadOnlyList<FieldDefinition> Fields() =>
        [
            // Ruling 2026-12-01: a role text part with a literal-set domain and a party reference part.
            List("relatedParty", "role", "party"),
            new("owner", "Owner", Reference: PartyReference()),
            List("linked/party~x", "ro/le~", "who/m~"),
        ];

        private static FieldDefinition List(string key, string role, string party) => new(key, "Related party")
        {
            StructuredList = new(new(false, 0, 2, [], null),
            [
                new(role, "Role", new(new("text", "1.0.0", new Dictionary<string, string>()),
                    new(true, 1, 1, [], new(LiteralValues: ["requester", "assignee", "queue"])))),
                new(party, "Party", Reference: PartyReference()),
            ]),
        };

        private static RecordReferenceDefinition PartyReference()
            => new(Party, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block);

        private static async Task Publish(TestHost host, string name, IReadOnlyList<FieldDefinition> fields, RecordCreationGate gate)
        {
            var draft = await host.Records.CreateDraftAsync(new(Tenant, "eam", name, "1.0.0", fields, new(1, 0),
                ClassId: "eam.equipment", RecordClass: RecordClass.Master, PackageId: "eam-core", CreationGate: gate,
                CreationRoleId: gate == RecordCreationGate.Role ? "asset-author" : null)
                { AmendmentPolicy = new(true) { Mode = RecordAmendmentMode.Supersession }, HistoryPolicy = RecordHistoryPolicy.Enabled },
                "draft-" + name);
            await host.Records.PublishAsync(Tenant, draft.RecordTypeId, "1.0.0", 1, "publish-" + name);
        }

        private async Task<string> Seed(string type, string operation)
        {
            var seeded = await Writer.CreateAsync(new(Tenant, Actor), new(type, operation, []));
            Assert.True(seeded.Committed);
            return seeded.Receipt!.RecordId;
        }

        public async Task<JsonNode> Read(string recordId)
        {
            var read = await Reader.ReadAsync(new(Tenant, Actor), new(recordId));
            Assert.True(read.Found, read.Refusal);
            return JsonNode.Parse(read.Record!.Body.Span)!;
        }

        // The newest version of a record written by any channel; a temporal record answers through its history.
        public async Task<JsonNode> ReadLatest(string recordId)
        {
            var history = await Reader.ReadHistoryAsync(new(Tenant, Actor), recordId);
            return history.Status == RecordTemporalReadStatus.Found
                ? JsonNode.Parse(history.Records[^1].Record.Body.Span)!
                : await Read(recordId);
        }

        /// <summary>Submits one body through one write channel and reports the outcome in one shape.</summary>
        public async Task<Submission> Submit(string channel, string operation, string json)
        {
            var body = Json(json);
            RecordTemporalReceipt? predecessor = null;
            if (channel == "amend")
            {
                var seed = await Writer.CreateEffectiveAsync(new(Tenant, Actor),
                    new(Ticket, "seed-" + operation, Json($$"""{"relatedParty":[{{Row("seed", "queue", PartyA)}}]}"""), T0, null));
                Assert.True(seed.Committed);
                predecessor = seed.Receipt!;
            }
            var before = File.ReadAllBytes(PathName);
            switch (channel)
            {
                case "direct":
                    return Ordinary(await Writer.CreateAsync(new(Tenant, Actor), new(Ticket, operation, body)), before);
                case "form":
                    var acceptance = AuthoritySnapshotEncoding.Encode(new AuthorizationDecisionEvidence(
                        new AccessRequest("forms:submit-gate", "submitter-1", Tenant,
                            new AccessRecord(Tenant, "form", "capture@1.0.0", new Dictionary<string, JsonNode?>()), T0),
                        true, "None", "grant:submit@1", [], [], kind: "Gate"));
                    var command = new AcceptedRecordCreate(Tenant, "command-" + operation, "submitter-1", operation, FormTicket, body,
                        "records-write-intent/1", RecordWriteIntent.Digest(RecordWriteIntent.Encode(FormTicket, null, body)),
                        "capture@1.0.0", "acceptance-1", T0, T0, acceptance);
                    return Ordinary(await Writer.CompleteAcceptedAsync(new(Tenant, Worker), command), before);
                case "reaction":
                    return Ordinary(await Writer.CreateReactionAsync(new(Tenant, _trigger.Principal), new(_trigger,
                        new RecordReactionKey("wf.follow-up", "1.0.0", "on-created"),
                        new RecordReactionEffect("run-1", 0, operation, "create"), Ticket, body)), before);
                case "effective":
                    return Temporal(await Writer.CreateEffectiveAsync(new(Tenant, Actor), new(Ticket, operation, body, T0, null)), before);
                case "amend":
                    return Temporal(await Writer.AmendAsync(new(Tenant, Actor), new(predecessor!.Receipt.RecordId, operation,
                        new(predecessor.Temporal.Revision, predecessor.BindingHash), body, T1, null, "correction")), before);
                default:
                    throw new ArgumentOutOfRangeException(nameof(channel));
            }
        }

        private Submission Ordinary(RecordWriteOutcome outcome, byte[] before) => new(outcome.Committed,
            outcome.Receipt?.RecordId, outcome.Refusal?.Stage, outcome.Refusal?.Code, outcome.Refusal?.Pointers ?? [],
            before.AsSpan().SequenceEqual(File.ReadAllBytes(PathName)));

        private Submission Temporal(RecordTemporalWriteOutcome outcome, byte[] before) => new(outcome.Committed,
            outcome.Receipt?.Receipt.RecordId, outcome.Refusal?.Stage, outcome.Refusal?.Code, outcome.Pointers,
            before.AsSpan().SequenceEqual(File.ReadAllBytes(PathName)));

        public void Dispose()
        {
            var directory = Path.GetDirectoryName(PathName)!;
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
    }

    // Value-domain source facts for this host: no taxonomy and no record source, and every tenant-a principal may read a
    // declared literal. The literal set itself comes from the published declaration.
    private sealed class Source : IFieldDomainSource
    {
        public ValueTask<IFieldDomainSnapshot> OpenSnapshotAsync(TenantId tenant, CancellationToken cancellationToken = default)
            => ValueTask.FromResult<IFieldDomainSnapshot>(new Snapshot(tenant));
    }

    private sealed class Snapshot(TenantId tenant) : IFieldDomainSnapshot
    {
        public TenantId Tenant => tenant;
        public string Revision => "domain@1";
        public bool IsComplete => true;
        public IReadOnlyList<FieldDomainMember>? GetTaxonomyScheme(TaxonomySchemeReference scheme) => null;
        public IReadOnlyList<FieldDomainMember>? GetRecords(string recordTypeId) => null;
    }

    private sealed class ReadAuthority : IFieldDomainReadAuthority
    {
        public ValueTask<bool> CanReadAsync(FieldDomainScope scope, ValueDomainDefinition domain, FieldDomainMember member,
            CancellationToken cancellationToken = default) => ValueTask.FromResult(scope.Tenant.Value == "tenant-a");
    }
}
