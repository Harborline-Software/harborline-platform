using Harborline.UIAdapters.Blazor.Components.AI;
namespace Harborline.UIAdapters.Blazor.Tests;
public sealed record HostRow(string Id, string? Title = null, bool Current = false, ConversationState State = ConversationState.Open, int UnreadCount = 0, string? UnreadLabel = null, string? ActionLabel = null, string? Icon = null, string? Time = null, string? Status = null, string? Preview = null, string? PinnedLabel = null)
{
    public string Title { get; init; } = Title ?? Id;
}
public sealed record HostGroup(string? Heading, IReadOnlyList<HostRow> Rows, bool Collapsible = false, bool? Open = null, bool DefaultOpen = false);
