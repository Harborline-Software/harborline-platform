using Harborline.Blocks.BuilderDefinitions.Tickets;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Harborline.Contracts.Fields;
using Harborline.Foundation.FieldRuntime;
using Harborline.Foundation.Definitions;
using Harborline.Foundation.Authorization;
using System.Text.Json;
using TenantId = Harborline.Foundation.Assets.Common.TenantId;
using System.Text;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests.Tickets;

public sealed class TicketDefinitionTests
{
    // TMF621 v5.0.1 TroubleTicket and referenced schemas; value is narrowed to string.
    [Fact]
    public void Types_each_inventory_field_matches_TMF621_or_its_declared_narrowing()
    {
        var expected = new Dictionary<string, string>
        {
            ["id"] = "text", ["href"] = "text", ["name"] = "text", ["description"] = "text",
            ["ticketType"] = "text", ["severity"] = "text", ["priority"] = "text", ["status"] = "text",
            ["statusChangeReason"] = "text", ["statusChangeDate"] = "datetime", ["creationDate"] = "datetime",
            ["lastUpdate"] = "datetime", ["requestedResolutionDate"] = "datetime", ["expectedResolutionDate"] = "datetime",
            ["resolutionDate"] = "datetime", ["channel"] = "text", ["attachment"] = "attachment",
            ["statusChangeHistory"] = "list", ["relatedParty"] = "list",
            ["note"] = "list", ["troubleTicketRelationship"] = "list", ["troubleTicketCharacteristic"] = "list",
            ["externalIdentifier"] = "list",
        };
        var rows = new Dictionary<string, Dictionary<string, string>>
        {
            ["statusChangeHistory"] = new() { ["status"] = "text", ["statusChangeDate"] = "datetime", ["statusChangeReason"] = "text" },
            ["relatedParty"] = new() { ["role"] = "text", ["party"] = "reference" },
            ["note"] = new() { ["author"] = "text", ["date"] = "datetime", ["text"] = "text" },
            ["troubleTicketRelationship"] = new() { ["relationshipType"] = "text", ["ticket"] = "reference" },
            ["troubleTicketCharacteristic"] = new() { ["name"] = "text", ["valueType"] = "text", ["value"] = "text" },
            ["externalIdentifier"] = new() { ["owner"] = "text", ["externalIdentifierType"] = "text", ["externalId"] = "text" },
        };

        Assert.Equal(expected.Count, TicketPackageSeed.RecordType.Fields.Count);
        foreach (var (name, kind) in expected)
        {
            var field = Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == name);
            Assert.Equal(kind, Kind(field));
            if (!rows.TryGetValue(name, out var parts)) continue;
            Assert.Equal(parts.Count, field.StructuredList!.Parts.Count);
            foreach (var (partName, partKind) in parts)
                Assert.Equal(partKind, Kind(Assert.Single(field.StructuredList.Parts, p => p.FieldKey == partName)));
        }
        var channel = Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == "channel");
        Assert.Equal(new[] { "portal", "email", "phone", "pilot" }, channel.Binding!.Constraints.ValueDomain!.LiteralValues);
        var party = Assert.Single(Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == "relatedParty").StructuredList!.Parts, p => p.FieldKey == "party");
        Assert.Equal("platform.party", party.Reference!.TargetTypeId);
        var ticket = Assert.Single(Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == "troubleTicketRelationship").StructuredList!.Parts, p => p.FieldKey == "ticket");
        Assert.Equal("tickets.ticket", ticket.Reference!.TargetTypeId);

        static string? Kind(FieldDefinition field) => field.StructuredList is not null ? "list"
            : field.Reference is not null ? "reference" : field.Binding?.Kind.KindId;
    }

    [Fact]
    public void Field_inventory_declares_every_T1230_TMF621_field()
    {
        // relatedEntity needs trait-target references, held for T-615/trait-target-resolution-and-history.
        const string heldForFollowUp = "relatedEntity";
        string[] inventory = ["id", "href", "name", "description", "ticketType", "severity", "priority", "status", "statusChangeReason", "statusChangeDate", "statusChangeHistory", "creationDate", "lastUpdate", "requestedResolutionDate", "expectedResolutionDate", "resolutionDate", "channel", "relatedParty", "note", "attachment", "troubleTicketRelationship", "troubleTicketCharacteristic", "externalIdentifier"];
        foreach (var name in inventory)
            Assert.Contains(TicketPackageSeed.RecordType.Fields, field => field.FieldKey == name);
        Assert.DoesNotContain(TicketPackageSeed.RecordType.Fields, field => field.FieldKey == heldForFollowUp);
    }

    [Theory]
    [InlineData("portal", true)]
    [InlineData("email", true)]
    [InlineData("phone", true)]
    [InlineData("pilot", true)]
    [InlineData("unknown", false)]
    [InlineData("Portal", false)]
    public async Task Channel_admits_only_the_owner_ruled_intake_values(string channel, bool admitted)
    {
        using var fixture = await TicketWriteFixture.Create();
        var writer = fixture.Writer;
        var domains = fixture.Domains;
        var kinds = fixture.Kinds;
        var json = System.Text.Json.JsonSerializer.Serialize(new { description = "broken", severity = "major", ticketType = "incident", channel });
        using var body = JsonDocument.Parse(json);
        var result = await writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "write", System.Text.Json.Nodes.JsonNode.Parse(json)!.AsObject()));
        Assert.Equal(admitted, result.Committed);
        if (!admitted)
        {
            Assert.Equal("entity.validation.body_invalid", result.Refusal!.Code);
            Assert.Equal(["/channel"], result.Refusal.Pointers);
            var binding = Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == "channel").Binding!;
            var constraints = await domains.IntersectAsync([binding.Constraints], new(new TenantId(Tenant), "writer"), "/channel");
            Assert.Equal("field.value_outside_domain", Assert.Single(domains.Validate(constraints,
                kinds.Bind(binding.Kind, "/channel"), body.RootElement.GetProperty("channel"), "/channel")).Code);
        }
    }

    private sealed class TicketWriteFixture : IDisposable
    {
        public required RecordWriteOperation Writer { get; init; }
        public required RecordReadOperation Reader { get; init; }
        public required FieldKindRuntime Kinds { get; init; }
        public required ValueDomainRuntime Domains { get; init; }
        public required string PathName { get; init; }
        public static async Task<TicketWriteFixture> Create()
        {
            var kinds = new FieldKindRuntime(new FieldKindRegistry([
            new("text", "1.0.0", null), new("datetime", "1.0.0", null, TemporalFormat: "date-time"),
            new("attachment", "1.0.0", null, FieldScalarValueShape.ContentReference),
        ]), 100);
        var validator = new RecordsIntentValidator();
        var compiler = new RecordTypeSchemaCompiler(validator, kinds, new SharedValueDomainAdmission());
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
        var catalogue = new InMemoryVersionedDefinitionStore(new Dictionary<DefinitionKind, DefinitionAdmission>
        {
            [DefinitionKind.Records] = RecordTypeDefinitionStore.Admission(Window, validator),
            [DefinitionKind.Classes] = ClassDefinitionStore.Admission(Window),
        });
        var classes = new ClassDefinitionStore(catalogue);
        await classes.CreateDraftAsync(new(Tenant, "eam", "Equipment", "1.0.0", new(1, 0), "eam-core"), "class");
        await classes.PublishAsync(Tenant, "eam.equipment", "1.0.0", 1, "class-publish");
        var records = new RecordTypeDefinitionStore(catalogue, compiler, new(kinds), registry, Window, roles: CreationRoles);
        async Task Publish(string section, string name, IReadOnlyList<FieldDefinition> fields)
        {
            var draft = await records.CreateDraftAsync(new(Tenant, section, name, "1.0.0", fields, new(1, 0),
                ClassId: "eam.equipment", RecordClass: RecordClass.Master, PackageId: "eam-core",
                CreationGate: RecordCreationGate.Role, CreationRoleId: "asset-author"), "draft-" + name);
            await records.PublishAsync(Tenant, draft.RecordTypeId, "1.0.0", 1, "publish-" + name);
        }
        await Publish("platform", "Party", []);
        await Publish("tickets", "Ticket", TicketPackageSeed.RecordType.Fields);
        var clock = new RecordTemporalWriteOperationTests.Clock(new DateTimeOffset(2030, 1, 1, 0, 0, 0, TimeSpan.Zero));
        var path = Path.Combine(Path.GetTempPath(), "harborline", "ticket-channel", Guid.NewGuid().ToString("N"), "records.json");
        var store = new FileJournalRecordWriteStore(path, clock);
        var domains = new ValueDomainRuntime(new ChannelSource(), new ChannelReadAuthority(), clock);
        var writer = new RecordWriteOperation(new AccessProvider(new RecordTemporalWriteOperationTests.Gate()), records,
            registry, store, store, clock, kinds, domains, store, store, store);
            var reader = new RecordReadOperation(store, new AccessProvider(new RecordTemporalWriteOperationTests.Gate()), records, clock);
            return new() { Writer = writer, Reader = reader, Kinds = kinds, Domains = domains, PathName = path };
        }
        public void Dispose()
        {
            var directory = Path.GetDirectoryName(PathName)!;
            if (Directory.Exists(directory)) Directory.Delete(directory, true);
        }
    }

    private sealed class ChannelSource : IFieldDomainSource
    {
        public ValueTask<IFieldDomainSnapshot> OpenSnapshotAsync(TenantId tenant, CancellationToken cancellationToken = default)
            => ValueTask.FromResult<IFieldDomainSnapshot>(new ChannelSnapshot(tenant));
    }

    private sealed class ChannelSnapshot(TenantId tenant) : IFieldDomainSnapshot
    {
        public TenantId Tenant => tenant;
        public string Revision => "domain@1";
        public bool IsComplete => true;
        public IReadOnlyList<FieldDomainMember>? GetTaxonomyScheme(TaxonomySchemeReference scheme) => null;
        public IReadOnlyList<FieldDomainMember>? GetRecords(string recordTypeId) => null;
    }

    private sealed class ChannelReadAuthority : IFieldDomainReadAuthority
    {
        public ValueTask<bool> CanReadAsync(FieldDomainScope scope, ValueDomainDefinition domain, FieldDomainMember member,
            CancellationToken cancellationToken = default) => ValueTask.FromResult(scope.Tenant.Value == Tenant);
    }

    [Fact]
    public async Task Extensions_characteristic_survives_ticket_write_and_read()
    {
        using var fixture = await TicketWriteFixture.Create();
        var body = System.Text.Json.Nodes.JsonNode.Parse("""{"description":"broken","severity":"major","ticketType":"incident","troubleTicketCharacteristic":[{"id":"extension-1","name":"buildingCode","valueType":"string","value":"north"}]}""")!.AsObject();
        var written = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "extension", body));
        Assert.True(written.Committed, written.Refusal?.Code);
        var read = await fixture.Reader.ReadAsync(new(Tenant, "writer"), new(written.Receipt!.RecordId));
        Assert.True(read.Found, read.Refusal);
        using var stored = JsonDocument.Parse(read.Record!.Body);
        var row = Assert.Single(stored.RootElement.GetProperty("troubleTicketCharacteristic").EnumerateArray());
        Assert.Equal("extension-1", row.GetProperty("id").GetString());
        Assert.Equal("buildingCode", row.GetProperty("name").GetString());
        Assert.Equal("string", row.GetProperty("valueType").GetString());
        Assert.Equal("north", row.GetProperty("value").GetString());
    }

    [Fact]
    public async Task Extensions_undeclared_ticket_field_is_refused()
    {
        using var fixture = await TicketWriteFixture.Create();
        var body = System.Text.Json.Nodes.JsonNode.Parse("""{"description":"broken","severity":"major","ticketType":"incident","buildingCode":"north"}""")!.AsObject();
        var written = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "extra", body));
        Assert.False(written.Committed);
        Assert.Equal("entity.validation.body_invalid", written.Refusal!.Code);
        Assert.Contains("/buildingCode", written.Refusal.Pointers);
    }

    [Fact]
    public async Task Cardinality_attachment_admits_multiple_content_values_on_a_ticket_write()
    {
        var (outcome, storedCount) = await AttachmentWriteTests.WriteTicketAttachmentsAsync();
        Assert.True(outcome.Committed, outcome.Refusal?.Code);
        Assert.Equal(3, storedCount);
        var attachment = Assert.Single(TicketPackageSeed.RecordType.Fields, f => f.FieldKey == "attachment");
        Assert.Null(attachment.Binding!.Constraints.MaximumCount);
    }

    [Theory]
    [InlineData("relatedParty")]
    [InlineData("note")]
    [InlineData("troubleTicketRelationship")]
    [InlineData("statusChangeHistory")]
    [InlineData("troubleTicketCharacteristic")]
    [InlineData("externalIdentifier")]
    public async Task Cardinality_repeated_fields_admit_the_bound_and_refuse_one_over_without_truncation(string field)
    {
        using var fixture = await TicketWriteFixture.Create();
        const int maximumRows = 100;
        var party = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("platform.party", "party", new()));
        Assert.True(party.Committed, party.Refusal?.Code);
        var target = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "target",
            new() { ["description"] = "broken", ["severity"] = "major", ["ticketType"] = "incident" }));
        Assert.True(target.Committed, target.Refusal?.Code);
        System.Text.Json.Nodes.JsonObject Body(int count)
        {
            var rows = new System.Text.Json.Nodes.JsonArray();
            for (var i = 0; i < count; i++)
            {
                var row = new System.Text.Json.Nodes.JsonObject { ["id"] = $"row-{i}" };
                if (field == "relatedParty") row["party"] = new System.Text.Json.Nodes.JsonObject { ["type"] = "platform.party", ["id"] = party.Receipt!.RecordId };
                if (field == "troubleTicketRelationship") row["ticket"] = new System.Text.Json.Nodes.JsonObject { ["type"] = "tickets.ticket", ["id"] = target.Receipt!.RecordId };
                rows.Add(row);
            }
            return new() { ["description"] = "broken", ["severity"] = "major", ["ticketType"] = "incident", [field] = rows };
        }
        var accepted = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "at-bound", Body(maximumRows)));
        Assert.True(accepted.Committed, accepted.Refusal?.Code);
        var before = File.ReadAllBytes(fixture.PathName);
        var refused = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "over-bound", Body(maximumRows + 1)));
        Assert.False(refused.Committed);
        Assert.Equal("entity.validation.body_invalid", refused.Refusal!.Code);
        Assert.Equal([$"/{field}"], refused.Refusal.Pointers);
        Assert.Equal(before, File.ReadAllBytes(fixture.PathName));
    }

    [Theory]
    [InlineData("id")]
    [InlineData("href")]
    [InlineData("name")]
    [InlineData("description")]
    [InlineData("ticketType")]
    [InlineData("severity")]
    [InlineData("priority")]
    [InlineData("status")]
    [InlineData("statusChangeReason")]
    [InlineData("statusChangeDate")]
    [InlineData("creationDate")]
    [InlineData("lastUpdate")]
    [InlineData("requestedResolutionDate")]
    [InlineData("expectedResolutionDate")]
    [InlineData("resolutionDate")]
    [InlineData("channel")]
    public async Task Cardinality_single_valued_fields_refuse_a_second_value(string field)
    {
        using var fixture = await TicketWriteFixture.Create();
        var body = new System.Text.Json.Nodes.JsonObject { ["description"] = "broken", ["severity"] = "major", ["ticketType"] = "incident" };
        body[field] = new System.Text.Json.Nodes.JsonArray("first", "second");
        var refused = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "two-values", body));
        Assert.False(refused.Committed);
        Assert.Equal("entity.validation.body_invalid", refused.Refusal!.Code);
        Assert.Contains($"/{field}", refused.Refusal.Pointers);
    }

    // TMF621 v5.0.1 TroubleTicket and TroubleTicket_FVO (required on creation).
    [Theory]
    [InlineData("name", false)]
    [InlineData("description", true)]
    [InlineData("severity", true)]
    [InlineData("ticketType", true)]
    [InlineData("priority", false)]
    [InlineData("statusChangeReason", false)]
    public void Scalar_text_fields_match_TMF_type_cardinality_and_create_requiredness(string name, bool required)
    {
        var field = Assert.Single(TicketPackageSeed.RecordType.Fields, field => field.FieldKey == name);
        Assert.Equal("text", field.Binding!.Kind.KindId);
        Assert.Equal(1, field.Binding.Constraints.MaximumCount);
        Assert.Equal(required, field.Binding.Constraints.Required);
    }

    // TMF621 v5.0.1 TroubleTicket_FVO requires all three creation fields.
    [Theory]
    [InlineData("id", false)]
    [InlineData("href", false)]
    [InlineData("name", false)]
    [InlineData("description", true)]
    [InlineData("ticketType", true)]
    [InlineData("severity", true)]
    [InlineData("priority", false)]
    [InlineData("status", false)]
    [InlineData("statusChangeReason", false)]
    [InlineData("statusChangeDate", false)]
    [InlineData("statusChangeHistory", false)]
    [InlineData("creationDate", false)]
    [InlineData("lastUpdate", false)]
    [InlineData("requestedResolutionDate", false)]
    [InlineData("expectedResolutionDate", false)]
    [InlineData("resolutionDate", false)]
    [InlineData("channel", false)]
    [InlineData("relatedParty", false)]
    [InlineData("note", false)]
    [InlineData("attachment", false)]
    [InlineData("troubleTicketRelationship", false)]
    [InlineData("troubleTicketCharacteristic", false)]
    [InlineData("externalIdentifier", false)]
    public async Task Missing_each_TMF_required_creation_field_is_refused_by_the_runtime_schema(string field, bool required)
    {
        using var fixture = await TicketWriteFixture.Create();
        var (registry, schema) = await CompileTicket();
        var body = new System.Text.Json.Nodes.JsonObject { ["description"] = "broken", ["severity"] = "major", ["ticketType"] = "incident" };
        body.Remove(field);
        var validation = await registry.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes(body.ToJsonString()));
        Assert.Equal(!required, validation.IsValid);
        var result = await fixture.Writer.CreateAsync(new(Tenant, "writer"), new("tickets.ticket", "missing-field", body));
        Assert.Equal(!required, result.Committed);
        if (required)
        {
            Assert.Equal("entity.validation.body_invalid", result.Refusal!.Code);
        }
    }

    private static async Task<(InMemorySchemaRegistry Registry, Schema Schema)> CompileTicket()
    {
        var kinds = new FieldKindRuntime(new FieldKindRegistry([
            new("text", "1.0.0", null),
            new("datetime", "1.0.0", null, TemporalFormat: "date-time"),
            new("attachment", "1.0.0", null, FieldScalarValueShape.ContentReference),
        ]), 100);
        var compiler = new RecordTypeSchemaCompiler(fieldKindRuntime: kinds, valueDomainAdmission: new SharedValueDomainAdmission());
        var registry = new InMemorySchemaRegistry(fieldKindRuntime: kinds);
        var compiled = await compiler.CompileAndRegisterAsync(TicketPackageSeed.RecordType.ToDefinition(), null, registry);
        Assert.True(compiled.Schema is not null, string.Join(", ", compiled.Refusals));
        var schema = Assert.IsType<Schema>(compiled.Schema);
        return (registry, schema);
    }
}

