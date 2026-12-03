namespace Harborline.UIAdapters.Blazor.Components.AI;
/// <summary>Where a conversation thread stands: open (the default), waiting on the viewer, or settled.</summary>
public enum ConversationState
{
    /// <summary>An ordinary thread; no state modifier.</summary>
    Open,
    /// <summary>The thread waits on the viewer: a raised, outlined row.</summary>
    Waiting,
    /// <summary>The thread is settled: a muted title.</summary>
    Settled
}
