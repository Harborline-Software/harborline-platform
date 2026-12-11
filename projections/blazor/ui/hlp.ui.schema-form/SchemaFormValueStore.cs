using System.Collections;
using System.Runtime.CompilerServices;

namespace Harborline.UIAdapters.Blazor.Components.Forms;

internal sealed class SchemaFormValueStore
{
    private IReadOnlyDictionary<string, object?> values;
    private readonly Dictionary<string, Subscription> subscriptions = new(StringComparer.Ordinal);
    private static readonly IList EmptyRows = Array.Empty<object?>();
    private readonly Dictionary<string, CollectionRows> collections = new(StringComparer.Ordinal);
    private readonly ConditionalWeakTable<IList, RowEdit> rowEdits = new();
    private long rowSequence;

    public SchemaFormValueStore(IReadOnlyDictionary<string, object?> values) => this.values = values;

    public IReadOnlyDictionary<string, object?> Values => values;

    public object? Get(IReadOnlyList<object> path) => GetIn(values, path);

    public long NewRowKey() => ++rowSequence;

    public long[] RowKeys(IReadOnlyList<object> instancePath, IReadOnlyList<object> path)
    {
        var key = PathKey(instancePath);
        if (!collections.TryGetValue(key, out var collection))
        {
            var rows = Get(path) as IList ?? EmptyRows;
            collection = new(instancePath, rows, rows.Cast<object?>().Select(_ => NewRowKey()).ToArray());
            collections.Add(key, collection);
        }
        return collection.Keys;
    }

    public void ProposeRows(IReadOnlyList<object> path, IList after, long[] keys, long[] owner) =>
        rowEdits.Add(after, new(Get(path) as IList ?? EmptyRows, keys, owner));

    public void ProposeFieldEdit(IReadOnlyList<object> path, IReadOnlyDictionary<string, object?> next)
    {
        for (var index = 0; index < path.Count; index++)
        {
            if (path[index] is not int) continue;
            var prefix = path.Take(index).ToArray();
            if (Get(prefix) is IList before && GetIn(next, prefix) is IList after)
            {
                rowEdits.Remove(after);
                rowEdits.Add(after, new(before));
            }
        }
    }

    private List<object>? ResolveValuePath(IReadOnlyList<object> instancePath)
    {
        var path = new List<object>();
        for (var index = 1; index < instancePath.Count; index++)
        {
            if (instancePath[index] is string name)
            {
                path.Add(name);
                continue;
            }
            var key = PathKey(instancePath.Take(index));
            if (!collections.TryGetValue(key, out var collection)) return null;
            var row = Array.IndexOf(collection.Keys, (long)instancePath[index]);
            if (row < 0) return null;
            path.Add(row);
        }
        return path;
    }

    public object? FieldValue(IReadOnlyList<object> instancePath, IReadOnlyDictionary<string, object?> snapshot)
    {
        // Structured items include the item key immediately before the field name.
        var fieldPath = instancePath.Count == 2
            ? instancePath
            : instancePath.Take(instancePath.Count - 2).Append(instancePath[^1]).ToArray();
        return ResolveValuePath(fieldPath) is { } path ? GetIn(snapshot, path) : null;
    }

    private void ReconcileRows(IReadOnlyDictionary<string, object?> next)
    {
        foreach (var (key, collection) in collections.OrderBy(entry => entry.Value.Path.Count).ToArray())
        {
            if (ResolveValuePath(collection.Path) is not { } path)
            {
                collections.Remove(key);
                continue;
            }
            var rows = GetIn(next, path) as IList ?? EmptyRows;
            if (ReferenceEquals(collection.Rows, rows)) continue;
            if (rowEdits.TryGetValue(rows, out var proposal) && ReferenceEquals(proposal.Before, collection.Rows)
                && (proposal.Owner is null || ReferenceEquals(proposal.Owner, collection.Keys)))
            {
                collection.Keys = proposal.Keys ?? collection.Keys;
            }
            else
            {
                var previousIndexes = UniqueRowIndexes(collection.Rows);
                var nextIndexes = UniqueRowIndexes(rows);
                collection.Keys = rows.Cast<object?>().Select(row =>
                    row is not null && nextIndexes.ContainsKey(row) && previousIndexes.TryGetValue(row, out var index)
                        ? collection.Keys[index] : NewRowKey()).ToArray();
            }
            collection.Rows = rows;
        }
    }

    private static Dictionary<object, int> UniqueRowIndexes(IList rows)
    {
        var indexes = new Dictionary<object, int>(ReferenceEqualityComparer.Instance);
        var repeated = new HashSet<object>(ReferenceEqualityComparer.Instance);
        for (var index = 0; index < rows.Count; index++)
        {
            if (rows[index] is not { } row || row is string || row.GetType().IsValueType || repeated.Contains(row)) continue;
            if (!indexes.TryAdd(row, index))
            {
                indexes.Remove(row);
                repeated.Add(row);
            }
        }
        return indexes;
    }

