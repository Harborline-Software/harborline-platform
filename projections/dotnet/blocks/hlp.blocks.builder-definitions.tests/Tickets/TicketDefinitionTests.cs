using Harborline.Blocks.BuilderDefinitions;
using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests.Tickets;

public sealed class TicketDefinitionTests
{
    // TMF621 v5.0.1 TroubleTicket.name is a string.
    [Fact]
    public void Subject_has_the_TMF_name_and_text_type()
    {
        var producer = typeof(PlatformPackageSeed).Assembly.GetType("Harborline.Blocks.BuilderDefinitions.Tickets.TicketPackageSeed");
        Assert.NotNull(producer);
        var definition = Assert.IsType<RecordTypeDocument>(producer.GetProperty("RecordType")!.GetValue(null));
        var field = Assert.Single(definition.Fields, field => field.FieldKey == "name");
        Assert.Equal("text", field.Binding!.Kind.KindId);
        Assert.Equal(1, field.Binding.Constraints.MaximumCount);
    }
}
