using Harborline.Contracts.Fields;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions.Tickets;

/// <summary>In-progress Tickets record definition. TMF621 v5.0.1 TroubleTicket.name is the subject.</summary>
public static class TicketPackageSeed
{
    /// <summary>The ticket record definition under construction.</summary>
    public static RecordTypeDocument RecordType { get; } = new(
        new RecordsDefinitionEnvelope("bootstrap", "tickets", new DefinitionContractVersion(1, 0), "harborline.tickets"),
        "Ticket", "tickets.ticket",
        [new FieldDefinition("name", "Subject", new FieldBindingDefinition(
            new FieldKindReference("text", "1.0.0", new Dictionary<string, string>()),
            new FieldConstraintDefinition(false, 0, 1, [], null)))],
        ClassId: "tickets.ticket", RecordClass: RecordClass.Transactional);
}
