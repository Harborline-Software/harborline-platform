using Harborline.Blocks.BuilderDefinitions;

namespace Harborline.Blocks.EntityViews;

/// <summary>A pinned definition with its effective consumer override permission.</summary>
public sealed record ResolvedRecordSet(RecordSetDefinition Definition, bool AllowOrderOverride)
{
    /// <summary>The authored limit, if present.</summary>
    public int? ResultLimit => Definition.ResultLimit;
}

/// <summary>Resolves a typed record set only through its exact consumer pin.</summary>
public sealed class RecordSetResolver(IVersionedDefinitionStore store)
{
    private readonly RecordSetPinResolver _pins = new(store);

    /// <summary>Returns the published definition named by the pin.</summary>
    public async ValueTask<ResolvedRecordSet> ResolveAsync(string tenant, string? consumerPackageId, RecordSetPin? pin, CancellationToken cancellationToken = default)
    {
        var revision = await _pins.ResolveAsync(tenant, consumerPackageId, pin, cancellationToken).ConfigureAwait(false);
        var definition = RecordSetDefinitionJson.Deserialize(revision.Document.BodyJson);
        return new(definition, definition.AllowOrderOverride ?? false);
    }
}


