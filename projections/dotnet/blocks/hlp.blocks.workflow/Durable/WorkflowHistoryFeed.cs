using System.Security.Cryptography;
using System.Text;

namespace Harborline.Blocks.Workflow.Durable;

/// <summary>A committed fact with its run and sequence in Fact, and its inclusive checkpoint.</summary>
public sealed record WorkflowHistoryEntry(string TenantId, WorkflowEventRecord Fact, string Position);

/// <summary>
/// Resume after NextPosition. Persist Boundary for a fixed replay and pass it as through on subsequent
/// reads until AtBoundary. Omit through to follow new commits. Never compare or parse tokens.
/// On a fresh read PrefixRemoved warns of expired history even when Entries is empty.
/// </summary>
public sealed record WorkflowHistoryPage(IReadOnlyList<WorkflowHistoryEntry> Entries, string NextPosition,
    string Boundary, bool AtBoundary, bool PrefixRemoved, string OldestPosition) : WorkflowHistoryRead;

/// <summary>History after the checkpoint is incomplete. Stop and report the tenant. OldestPosition
/// is the exclusive checkpoint immediately before the oldest retained entry.</summary>
public sealed record WorkflowHistoryGap(string OldestPosition) : WorkflowHistoryRead;

/// <summary>The store has no feed.</summary>
public sealed record WorkflowHistoryUnavailable : WorkflowHistoryRead;

/// <summary>The provider, store, tenant or range is wrong, or the token is malformed.</summary>
public sealed record WorkflowHistoryInvalidPosition : WorkflowHistoryRead;

/// <summary>Result of a tenant history read.</summary>
public abstract record WorkflowHistoryRead;

public sealed partial class FileJournalWorkflowStore
{
    // Rebuild this index from validated, checksummed frames on open. A token binds the journal path,
    // tenant, preceding tenant history, committed byte boundary and frame digest. Moving the
    // journal to another path changes store identity. Indices never leave this process.
    private readonly Dictionary<string, TenantHistory> _history = new(StringComparer.Ordinal);
    private byte[] _frameDigest = [];

    private sealed class TenantHistory(string path, string tenant)
    {
        public string Origin { get; } = Token(System.Text.Json.JsonSerializer.Serialize(new[] { path, tenant }));
        public List<(string Position, WorkflowEventRecord Fact)> Items { get; } = [];
        public Dictionary<string, int> Offsets { get; } = new(StringComparer.Ordinal);
        public string Position(int count) => count == 0 ? Origin : Items[count - 1].Position;
        public int Resolve(string token) => token == Origin ? 0 : Offsets.GetValueOrDefault(token, -1);

        public void Add(long end, byte[] digest, WorkflowEventRecord fact)
        {
            var token = Token(FormattableString.Invariant($"{Position(Items.Count)}:{end}:{Convert.ToHexString(digest)}"));
            Items.Add((token, fact));
            Offsets.Add(token, Items.Count);
        }

        private static string Token(string input) => "hlwj1." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(input)));
    }

    private void RecordEvent(WorkflowEventRecord fact)
    {
        var tenant = _instances[fact.InstanceId].TenantId;
        if (!_history.TryGetValue(tenant, out var history))
            _history.Add(tenant, history = new TenantHistory(_options.JournalPath, tenant));
        history.Add(_journal.Position, _frameDigest, fact);
        _events.Add(fact);
    }

    /// <inheritdoc />
    public async Task<WorkflowHistoryRead> ReadHistoryAsync(string tenantId, int limit, string? after = null,
        string? through = null, CancellationToken ct = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(tenantId);
        ArgumentOutOfRangeException.ThrowIfLessThan(limit, 1);
        ArgumentOutOfRangeException.ThrowIfGreaterThan(limit, 1024);
        await EnterAsync(ct).ConfigureAwait(false);
        try
        {
            var history = _history.GetValueOrDefault(tenantId) ?? new TenantHistory(_options.JournalPath, tenantId);
            var start = after is null ? 0 : history.Resolve(after);
            var end = through is null ? history.Items.Count : history.Resolve(through);
            if (start < 0 || end < start) return new WorkflowHistoryInvalidPosition();
            var count = Math.Min(limit, end - start);
            var entries = new WorkflowHistoryEntry[count];
            for (var i = 0; i < count; i++)
            {
                var item = history.Items[start + i];
                entries[i] = new WorkflowHistoryEntry(tenantId, Clone(item.Fact), item.Position);
            }
            return new WorkflowHistoryPage(entries, history.Position(start + count), history.Position(end),
                start + count == end, false, history.Origin);
        }
        finally { _gate.Release(); }
    }
}
