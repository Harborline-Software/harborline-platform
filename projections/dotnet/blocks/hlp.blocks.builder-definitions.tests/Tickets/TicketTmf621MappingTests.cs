using System.Text.Json.Nodes;
using Harborline.Blocks.BuilderDefinitions.Tickets;
using Xunit;

namespace Harborline.Blocks.BuilderDefinitions.Tests.Tickets;

public sealed class TicketTmf621MappingTests
{
    // TMF621 v5.0.1 TroubleTicket, PartyRef, TroubleTicketRelationship, StatusChange,
    // ExternalIdentifier, StringCharacteristic and AttachmentRef schemas are the document oracle.
    [Fact]
    public void Round_trip_declared_fields_and_follow_up_relationship_match_TMF621_document()
    {
        var ticket = JsonNode.Parse("""
        {"id":"T-2","href":"/tickets/T-2","name":"Follow-up","description":"broken","severity":"major","ticketType":"incident","priority":"high","status":"inProgress","statusChangeReason":"reopened","statusChangeDate":"2026-12-09T12:00:00Z","creationDate":"2026-12-09T10:00:00Z","lastUpdate":"2026-12-09T12:00:00Z","requestedResolutionDate":"2026-12-10T12:00:00Z","expectedResolutionDate":"2026-12-11T12:00:00Z","resolutionDate":"2026-12-12T12:00:00Z","channel":"portal","relatedParty":[{"id":"rp-1","role":"requester","party":{"type":"platform.party","id":"Org/Élan"}}],"troubleTicketRelationship":[{"id":"rel-1","relationshipType":"follow-up","ticket":{"type":"tickets.ticket","id":"T-1"}}],"statusChangeHistory":[{"id":"sc-1","status":"inProgress","statusChangeDate":"2026-12-09T12:00:00Z","statusChangeReason":"reopened"}],"externalIdentifier":[{"id":"ext-row","owner":"crm","externalIdentifierType":"case","externalId":"EXT-1"}],"troubleTicketCharacteristic":[{"id":"char-1","name":"buildingCode","valueType":"string","value":"north"}],"attachment":[{"content_id":"hmac-sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","length":1,"media_type":"text/plain","display_name":"a.txt","owner":{"record":"T-2","element":"attachment"}}]}
        """)!.AsObject();
        var document = JsonNode.Parse("""
        {"@type":"TroubleTicket","id":"T-2","href":"/tickets/T-2","name":"Follow-up","description":"broken","severity":"major","ticketType":"incident","priority":"high","status":"inProgress","statusChangeReason":"reopened","statusChangeDate":"2026-12-09T12:00:00Z","creationDate":"2026-12-09T10:00:00Z","lastUpdate":"2026-12-09T12:00:00Z","requestedResolutionDate":"2026-12-10T12:00:00Z","expectedResolutionDate":"2026-12-11T12:00:00Z","resolutionDate":"2026-12-12T12:00:00Z","channel":{"@type":"ChannelRef","id":"urn:harborline:channel:portal"},"relatedParty":[{"@type":"RelatedPartyRefOrPartyRoleRef","x-harborline-row-id":"rp-1","role":"requester","partyOrPartyRole":{"@type":"PartyRef","id":"Org/Élan"}}],"troubleTicketRelationship":[{"@type":"TroubleTicketRelationship","x-harborline-row-id":"rel-1","relationshipType":"follow-up","id":"T-1"}],"statusChangeHistory":[{"@type":"StatusChange","x-harborline-row-id":"sc-1","status":"inProgress","statusChangeDate":"2026-12-09T12:00:00Z","statusChangeReason":"reopened"}],"externalIdentifier":[{"@type":"ExternalIdentifier","x-harborline-row-id":"ext-row","owner":"crm","externalIdentifierType":"case","id":"EXT-1"}],"troubleTicketCharacteristic":[{"@type":"StringCharacteristic","id":"char-1","name":"buildingCode","valueType":"string","value":"north"}],"attachment":[{"@type":"AttachmentRef","id":"hmac-sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","x-harborline-length":1,"x-harborline-media-type":"text/plain","name":"a.txt","x-harborline-owner":{"record":"T-2","element":"attachment"}}]}
        """)!.AsObject();
        Assert.True(JsonNode.DeepEquals(document, TicketTmf621Mapping.Export(ticket)));
        Assert.True(JsonNode.DeepEquals(ticket, TicketTmf621Mapping.Import(document)));
        Assert.True(JsonNode.DeepEquals(ticket, TicketTmf621Mapping.Import(TicketTmf621Mapping.Export(ticket))));
    }

    [Theory]
    [InlineData("portal", "urn:harborline:channel:portal")]
    [InlineData("email", "urn:harborline:channel:email")]
    [InlineData("phone", "urn:harborline:channel:phone")]
    [InlineData("pilot", "urn:harborline:channel:pilot")]
    public void Round_trip_channel_uses_explicit_reference_id(string channel, string id)
    {
        var ticket = new JsonObject { ["channel"] = channel };
        var expected = new JsonObject { ["@type"] = "TroubleTicket", ["channel"] = new JsonObject { ["@type"] = "ChannelRef", ["id"] = id } };
        Assert.True(JsonNode.DeepEquals(expected, TicketTmf621Mapping.Export(ticket)));
        Assert.True(JsonNode.DeepEquals(ticket, TicketTmf621Mapping.Import(expected)));
    }

    [Theory]
    [InlineData("""{"channel":{"@type":"ChannelRef","id":"unknown"}}""")]
    [InlineData("""{"channel":{"@type":"ChannelRef","name":"portal"}}""")]
    [InlineData("""{"relatedEntity":[]}""")]
    public void Round_trip_refuses_unmapped_channel_and_held_related_entity(string json) =>
        Assert.Throws<ArgumentException>(() => TicketTmf621Mapping.Import(JsonNode.Parse(json)!.AsObject()));

    [Fact]
    public void Round_trip_note_is_deferred_to_T1245() =>
        Assert.Contains("T-1245", Assert.Throws<ArgumentException>(() => TicketTmf621Mapping.Export(JsonNode.Parse("""{"note":[]}""")!.AsObject())).Message);
}
