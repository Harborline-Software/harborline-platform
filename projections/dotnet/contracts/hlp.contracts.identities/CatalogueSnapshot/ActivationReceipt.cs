using System.Security.Cryptography;
using System.Text.Json;

namespace Harborline.Contracts.CatalogueSnapshot;

/// <summary>A confidential record of one committed operation and its tenant's resulting closure.</summary>
public sealed record ActivationReceipt(string Operation, string Tenant, string OperationId, string ClosureDigest);

/// <summary>Writes and verifies a self-digesting activation receipt document.</summary>
public static class ActivationReceiptDocument
{
    /// <summary>Returns a canonical, self-digesting UTF-8 document.</summary>
    public static byte[] Export(ActivationReceipt receipt)
    {
        ArgumentNullException.ThrowIfNull(receipt);
        if (receipt.Operation is not ("install" or "upgrade" or "removal" or "local-publication") ||
            string.IsNullOrWhiteSpace(receipt.Tenant) || string.IsNullOrWhiteSpace(receipt.OperationId) ||
            !WellFormed(receipt.Tenant) || !WellFormed(receipt.OperationId) ||
            receipt.ClosureDigest is null || receipt.ClosureDigest.Length != 64 ||
            receipt.ClosureDigest.Any(c => c is not (>= '0' and <= '9') and not (>= 'a' and <= 'f')))
            throw new ArgumentException("activation-receipt-invalid", nameof(receipt));
        var unsigned = Write(receipt, null);
        return Write(receipt, Convert.ToHexStringLower(SHA256.HashData(unsigned)));
    }

    /// <summary>Parses and verifies the whole document, refusing malformed or edited bytes.</summary>
    public static (ActivationReceipt? Receipt, string? RefusalCode) Parse(ReadOnlySpan<byte> document)
    {
        try
        {
            using var json = JsonDocument.Parse(document.ToArray());
            var root = json.RootElement;
            var receipt = new ActivationReceipt(root.GetProperty("operation").GetString()!, root.GetProperty("tenant").GetString()!,
                root.GetProperty("operationId").GetString()!, root.GetProperty("closureDigest").GetString()!);
            return document.SequenceEqual(Export(receipt)) ? (receipt, null) : (null, "activation-receipt-digest-mismatch");
        }
        catch (Exception exception) when (exception is JsonException or KeyNotFoundException or InvalidOperationException or ArgumentException)
        {
            return (null, "activation-receipt-malformed");
        }
    }

    private static bool WellFormed(string value)
    {
        for (var i = 0; i < value.Length; i++)
        {
            if (char.IsHighSurrogate(value[i]))
            {
                if (++i >= value.Length || !char.IsLowSurrogate(value[i])) return false;
            }
            else if (char.IsLowSurrogate(value[i])) return false;
        }
        return true;
    }

    private static byte[] Write(ActivationReceipt receipt, string? digest)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteNumber("schemaVersion", 1);
            writer.WriteString("operation", receipt.Operation);
            writer.WriteString("tenant", receipt.Tenant);
            writer.WriteString("operationId", receipt.OperationId);
            writer.WriteString("closureDigest", receipt.ClosureDigest);
            if (digest is not null)
            {
                writer.WriteStartObject("digest");
                writer.WriteString("algorithm", "sha256");
                writer.WriteString("value", digest);
                writer.WriteEndObject();
            }
            writer.WriteEndObject();
        }
        stream.WriteByte((byte)'\n');
        return stream.ToArray();
    }
}
