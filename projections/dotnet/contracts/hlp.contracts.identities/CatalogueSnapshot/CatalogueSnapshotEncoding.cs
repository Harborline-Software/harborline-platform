using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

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
        var supplied = tuples.ToArray();
        foreach (var item in supplied)
        {
            if (item is null || !validKinds.Contains(item.Kind)) throw new InvalidOperationException("catalogue-snapshot-unknown-kind");
            if (string.IsNullOrWhiteSpace(item.Kind) || string.IsNullOrWhiteSpace(item.Id) || string.IsNullOrWhiteSpace(item.Version) || string.IsNullOrWhiteSpace(item.Digest))
                throw new InvalidOperationException("catalogue-snapshot-invalid-tuple");
        }
        var sorted = supplied.OrderBy(t => t.Kind, StringComparer.Ordinal)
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

    /// <summary>Builds a tuple from a definition body and its optional published identity.</summary>
    public static CatalogueSnapshotTuple Definition(string kind, string id, JsonElement body, string? publishedVersion = null)
    {
        string canonical;
        try { canonical = CanonicalBody(body); }
        catch (ObjectDisposedException error) { throw new JsonException("catalogue-snapshot-invalid-body", error); }
        catch (InvalidOperationException error) { throw new JsonException("catalogue-snapshot-invalid-string", error); }
        var digest = Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(canonical)));
        if (publishedVersion is not null && string.IsNullOrWhiteSpace(publishedVersion))
            throw new ArgumentException("catalogue-snapshot-invalid-version", nameof(publishedVersion));
        if (publishedVersion is not null && publishedVersion.StartsWith("seed-sha256:", StringComparison.Ordinal) && publishedVersion != "seed-sha256:" + digest)
            throw new InvalidOperationException("catalogue-snapshot-invalid-version");
        return new(kind, id, publishedVersion ?? "seed-sha256:" + digest, digest);
    }

    private static string CanonicalBody(JsonElement value, int depth = 0)
    {
        if (value.ValueKind is JsonValueKind.Object or JsonValueKind.Array && depth >= 64)
            throw new JsonException("catalogue-snapshot-body-too-deep");
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                var properties = value.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal).ToArray();
                if (properties.Select(p => p.Name).Distinct(StringComparer.Ordinal).Count() != properties.Length)
                    throw new JsonException("catalogue-snapshot-duplicate-member");
                return "{" + string.Join(",", properties.Select(p => Quote(p.Name) + ":" + CanonicalBody(p.Value, depth + 1))) + "}";
            case JsonValueKind.Array: return "[" + string.Join(",", value.EnumerateArray().Select(item => CanonicalBody(item, depth + 1))) + "]";
            case JsonValueKind.String: return Quote(value.GetString()!);
            case JsonValueKind.True: return "true";
            case JsonValueKind.False: return "false";
            case JsonValueKind.Null: return "null";
            case JsonValueKind.Number:
                if (!value.TryGetDouble(out var number) || !double.IsFinite(number))
                    throw new JsonException("catalogue-snapshot-unsupported-number");
                return FormatNumber(number);
            default: throw new JsonException("catalogue-snapshot-invalid-body");
        }
    }

    private static string FormatNumber(double number)
    {
        if (number == 0) return "0";
        var negative = number < 0;
        var text = Math.Abs(number).ToString("R", CultureInfo.InvariantCulture);
        var parts = text.Split('E', 'e');
        var mantissa = parts[0];
        var point = mantissa.IndexOf('.');
        var position = (point < 0 ? mantissa.Length : point) + (parts.Length == 2 ? int.Parse(parts[1], CultureInfo.InvariantCulture) : 0);
        var digits = mantissa.Replace(".", "", StringComparison.Ordinal).TrimStart('0');
        if (point >= 0 && mantissa[0] == '0')
        {
            var zeros = 0;
            for (var i = 2; i < mantissa.Length && mantissa[i] == '0'; i++) zeros++;
            position = -zeros + (parts.Length == 2 ? int.Parse(parts[1], CultureInfo.InvariantCulture) : 0);
        }
        digits = digits.TrimEnd('0');
        var exponent = position - 1;
        string result;
        if (exponent >= -6 && exponent < 21)
        {
            if (position <= 0) result = "0." + new string('0', -position) + digits;
            else if (position >= digits.Length) result = digits + new string('0', position - digits.Length);
            else result = digits.Insert(position, ".");
        }
        else
        {
            result = digits.Length == 1 ? digits : digits.Insert(1, ".");
            result += "e" + (exponent >= 0 ? "+" : "") + exponent.ToString(CultureInfo.InvariantCulture);
        }
        return negative ? "-" + result : result;
    }

    private static string Quote(string value)
    {
        var builder = new StringBuilder();
        AppendString(builder, value);
        return builder.ToString();
    }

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
