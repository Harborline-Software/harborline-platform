using Harborline.Contracts.Fields;
using Harborline.Foundation.Definitions;
using Harborline.Kernel.SchemaValidation.Records;

namespace Harborline.Blocks.BuilderDefinitions.Tickets;

/// <summary>In-progress Tickets record definition.</summary>
public static class TicketPackageSeed
{
    private const int MaximumRows = 100;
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
            // TMF621 v5.0.1 Entity.id and Entity.href.
            Text("id", "Identifier"),
            Text("href", "Address"),
            // TMF621 v5.0.1 TroubleTicket.status (TroubleTicketStatusType).
            Text("status", "Status"),
            // TMF621 v5.0.1 TroubleTicket date-time properties.
            DateTimeField("statusChangeDate"),
            DateTimeField("creationDate"),
            DateTimeField("lastUpdate"),
            DateTimeField("requestedResolutionDate"),
            DateTimeField("expectedResolutionDate"),
            DateTimeField("resolutionDate"),
            // TMF621 v5.0.1 TroubleTicket.channel (ChannelRef): owner ruling Q56 narrows the intake source to four text values.
            // https://github.com/tmforum-apis/TMF621_TroubleTicket/blob/main/TMF621-Trouble_Ticket-v5.0.1.oas.yaml
            new("channel", "Intake source", new(new("text", "1.0.0", new Dictionary<string, string>()),
                new(false, 0, 1, [], new(LiteralValues: ["portal", "email", "phone", "pilot"])))),
            // TMF621 v5.0.1 TroubleTicket.attachment (AttachmentRefOrValue).
            new("attachment", "Attachment", new(new("attachment", "1.0.0", new Dictionary<string, string>()), new(false, 0, null, [], null))),
            // TMF621 v5.0.1 TroubleTicket.statusChangeHistory (StatusChange); DES-0030 §2.1 requires a finite bound.
            List("statusChangeHistory", Text("status", "Status"), DateTimeField("statusChangeDate"), Text("statusChangeReason", "Reason")),
            // TMF621 v5.0.1 TroubleTicket.relatedParty (RelatedPartyRefOrPartyRoleRef); DES-0030 §2.1 requires a finite bound.
            List("relatedParty", Text("role", "Role"), Reference("party", "platform.party")),
            // TMF621 v5.0.1 TroubleTicket.note (Note); DES-0030 §2.1 requires a finite bound.
            List("note", Text("author", "Author"), DateTimeField("date"), Text("text", "Text")),
            // TMF621 v5.0.1 TroubleTicket.troubleTicketRelationship (TroubleTicketRelationship); DES-0030 §2.1 requires a finite bound.
            List("troubleTicketRelationship", Text("relationshipType", "Relationship type"), Reference("ticket", "tickets.ticket")),
            // TMF621 v5.0.1 TroubleTicket.troubleTicketCharacteristic (Characteristic); DES-0030 §2.1 requires a finite bound.
            List("troubleTicketCharacteristic", Text("name", "Name"), Text("valueType", "Value type"), Text("value", "Value")),
            // TMF621 v5.0.1 TroubleTicket.externalIdentifier (ExternalIdentifier); DES-0030 §2.1 requires a finite bound.
            List("externalIdentifier", Text("owner", "Owner"), Text("externalIdentifierType", "Type"), Text("externalId", "External identifier")),
        ],
        ClassId: "tickets.ticket", RecordClass: RecordClass.Transactional);

    private static FieldDefinition Text(string key, string label, bool required = false) => new(key, label,
        new FieldBindingDefinition(new FieldKindReference("text", "1.0.0", new Dictionary<string, string>()),
            new FieldConstraintDefinition(required, 0, 1, [], null)));

    private static FieldDefinition DateTimeField(string key) => new(key, key,
        new(new("datetime", "1.0.0", new Dictionary<string, string>()), new(false, 0, 1, [], null)));

    private static FieldDefinition Reference(string key, string? target) => new(key, key,
        Reference: new(target, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block));

    private static FieldDefinition List(string key, params FieldDefinition[] parts) => new(key, key)
    { StructuredList = new(new(false, 0, MaximumRows, [], null), parts) };
}
