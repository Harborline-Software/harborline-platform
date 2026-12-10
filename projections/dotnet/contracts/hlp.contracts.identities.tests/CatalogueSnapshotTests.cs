using System.Text.Json;
using Harborline.Contracts.CatalogueSnapshot;
using Xunit;

namespace Harborline.Contracts.Tests;

public sealed class CatalogueSnapshotTests
{
    private static readonly HashSet<string> Kinds = new(StringComparer.Ordinal) { "ViewDefinition", "FormDefinition" };

    [Fact]
    public void T615_views_eng_18_ADR0214_Q66_Q67_acceptance5_shared_repackaging_and_definition_change_fixtures()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        string? path = null;
        while (directory is not null && path is null)
        {
            var candidate = Path.Combine(directory.FullName, "conformance", "hlp.contracts.catalogue-snapshot", "seed-closure-cases.json");
            if (File.Exists(candidate)) path = candidate;
            directory = directory.Parent;
        }
        Assert.NotNull(path);
        using var fixtures = JsonDocument.Parse(File.ReadAllText(path));
        var kinds = new HashSet<string>(StringComparer.Ordinal) { "NavWorkspaceConfig" };
        var actual = new List<string>();
        foreach (var fixture in fixtures.RootElement.EnumerateArray())
        {
            var tuple = CatalogueSnapshotEncoding.Definition("NavWorkspaceConfig", "platform.workshop", fixture.GetProperty("body"));
            Assert.Equal(fixture.GetProperty("version").GetString(), tuple.Version);
            Assert.Equal(fixture.GetProperty("digest").GetString(), tuple.Digest);
            var closure = CatalogueSnapshotEncoding.Digest([tuple], kinds);
            Assert.Equal(fixture.GetProperty("closure").GetString(), closure);
            actual.Add(closure);
        }
        Assert.Equal(actual[0], actual[1]);
        Assert.NotEqual(actual[0], actual[2]);
    }

    [Fact]
    public void T615_views_eng_18_ADR0214_Q66_Q67_acceptance1_seed_body_shared_rfc8785_vectors_and_published_version()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        string? path = null;
        while (directory is not null && path is null)
        {
            var candidate = Path.Combine(directory.FullName, "conformance", "hlp.contracts.catalogue-snapshot", "seed-body-digests.json");
            if (File.Exists(candidate)) path = candidate;
            directory = directory.Parent;
        }
        Assert.NotNull(path);
        using var fixtures = JsonDocument.Parse(File.ReadAllText(path));
        Assert.Equal(1996, fixtures.RootElement.GetArrayLength());
        foreach (var fixture in fixtures.RootElement.EnumerateArray())
        {
            using var numericBody = fixture.TryGetProperty("rawJson", out var rawJson)
                ? JsonDocument.Parse(rawJson.GetString()!)
                : fixture.TryGetProperty("bits", out var bits)
                ? JsonDocument.Parse(JsonSerializer.Serialize(new { n = BitConverter.Int64BitsToDouble(unchecked((long)Convert.ToUInt64(bits.GetString(), 16))) }))
                : fixture.TryGetProperty("arrayDepth", out var depth)
                    ? JsonDocument.Parse(new string('[', depth.GetInt32()) + "0" + new string(']', depth.GetInt32()), new JsonDocumentOptions { MaxDepth = 100 })
                    : null;
            var body = numericBody?.RootElement ?? fixture.GetProperty("body");
            var publishedVersion = fixture.TryGetProperty("publishedVersion", out var version) ? version.GetString() : null;
            if (fixture.TryGetProperty("refusal", out var refusal))
            {
                var error = Record.Exception(() => CatalogueSnapshotEncoding.Definition("FormDefinition", "seed", body, publishedVersion));
                Assert.NotNull(error);
                Assert.StartsWith(refusal.GetString()!, error.Message, StringComparison.Ordinal);
                continue;
            }
            var expected = fixture.GetProperty("digest").GetString();
            var seed = CatalogueSnapshotEncoding.Definition("FormDefinition", "seed", body, publishedVersion);
            Assert.Equal(expected, seed.Digest);
            Assert.Equal("seed-sha256:" + expected, seed.Version);
            Assert.Equal("publication-id", CatalogueSnapshotEncoding.Definition("FormDefinition", "seed", body, "publication-id").Version);
        }

    }

    [Fact]
    public void T615_views_eng_18_disposed_json_body_is_refused_as_invalid_body()
    {
        var document = JsonDocument.Parse("{}");
        var body = document.RootElement;
        document.Dispose();
        Assert.StartsWith("catalogue-snapshot-invalid-body", Assert.Throws<JsonException>(() => CatalogueSnapshotEncoding.Definition("FormDefinition", "seed", body)).Message);
    }

    [Theory]
    [InlineData("{\"a\":1,\"a\":2}")]
    [InlineData("{\"a\":1,\"\\u0061\":2}")]
    [InlineData("{\"nested\":{\"a\":1,\"a\":2}}")]
    public void T615_views_eng_18_duplicate_json_members_are_refused(string bodyJson)
    {
        using var body = JsonDocument.Parse(bodyJson);
        Assert.StartsWith("catalogue-snapshot-duplicate-member", Assert.Throws<JsonException>(() => CatalogueSnapshotEncoding.Definition("FormDefinition", "seed", body.RootElement)).Message);
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance1_empty_closure_has_specified_bytes_and_digest()
    {
        Assert.Equal("[\"closure-v1\",[]]", CatalogueSnapshotEncoding.Encode([], Kinds));
        Assert.Equal("e494b8e396bf117609feb4f6f3046497e00c8c517adb1555653ec25756e7293c", CatalogueSnapshotEncoding.Digest([], Kinds));
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance1_sorts_all_tuple_fields()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "b", "1", "z"), new("FormDefinition", "a", "2", "x"), new("FormDefinition", "a", "1", "y")];
        Assert.Equal("[\"closure-v1\",[[\"FormDefinition\",\"a\",\"1\",\"y\"],[\"FormDefinition\",\"a\",\"2\",\"x\"],[\"ViewDefinition\",\"b\",\"1\",\"z\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance1_sorts_by_utf16_code_units()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "\uffff", "1", "x"), new("ViewDefinition", "😀", "1", "x")];
        Assert.Equal("[\"closure-v1\",[[\"ViewDefinition\",\"😀\",\"1\",\"x\"],[\"ViewDefinition\",\"\uffff\",\"1\",\"x\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance7_uses_rfc8785_string_escaping()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "é<>&+'\u0001\b\t\n\f\r\"\\\u2028", "1", "x")];
        Assert.Equal("[\"closure-v1\",[[\"ViewDefinition\",\"é<>&+'\\u0001\\b\\t\\n\\f\\r\\\"\\\\\u2028\",\"1\",\"x\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance8_refuses_duplicate_identity_before_digest()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "a", "1", "x"), new("ViewDefinition", "a", "1", "y")];
        Assert.Equal("catalogue-snapshot-duplicate-definition", Assert.Throws<InvalidOperationException>(() => CatalogueSnapshotEncoding.Digest(tuples, Kinds)).Message);
    }
    [Theory]
    [InlineData("UnknownKind")]
    [InlineData("Records")]
    [InlineData("16")]
    public void T615_views_eng_18_ADR0213_decision5_acceptance3_refuses_unknown_enum_and_ordinal(string kind)
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "known", "1", "x"), new(kind, "unknown", "1", "y")];
        Assert.Equal("catalogue-snapshot-unknown-kind", Assert.Throws<InvalidOperationException>(() => CatalogueSnapshotEncoding.Digest(tuples, Kinds)).Message);
    }

    [Fact]
    public void T615_views_eng_18_ADR0213_decision4_acceptance6_hashes_only_supplied_tuples_including_shared()
    {
        CatalogueSnapshotTuple[] closure = [new("ViewDefinition", "shared", "1", "x")];
        Assert.Equal("8e2caa871d7c286ed5d23224576eabbe4bc8d433963bee94d9f6a8b1ed91330c", CatalogueSnapshotEncoding.Digest(closure, Kinds));
        Assert.Equal(CatalogueSnapshotEncoding.Digest(closure, Kinds), CatalogueSnapshotEncoding.Digest(closure.ToArray(), Kinds));
        Assert.NotEqual(CatalogueSnapshotEncoding.Digest([], Kinds), CatalogueSnapshotEncoding.Digest(closure, Kinds));
    }
    [Fact]
    public void T615_views_eng_18_ADR0212_ADR0213_acceptance9_shared_cross_runtime_vectors()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        string? path = null;
        while (directory is not null && path is null)
        {
            var candidate = Path.Combine(directory.FullName, "conformance", "hlp.contracts.catalogue-snapshot", "closure-v1-digests.json");
            if (File.Exists(candidate)) path = candidate;
            directory = directory.Parent;
        }
        Assert.NotNull(path);
        using var json = JsonDocument.Parse(File.ReadAllText(path));
        Assert.Equal(16, json.RootElement.GetArrayLength());
        foreach (var fixture in json.RootElement.EnumerateArray())
        {
            var kinds = fixture.GetProperty("kinds").EnumerateArray().Select(x => x.GetString()!).ToHashSet(StringComparer.Ordinal);
            var tuples = fixture.GetProperty("tuples").EnumerateArray().Select(row => new CatalogueSnapshotTuple(row[0].ValueKind == JsonValueKind.String ? row[0].GetString()! : null!, row[1].ValueKind == JsonValueKind.String ? row[1].GetString()! : null!, row[2].ValueKind == JsonValueKind.String ? row[2].GetString()! : null!, row[3].ValueKind == JsonValueKind.String ? row[3].GetString()! : null!)).ToArray();
            if (fixture.TryGetProperty("refusal", out var refusal))
                Assert.Equal(refusal.GetString(), Assert.Throws<InvalidOperationException>(() => CatalogueSnapshotEncoding.Digest(tuples, kinds)).Message);
            else
            {
                Assert.Equal(fixture.GetProperty("canonical").GetString(), CatalogueSnapshotEncoding.Encode(tuples, kinds));
                Assert.Equal(fixture.GetProperty("digest").GetString(), CatalogueSnapshotEncoding.Digest(tuples, kinds));
            }
        }
    }
    [Fact]
    public void T615_views_eng_18_receipt_digest_is_pinned_to_independent_unsigned_bytes()
    {
        var document = ActivationReceiptDocument.Export(new ActivationReceipt("install", "tenant-a", "operation-1", new string('a', 64)));
        using var json = JsonDocument.Parse(document);
        Assert.Equal("4ce37e08d15436ab5d57ec609c45fc8a6adee835f0250337eb8cf5846144987e", json.RootElement.GetProperty("digest").GetProperty("value").GetString());
    }

    [Theory]
    [InlineData(0xd800)]
    [InlineData(0xdc00)]
    public void T615_views_eng_18_receipt_refuses_unpaired_identity_surrogates(int codeUnit)
    {
        var invalid = new string((char)codeUnit, 1);
        Assert.Throws<ArgumentException>(() => ActivationReceiptDocument.Export(new ActivationReceipt("install", invalid, "ok", new string('a', 64))));
        Assert.Throws<ArgumentException>(() => ActivationReceiptDocument.Export(new ActivationReceipt("install", "ok", invalid, new string('a', 64))));
    }

    [Theory]
    [InlineData("install")]
    [InlineData("upgrade")]
    [InlineData("removal")]
    [InlineData("local-publication")]
    public void T615_views_eng_18_ADR0212_decision6_acceptance10_receipt_carries_operation_tenant_identity_and_digest_and_refuses_edits(string operation)
    {
        var receipt = new ActivationReceipt(operation, "tenant-a", "operation-1", new string('a', 64));
        var document = ActivationReceiptDocument.Export(receipt);
        using var json = JsonDocument.Parse(document);
        Assert.Equal(operation, json.RootElement.GetProperty("operation").GetString());
        Assert.Equal("tenant-a", json.RootElement.GetProperty("tenant").GetString());
        Assert.Equal("operation-1", json.RootElement.GetProperty("operationId").GetString());
        Assert.Equal(new string('a', 64), json.RootElement.GetProperty("closureDigest").GetString());
        Assert.Equal(receipt, ActivationReceiptDocument.Parse(document).Receipt);
        var tampered = System.Text.Encoding.UTF8.GetString(document).Replace("tenant-a", "tenant-b", StringComparison.Ordinal);
        Assert.Equal("activation-receipt-digest-mismatch", ActivationReceiptDocument.Parse(System.Text.Encoding.UTF8.GetBytes(tampered)).RefusalCode);
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_decision6_acceptance13_operations_with_same_closure_have_distinct_receipts()
    {
        var first = new ActivationReceipt("install", "tenant-a", "operation-1", new string('a', 64));
        var second = first with { OperationId = "operation-2" };
        Assert.Equal(first.ClosureDigest, second.ClosureDigest);
        Assert.NotEqual(ActivationReceiptDocument.Export(first), ActivationReceiptDocument.Export(second));
    }
    [Fact]
    public void T615_views_eng_18_ADR0211_decision9_acceptance14_module_spec_declares_reader_confidentiality()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        string? path = null;
        while (directory is not null && path is null)
        {
            var candidate = Path.Combine(directory.FullName, "specs", "modules", "contracts", "hlp.contracts.catalogue-snapshot", "interface.yaml");
            if (File.Exists(candidate)) path = candidate;
            directory = directory.Parent;
        }
        Assert.NotNull(path);
        using var spec = JsonDocument.Parse(File.ReadAllText(path));
        Assert.Contains(spec.RootElement.GetProperty("invariants").EnumerateArray(), entry => entry.GetString() == "The closure digest and activation receipts are confidential to readers unless separately authorized (ADR-0211 decision 9; ADR-0212 decisions 5 and 6).");
    }

    [Fact]
    public void T615_views_eng_18_ADR0212_views_eng_18_catalogue_snapshot_types_are_not_reader_responses()
    {
        var exported = typeof(ActivationReceipt).Assembly.GetExportedTypes()
            .Where(type => type.Namespace == "Harborline.Contracts.CatalogueSnapshot")
            .Select(type => type.Name).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(new[] { "ActivationReceipt", "ActivationReceiptDocument", "CatalogueSnapshotEncoding", "CatalogueSnapshotTuple" }, exported);
        Assert.DoesNotContain(exported, name => name.EndsWith("Response", StringComparison.Ordinal));
    }

    [Fact]
    public void T615_views_eng_18_ADR0211_views_eng_18_catalogue_snapshot_surface_has_no_delete_or_expiry()
    {
        var operations = new[] { typeof(ActivationReceiptDocument), typeof(CatalogueSnapshotEncoding) }
            .SelectMany(type => type.GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.DeclaredOnly)
                .Select(method => $"{type.Name}.{method.Name}"))
            .Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(new[] { "ActivationReceiptDocument.Export", "ActivationReceiptDocument.Parse", "CatalogueSnapshotEncoding.Definition", "CatalogueSnapshotEncoding.Digest", "CatalogueSnapshotEncoding.Encode" }, operations);
    }

    [Fact]
    public void T615_views_eng_18_ADR0211_decision10_acceptance15_receipt_codec_exposes_no_deletion_or_expiry_operation()
    {
        var operations = typeof(ActivationReceiptDocument).GetMethods(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static).Select(method => method.Name).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(new[] { "Export", "Parse" }, operations);
    }
}