    public IReadOnlyDictionary<string, object?> Set(IReadOnlyList<object> path, object? value)
    {
        var previous = values;
        values = (IReadOnlyDictionary<string, object?>)SetIn(values, path, value)!;
        ReconcileRows(values);
        NotifyChanged(previous, values, path);
        return values;
    }

    public IReadOnlyDictionary<string, object?> With(IReadOnlyList<object> path, object? value) =>
        (IReadOnlyDictionary<string, object?>)SetIn(values, path, value)!;

    public void Replace(IReadOnlyDictionary<string, object?> next)
    {
        if (ReferenceEquals(values, next)) return;
        var previous = values;
        ReconcileRows(next);
        values = next;
        foreach (var subscription in subscriptions.Values.ToArray())
        {
            if (!ValueEquals(GetIn(previous, subscription.Path), GetIn(next, subscription.Path)))
            {
                foreach (var listener in subscription.Listeners.ToArray()) listener();
            }
        }
    }

    public IDisposable Subscribe(IReadOnlyList<object> path, Action listener)
    {
        var key = PathKey(path);
        if (!subscriptions.TryGetValue(key, out var subscription))
        {
            subscription = new(path.ToArray());
            subscriptions.Add(key, subscription);
        }

        subscription.Listeners.Add(listener);
        return new CallbackDisposable(() =>
        {
            subscription.Listeners.Remove(listener);
            if (subscription.Listeners.Count == 0) subscriptions.Remove(key);
        });
    }

    private void NotifyChanged(
        IReadOnlyDictionary<string, object?> previous,
        IReadOnlyDictionary<string, object?> next,
        IReadOnlyList<object> changedPath)
    {
        for (var length = 1; length <= changedPath.Count; length++)
        {
            var prefix = changedPath.Take(length).ToArray();
            if (!subscriptions.TryGetValue(PathKey(prefix), out var subscription)) continue;
            if (ValueEquals(GetIn(previous, prefix), GetIn(next, prefix))) continue;
            foreach (var listener in subscription.Listeners.ToArray()) listener();
        }
    }

    private static object? GetIn(object? current, IReadOnlyList<object> path)
    {
        foreach (var segment in path)
        {
            current = segment switch
            {
                string key when current is IReadOnlyDictionary<string, object?> readOnly && readOnly.TryGetValue(key, out var value) => value,
                string key when current is IDictionary<string, object?> dictionary && dictionary.TryGetValue(key, out var value) => value,
                int index when current is IList list && index >= 0 && index < list.Count => list[index],
                _ => null,
            };
        }

        return current;
    }

    private static object? SetIn(object? node, IReadOnlyList<object> path, object? value)
    {
        if (path.Count == 0) return value;
        var head = path[0];
        var rest = path.Skip(1).ToArray();
        if (head is int index)
        {
            var array = node is IList existing ? existing.Cast<object?>().ToList() : [];
            while (array.Count <= index) array.Add(null);
            array[index] = SetIn(array[index], rest, value);
            return array;
        }

        var key = (string)head;
        var dictionary = node switch
        {
            IReadOnlyDictionary<string, object?> readOnly => new Dictionary<string, object?>(readOnly, StringComparer.Ordinal),
            IDictionary<string, object?> mutable => new Dictionary<string, object?>(mutable, StringComparer.Ordinal),
            _ => new Dictionary<string, object?>(StringComparer.Ordinal),
        };
        dictionary.TryGetValue(key, out var child);
        dictionary[key] = SetIn(child, rest, value);
        return dictionary;
    }

    private static bool ValueEquals(object? left, object? right) =>
        ReferenceEquals(left, right) || left is not null && left.Equals(right);

    internal static string PathKey(IEnumerable<object> path) => string.Join("\u001f", path.Select(value => value switch
    {
        int index => $"#{index}",
        long rowKey => $"@{rowKey.ToString(System.Globalization.CultureInfo.InvariantCulture)}",
        string text => $"${text.Replace("\u001f", "\u001f\u001f", StringComparison.Ordinal)}",
        _ => throw new InvalidOperationException("schema-form-invalid-value-path"),
    }));

    private sealed class Subscription(IReadOnlyList<object> path)
    {
        public IReadOnlyList<object> Path { get; } = path;
        public HashSet<Action> Listeners { get; } = [];
    }

    private sealed record RowEdit(IList Before, long[]? Keys = null, long[]? Owner = null);

    private sealed class CollectionRows(IReadOnlyList<object> path, IList rows, long[] keys)
    {
        public IReadOnlyList<object> Path { get; } = path;
        public IList Rows { get; set; } = rows;
        public long[] Keys { get; set; } = keys;
    }

    private sealed class CallbackDisposable(Action callback) : IDisposable
    {
        private Action? callback = callback;
        public void Dispose() => Interlocked.Exchange(ref callback, null)?.Invoke();
    }
}
