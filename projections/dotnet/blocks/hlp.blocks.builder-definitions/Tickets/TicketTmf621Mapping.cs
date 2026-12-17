using System.Text.Json.Nodes;

namespace Harborline.Blocks.BuilderDefinitions.Tickets;

/// <summary>Lossless mapping of the declared Ticket fields to the TMF621 v5.0.1 resource shape.</summary>
public static class TicketTmf621Mapping
{
    private static readonly Dictionary<string, string> Channels = new(StringComparer.Ordinal)
    {
        ["portal"] = "urn:harborline:channel:portal", ["email"] = "urn:harborline:channel:email",
        ["phone"] = "urn:harborline:channel:phone", ["pilot"] = "urn:harborline:channel:pilot",
    };
    private static readonly string[] Scalars = ["id", "href", "name", "description", "severity", "ticketType", "priority", "status", "statusChangeReason", "statusChangeDate", "creationDate", "lastUpdate", "requestedResolutionDate", "expectedResolutionDate", "resolutionDate"];
    private const string RowId = "x-harborline-row-id";

    /// <summary>Exports a ticket. Notes belong to the T-1245 record-channel integration and are refused here.</summary>
    public static JsonObject Export(JsonObject ticket) => Map(ticket, true);

    /// <summary>Imports a ticket. Fields without a mapping are refused rather than discarded.</summary>
    public static JsonObject Import(JsonObject document) => Map(document, false);

    private static JsonObject Map(JsonObject input, bool export)
    {
        var output = new JsonObject();
        foreach (var (key, value) in input)
        {
            if (Scalars.Contains(key, StringComparer.Ordinal)) { output[key] = value?.DeepClone(); continue; }
            if (!export && key == "@type" && value?.GetValue<string>() == "TroubleTicket") continue;
            if (key == "note") throw new ArgumentException("note mapping is deferred to T-1245");
            if (key == "channel")
            {
                string? id;
                if (export)
                {
                    var name = value?.GetValue<string>();
                    if (name is null || !Channels.TryGetValue(name, out id)) throw new ArgumentException("Unmapped channel");
                    output[key] = new JsonObject { ["@type"] = "ChannelRef", ["id"] = id };
                }
                else
                {
                    var channel = value as JsonObject ?? throw new ArgumentException("Invalid ChannelRef");
                    if (channel.Any(p => p.Key is not ("@type" or "id")) || channel["@type"]?.GetValue<string>() != "ChannelRef") throw new ArgumentException("Invalid ChannelRef");
                    id = channel["id"]?.GetValue<string>();
                    var match = Channels.SingleOrDefault(p => p.Value == id);
                    if (match.Key is null) throw new ArgumentException("Unmapped channel reference");
                    output[key] = match.Key;
                }
                continue;
            }
            if (key is "relatedParty" or "troubleTicketRelationship" or "externalIdentifier" or "statusChangeHistory" or "troubleTicketCharacteristic" or "attachment")
            {
                var rows = value as JsonArray ?? throw new ArgumentException($"Invalid {key}");
                var mapped = new JsonArray();
                foreach (var item in rows) mapped.Add(MapRow(key, item as JsonObject ?? throw new ArgumentException($"Invalid {key} row"), export));
                output[key] = mapped;
                continue;
            }
            throw new ArgumentException($"Unsupported field: {key}");
        }
        if (export) output["@type"] = "TroubleTicket";
        return output;
    }

    private static JsonObject MapRow(string field, JsonObject row, bool export)
    {
        var result = new JsonObject();
        foreach (var (key, value) in row)
        {
            if (!export && key == "@type") continue;
            if (field == "attachment")
            {
                var target = export ? key switch { "content_id" => "id", "display_name" => "name", "media_type" => "x-harborline-media-type", "length" => "x-harborline-length", "owner" => "x-harborline-owner", _ => throw new ArgumentException("Unsupported attachment property") }
                    : key switch { "id" => "content_id", "name" => "display_name", "x-harborline-media-type" => "media_type", "x-harborline-length" => "length", "x-harborline-owner" => "owner", _ => throw new ArgumentException("Unsupported attachment property") };
                result[target] = value?.DeepClone(); continue;
            }
            if (field is "relatedParty" or "troubleTicketRelationship")
            {
                var referenceKey = field == "relatedParty" ? "party" : "ticket";
                var tmfKey = field == "relatedParty" ? "partyOrPartyRole" : "id";
                if (export && key == referenceKey)
                {
                    var reference = value as JsonObject ?? throw new ArgumentException("Invalid reference");
                    var type = field == "relatedParty" ? "platform.party" : "tickets.ticket";
                    if (reference.Count != 2 || reference["type"]?.GetValue<string>() != type || reference["id"] is null) throw new ArgumentException("Invalid reference");
                    result[tmfKey] = field == "relatedParty" ? new JsonObject { ["@type"] = "PartyRef", ["id"] = reference["id"]!.DeepClone() } : reference["id"]!.DeepClone();
                    continue;
                }
                if (!export && key == tmfKey)
                {
                    JsonNode? id = value;
                    if (field == "relatedParty")
                    {
                        var reference = value as JsonObject ?? throw new ArgumentException("Invalid PartyRef");
                        if (reference.Count != 2 || reference["@type"]?.GetValue<string>() != "PartyRef") throw new ArgumentException("Invalid PartyRef");
                        id = reference["id"];
                    }
                    if (id is null) throw new ArgumentException("Missing reference id");
                    result[referenceKey] = new JsonObject { ["type"] = field == "relatedParty" ? "platform.party" : "tickets.ticket", ["id"] = id.DeepClone() }; continue;
                }
            }
            var targetKey = export && key == "id" && field != "troubleTicketCharacteristic" ? RowId
                : !export && key == RowId ? "id"
                : field == "externalIdentifier" && export && key == "externalId" ? "id"
                : field == "externalIdentifier" && !export && key == "id" ? "externalId" : key;
            var allowed = field switch
            {
                "relatedParty" => targetKey is "role" or RowId or "id",
                "troubleTicketRelationship" => targetKey is "relationshipType" or RowId or "id",
                "externalIdentifier" => targetKey is "owner" or "externalIdentifierType" or "externalId" or "id" or RowId,
                "statusChangeHistory" => targetKey is "status" or "statusChangeDate" or "statusChangeReason" or "id" or RowId,
                "troubleTicketCharacteristic" => targetKey is "id" or "name" or "valueType" or "value",
                _ => false,
            };
            if (!allowed) throw new ArgumentException($"Unsupported {field} property: {key}");
            result[targetKey] = value?.DeepClone();
        }
        if (export) result["@type"] = field switch { "attachment" => "AttachmentRef", "relatedParty" => "RelatedPartyRefOrPartyRoleRef", "troubleTicketRelationship" => "TroubleTicketRelationship", "externalIdentifier" => "ExternalIdentifier", "statusChangeHistory" => "StatusChange", _ => "StringCharacteristic" };
        return result;
    }
}


