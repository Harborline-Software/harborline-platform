namespace Harborline.Blocks.EntityViews;

/// <summary>Resolves widgets from the composed admission register and delegates other interactions to the host.</summary>
public sealed class HelmViewInteractionRegistry(ViewAdmissionRegisters registers, IViewInteractionRegistry interactions) : IViewInteractionRegistry
{
    private readonly ViewAdmissionRegisters _registers = registers ?? throw new ArgumentNullException(nameof(registers));
    private readonly IViewInteractionRegistry _interactions = interactions ?? throw new ArgumentNullException(nameof(interactions));

    /// <inheritdoc />
    public ValueTask<ViewWidgetDescriptor?> ResolveWidgetAsync(string widget, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return ValueTask.FromResult(_registers.Widgets.FirstOrDefault(candidate => candidate.Widget == widget));
    }

    /// <inheritdoc />
    public ValueTask<bool> HasRowActionAsync(string action, CancellationToken cancellationToken = default) =>
        _interactions.HasRowActionAsync(action, cancellationToken);

    /// <inheritdoc />
    public ValueTask<bool> HasWorkflowTransitionAsync(string transition, CancellationToken cancellationToken = default) =>
        _interactions.HasWorkflowTransitionAsync(transition, cancellationToken);
}
