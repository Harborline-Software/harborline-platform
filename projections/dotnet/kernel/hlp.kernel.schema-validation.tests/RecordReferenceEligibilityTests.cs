using Harborline.Kernel.SchemaValidation.Records;
using Xunit;

namespace Harborline.Kernel.SchemaValidation.Tests;

public sealed class RecordReferenceEligibilityTests
{
    // ADR-0054 and DES-0015 records-ck-10/11; identity comparisons are exact, no trait version is implied.
    [Theory]
    [InlineData("type", "pump", "equipment", "locatable", true)]
    [InlineData("type", "Pump", "equipment", "locatable", false)]
    [InlineData("class", "valve", "equipment", "locatable", true)]
    [InlineData("class", "valve", "people", "locatable", false)]
    [InlineData("class", "valve", null, "locatable", false)]
    [InlineData("class", "valve", "equipment", "Locatable", false)]
    [InlineData("class", "valve", "equipment", null, false)]
    public void records_eng_16_records_auth_34_records_ck_11_target_eligibility(
        string target, string type, string? home, string? trait, bool expected)
    {
        var reference = new RecordReferenceDefinition(target == "type" ? "pump" : null,
            target == "class" ? "equipment" : null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, "locatable");
        TraitReference[]? traits = trait is null ? null : [new(trait, "1.0.0", [])];
        Assert.Equal(expected, RecordReferenceEligibility.Admits(reference, type, home, traits));
    }

    [Fact]
    public void records_ck_10_no_required_trait_admits_null_traits_but_never_an_ambiguous_target()
    {
        var reference = new RecordReferenceDefinition("pump", null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block);
        Assert.True(RecordReferenceEligibility.Admits(reference, "pump", null, null));
        Assert.False(RecordReferenceEligibility.Admits(reference with { TargetClassId = "equipment" }, "pump", "equipment", null));
        Assert.False(RecordReferenceEligibility.Admits(reference with { TargetTypeId = null }, "pump", null, null));
    }

    // DES-0015 records-ck-46, records-eng-16; ADR-0207 decisions 2 and 7: a Trait target admits a type that declares the
    // Trait, by exact id and no implied version; a concrete type stays itself and joins nothing.
    [Theory]
    [InlineData("locatable", null, true)]
    [InlineData("Locatable", null, false)]
    [InlineData(null, null, false)]
    [InlineData("locatable", "inspectable", false)]
    [InlineData("locatable,inspectable", "inspectable", true)]
    public void records_ck_46_records_eng_16_a_trait_target_admits_only_a_declaring_type(string? declared, string? required, bool expected)
    {
        var reference = new RecordReferenceDefinition(null, null, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, required,
            TargetTraitId: "locatable");
        TraitReference[]? traits = declared?.Split(',').Select(id => new TraitReference(id, "9.9.9", [])).ToArray();
        Assert.Equal(expected, RecordReferenceEligibility.Admits(reference, "pump", "equipment", traits));
    }

    [Theory]
    [InlineData("pump", null, "locatable", 2)]
    [InlineData(null, "equipment", "locatable", 2)]
    [InlineData("pump", "equipment", "locatable", 3)]
    [InlineData(null, null, " ", 0)]
    [InlineData(null, null, "locatable", 1)]
    public void records_ck_46_a_reference_names_exactly_one_target_kind(string? type, string? @class, string trait, int kinds)
    {
        var reference = new RecordReferenceDefinition(type, @class, ReferenceCardinality.One, ReferenceDeleteBehavior.Block, TargetTraitId: trait);
        Assert.Equal(kinds, RecordReferenceEligibility.TargetKinds(reference));
        TraitReference[] traits = [new("locatable", "1.0.0", [])];
        Assert.Equal(kinds == 1, RecordReferenceEligibility.Admits(reference, "pump", "equipment", traits));
    }
}
