using Harborline.Blocks.BuilderDefinitions;

namespace Harborline.Blocks.EntityViews;

/// <summary>Resolves a typed record set only through its exact consumer pin.</summary>
public sealed class RecordSetResolver(IVersionedDefinitionStore store)
{
    private readonly RecordSetPinResolver _pins = new(store);

    /// <summary>Returns the published definition named by the pin.</summary>
    public async ValueTask<RecordSetDefinition> ResolveAsync(string tenant, string? consumerPackageId, RecordSetPin? pin, CancellationToken cancellationToken = default)
    {
        var revision = await _pins.ResolveAsync(tenant, consumerPackageId, pin, cancellationToken).ConfigureAwait(false);
        return RecordSetDefinitionJson.Deserialize(revision.Document.BodyJson);
    }
}

