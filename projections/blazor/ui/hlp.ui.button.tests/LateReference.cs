using Bunit;
using Microsoft.JSInterop;

namespace Harborline.UIAdapters.Blazor.Tests;

/// <summary>Holds an interop call returning a JS object reference until the test resolves it, so disposal can land while it is pending.</summary>
internal sealed class PendingReference(string identifier) : JSRuntimeInvocationHandler<IJSObjectReference>(invocation => invocation.Identifier == identifier, false);

/// <summary>A JS object reference that records the calls made on it and its disposal.</summary>
internal sealed class RecordingReference : IJSObjectReference
{
    public List<string> Calls { get; } = [];
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, object?[]? args) { Calls.Add(identifier); return ValueTask.FromResult(default(TValue)!); }
    public ValueTask<TValue> InvokeAsync<TValue>(string identifier, CancellationToken cancellationToken, object?[]? args) => InvokeAsync<TValue>(identifier, args);
    public ValueTask DisposeAsync() { Calls.Add("DisposeAsync"); return ValueTask.CompletedTask; }

    /// <summary>Waits up to a second for the component's continuation to reach this reference.</summary>
    public async Task SettleAsync(int calls)
    {
        for (var wait = 0; wait < 100 && Calls.Count < calls; wait++) await Task.Delay(10);
    }
}
