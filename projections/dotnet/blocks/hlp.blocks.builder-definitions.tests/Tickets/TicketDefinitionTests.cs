using Harborline.Blocks.BuilderDefinitions.Tickets;
using Harborline.Kernel.SchemaValidation;
using System.Text;
using Xunit;
using static Harborline.Blocks.BuilderDefinitions.Tests.RecordTypeDefinitionStoreTests;

namespace Harborline.Blocks.BuilderDefinitions.Tests.Tickets;

public sealed class TicketDefinitionTests
{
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

    // TMF621 v5.0.1 TroubleTicket: these six properties are date-time strings.
    [Theory]
    [InlineData("creationDate")]
    [InlineData("lastUpdate")]
    [InlineData("requestedResolutionDate")]
    [InlineData("expectedResolutionDate")]
    [InlineData("resolutionDate")]
    [InlineData("statusChangeDate")]
    public void Date_fields_declare_single_optional_dates(string name)
    {
        var field = Assert.Single(TicketPackageSeed.RecordType.Fields, field => field.FieldKey == name);
        Assert.Equal("date", field.Binding!.Kind.KindId);
        Assert.Equal(1, field.Binding.Constraints.MaximumCount);
        Assert.False(field.Binding.Constraints.Required);
    }

    // TMF621 v5.0.1 TroubleTicket_FVO requires all three creation fields.
    [Theory]
    [InlineData("""{"severity":"major","ticketType":"incident"}""")]
    [InlineData("""{"description":"broken","ticketType":"incident"}""")]
    [InlineData("""{"description":"broken","severity":"major"}""")]
    public async Task Missing_each_TMF_required_creation_field_is_refused_by_the_runtime_schema(string incomplete)
    {
        var host = Host();
        var compiled = await host.Compiler.CompileAndRegisterAsync(TicketPackageSeed.RecordType.ToDefinition(), null, host.Registry);
        var schema = Assert.IsType<Schema>(compiled.Schema);
        Assert.True((await host.Registry.ValidateAsync(schema.Id,
            Encoding.UTF8.GetBytes("""{"description":"broken","severity":"major","ticketType":"incident"}"""))).IsValid);
        Assert.False((await host.Registry.ValidateAsync(schema.Id, Encoding.UTF8.GetBytes(incomplete))).IsValid);
    }
}
