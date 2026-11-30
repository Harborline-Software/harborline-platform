using Harborline.Blocks.BuilderDefinitions;

namespace Harborline.Blocks.EntityViews;

/// <summary>Resolves view widgets against Helm while preserving the host's other interaction capabilities.</summary>
public sealed class HelmViewInteractionRegistry(IHelmWidgetRegistry widgets, IViewInteractionRegistry interactions) : IViewInteractionRegistry
{
    private readonly IHelmWidgetRegistry _widgets = widgets ?? throw new ArgumentNullException(nameof(widgets));
    private readonly IViewInteractionRegistry _interactions = interactions ?? throw new ArgumentNullException(nameof(interactions));

    /// <inheritdoc />
    public async ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (string.IsNullOrWhiteSpace(widget) || _widgets.Resolve(widget) is not { } resolved)
            return null;
        return await _interactions.ResolveWidgetAsync(resolved.Id, cancellationToken).ConfigureAwait(false) ?? new(resolved.Id, []);
    }

    /// <inheritdoc />
    public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) =>
        _interactions.HasRowActionAsync(action, cancellationToken);

    /// <inheritdoc />
    public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) =>
        _interactions.HasWorkflowTransitionAsync(transition, cancellationToken);
}
