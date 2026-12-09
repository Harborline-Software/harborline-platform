using Harborline.Blocks.BuilderDefinitions.Tickets;
using Xunit;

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
}
