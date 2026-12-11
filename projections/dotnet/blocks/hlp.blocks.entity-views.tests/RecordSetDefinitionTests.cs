using Xunit;

namespace Harborline.Blocks.EntityViews.Tests;

public sealed class RecordSetDefinitionTests
{
    [Fact]
    public void ADR0210_Decision1_ADR0208_Decision1_views_ck_15_WirePreservesRecordSetDefinition()
    {
        const string body = "{\"tenant\":\"tenant-a\",\"id\":\"open-items\",\"name\":\"Open items\",\"source\":{\"recordType\":\"orders\"},\"projection\":[],\"traversals\":[],\"order\":[]}";
        var parsed = RecordSetDefinitionJson.Deserialize(body);
        Assert.Equal("tenant-a", parsed.Tenant);
        Assert.Equal("open-items", parsed.Id);
        Assert.Equal("orders", parsed.Source.RecordType);
        Assert.Equal(body, RecordSetDefinitionJson.Serialize(parsed));
    }

    [Theory]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("{\"tenant\":\"a\",\"tenant\":\"b\"}")]
    public void ADR0208_Decision1_views_ck_15_MalformedWireIsRefused(string body)
    {
        Assert.Throws<System.Text.Json.JsonException>(() => RecordSetDefinitionJson.Deserialize(body));
    }
}
