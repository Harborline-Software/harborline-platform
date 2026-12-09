using Harborline.Contracts.CatalogueSnapshot;
using Xunit;

namespace Harborline.Contracts.Tests;

public sealed class CatalogueSnapshotTests
{
    private static readonly HashSet<string> Kinds = new(StringComparer.Ordinal) { "ViewDefinition", "FormDefinition" };

    [Fact]
    public void T615_ADR0212_decision6_acceptance1_empty_closure_has_specified_bytes_and_digest()
    {
        Assert.Equal("[\"closure-v1\",[]]", CatalogueSnapshotEncoding.Encode([], Kinds));
        Assert.Equal("e494b8e396bf117609feb4f6f3046497e00c8c517adb1555653ec25756e7293c", CatalogueSnapshotEncoding.Digest([], Kinds));
    }

    [Fact]
    public void T615_ADR0212_decision6_acceptance1_sorts_all_tuple_fields()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "b", "1", "z"), new("FormDefinition", "a", "2", "x"), new("FormDefinition", "a", "1", "y")];
        Assert.Equal("[\"closure-v1\",[[\"FormDefinition\",\"a\",\"1\",\"y\"],[\"FormDefinition\",\"a\",\"2\",\"x\"],[\"ViewDefinition\",\"b\",\"1\",\"z\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_ADR0212_decision6_acceptance1_sorts_by_utf16_code_units()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "\uffff", "1", "x"), new("ViewDefinition", "😀", "1", "x")];
        Assert.Equal("[\"closure-v1\",[[\"ViewDefinition\",\"😀\",\"1\",\"x\"],[\"ViewDefinition\",\"\uffff\",\"1\",\"x\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_ADR0212_decision6_acceptance7_uses_rfc8785_string_escaping()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "é<>&+'\u0001\b\t\n\f\r\"\\\u2028", "1", "x")];
        Assert.Equal("[\"closure-v1\",[[\"ViewDefinition\",\"é<>&+'\\u0001\\b\\t\\n\\f\\r\\\"\\\\\u2028\",\"1\",\"x\"]]]", CatalogueSnapshotEncoding.Encode(tuples, Kinds));
    }

    [Fact]
    public void T615_ADR0212_decision6_acceptance8_refuses_duplicate_identity_before_digest()
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "a", "1", "x"), new("ViewDefinition", "a", "1", "y")];
        Assert.Equal("catalogue-snapshot-duplicate-definition", Assert.Throws<InvalidOperationException>(() => CatalogueSnapshotEncoding.Digest(tuples, Kinds)).Message);
    }
    [Theory]
    [InlineData("UnknownKind")]
    [InlineData("Records")]
    [InlineData("16")]
    public void T615_ADR0213_decision5_acceptance3_refuses_unknown_enum_and_ordinal(string kind)
    {
        CatalogueSnapshotTuple[] tuples = [new("ViewDefinition", "known", "1", "x"), new(kind, "unknown", "1", "y")];
        Assert.Equal("catalogue-snapshot-unknown-kind", Assert.Throws<InvalidOperationException>(() => CatalogueSnapshotEncoding.Digest(tuples, Kinds)).Message);
    }

    [Fact]
    public void T615_ADR0213_decision4_acceptance6_hashes_only_supplied_tuples_including_shared()
    {
        CatalogueSnapshotTuple[] closure = [new("ViewDefinition", "shared", "1", "x")];
        Assert.Equal("8e2caa871d7c286ed5d23224576eabbe4bc8d433963bee94d9f6a8b1ed91330c", CatalogueSnapshotEncoding.Digest(closure, Kinds));
        Assert.Equal(CatalogueSnapshotEncoding.Digest(closure, Kinds), CatalogueSnapshotEncoding.Digest(closure.ToArray(), Kinds));
        Assert.NotEqual(CatalogueSnapshotEncoding.Digest([], Kinds), CatalogueSnapshotEncoding.Digest(closure, Kinds));
    }
}
