using Harborline.Contracts.Fields;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions.Tickets;

/// <summary>In-progress Tickets record definition.</summary>
public static class TicketPackageSeed
{
    /// <summary>The ticket record definition under construction.</summary>
    public static RecordTypeDocument RecordType { get; } = new(
        new RecordsDefinitionEnvelope("bootstrap", "tickets", new DefinitionContractVersion(1, 0), "harborline.tickets"),
        "Ticket", "tickets.ticket",
        [
            // TMF621 v5.0.1 TroubleTicket and TroubleTicket_FVO: these are single strings;
            // the FVO requires description, severity and ticketType on creation.
            Text("name", "Subject"),
            Text("description", "Description", true),
            Text("severity", "Severity", true),
            Text("ticketType", "Ticket type", true),
            Text("priority", "Priority"),
            Text("statusChangeReason", "Status change reason"),
        ],
        ClassId: "tickets.ticket", RecordClass: RecordClass.Transactional);

    private static FieldDefinition Text(string key, string label, bool required = false) => new(key, label,
        new FieldBindingDefinition(new FieldKindReference("text", "1.0.0", new Dictionary<string, string>()),
            new FieldConstraintDefinition(required, 0, 1, [], null)));
}
