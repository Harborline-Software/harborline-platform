using Harborline.Blocks.BuilderDefinitions.Tickets;
using Harborline.Kernel.SchemaValidation;
using Harborline.Kernel.SchemaValidation.Records;
using Harborline.Contracts.Fields;
using Harborline.Foundation.FieldRuntime;
using System.Text;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests.Tickets;

public sealed class TicketDefinitionTests
{
    [Fact]
    public void Field_inventory_declares_every_T1230_TMF621_field()
    {
        string[] inventory = ["id", "href", "name", "description", "ticketType", "severity", "priority", "status", "statusChangeReason", "statusChangeDate", "statusChangeHistory", "creationDate", "lastUpdate", "requestedResolutionDate", "expectedResolutionDate", "resolutionDate", "channel", "relatedParty", "relatedEntity", "note", "attachment", "troubleTicketRelationship", "troubleTicketCharacteristic", "externalIdentifier"];
        foreach (var name in inventory)
            Assert.Contains(TicketPackageSeed.RecordType.Fields, field => field.FieldKey == name);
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
    [InlineData("""{"severity":"major","ticketType":"incident"}""")]
    [InlineData("""{"description":"broken","ticketType":"incident"}""")]
    [InlineData("""{"description":"broken","severity":"major"}""")]
    public async Task Missing_each_TMF_required_creation_field_is_refused_by_the_runtime_schema(string incomplete)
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
        Assert.True((await registry.ValidateAsync(schema.Id,
            Encoding.UTF8.GetBytes("""{"description":"broken","severity":"major","ticketType":"incident"}"""))).IsValid);
        Assert.False((await registry.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes(incomplete))).IsValid);
    }
}

