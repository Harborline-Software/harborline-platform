using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace Harborline.Contracts.CatalogueSnapshot;

/// <summary>One activated definition, identified by its registry kind and published identity.</summary>
public sealed record CatalogueSnapshotTuple(string Kind, string Id, string Version, string Digest);

/// <summary>Encodes the resolved closure as closure-v1 and hashes its UTF-8 bytes.</summary>
public static class CatalogueSnapshotEncoding
{
    /// <summary>Returns the canonical JSON encoding of the closure.</summary>
    public static string Encode(IEnumerable<CatalogueSnapshotTuple> tuples, IReadOnlySet<string> validKinds)
    {
        ArgumentNullException.ThrowIfNull(tuples);
        ArgumentNullException.ThrowIfNull(validKinds);
        var sorted = tuples.OrderBy(t => t.Kind, StringComparer.Ordinal)
            .ThenBy(t => t.Id, StringComparer.Ordinal)
            .ThenBy(t => t.Version, StringComparer.Ordinal)
            .ThenBy(t => t.Digest, StringComparer.Ordinal).ToArray();
        var output = new StringBuilder("[\"closure-v1\",[");
        for (var i = 0; i < sorted.Length; i++)
        {
            var item = sorted[i];
            if (!validKinds.Contains(item.Kind)) throw new InvalidOperationException("catalogue-snapshot-unknown-kind");
            if (i > 0)
            {
                var previous = sorted[i - 1];
                if (item.Kind == previous.Kind && item.Id == previous.Id && item.Version == previous.Version)
                    throw new InvalidOperationException("catalogue-snapshot-duplicate-definition");
                output.Append(',');
            }
            output.Append('[');
            AppendString(output, item.Kind); output.Append(',');
            AppendString(output, item.Id); output.Append(',');
            AppendString(output, item.Version); output.Append(',');
            AppendString(output, item.Digest); output.Append(']');
        }
        return output.Append("]]").ToString();
    }

    /// <summary>Returns the lowercase hexadecimal SHA-256 digest of the encoded closure.</summary>
    public static string Digest(IEnumerable<CatalogueSnapshotTuple> tuples, IReadOnlySet<string> validKinds) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(Encode(tuples, validKinds))));

    private static void AppendString(StringBuilder output, string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        output.Append('"');
        for (var i = 0; i < value.Length; i++)
        {
            var c = value[i];
            if (char.IsSurrogate(c))
            {
                if (!char.IsHighSurrogate(c) || i + 1 == value.Length || !char.IsLowSurrogate(value[i + 1]))
                    throw new ArgumentException("catalogue-snapshot-invalid-string", nameof(value));
                output.Append(c).Append(value[++i]);
                continue;
            }
            switch (c)
            {
                case '"': output.Append("\\\""); break;
                case '\\': output.Append("\\\\"); break;
                case '\b': output.Append("\\b"); break;
                case '\t': output.Append("\\t"); break;
                case '\n': output.Append("\\n"); break;
                case '\f': output.Append("\\f"); break;
                case '\r': output.Append("\\r"); break;
                case < ' ': output.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture)); break;
                default: output.Append(c); break;
            }
        }
        output.Append('"');
    }
}
