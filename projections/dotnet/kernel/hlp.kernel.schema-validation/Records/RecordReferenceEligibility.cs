namespace Harborline.Kernel.SchemaValidation.Records;

/// <summary>The shared write/picker target predicate (DES-0015 records-eng-16, records-auth-34; ADR-0054).</summary>
public static class RecordReferenceEligibility
{
    /// <summary>
    /// Admits exactly the declared type, Class or Trait, and its required trait, using ordinal identities. A Trait target
    /// admits a type that declares that Trait (records-ck-46; ADR-0207 decision 7): the caller passes the target type's
    /// current published declarations. This interim id-only comparison is non-conforming with ADR-0212 decision 17,
    /// which requires exact revision and digest; the production fence records.reference.trait_target_unavailable keeps
    /// it unreachable until T-615/trait-target-resolution-and-history implements the exact match.
    /// </summary>
    public static bool Admits(RecordReferenceDefinition reference, string targetRecordTypeId,
        string? targetClassId, IReadOnlyList<TraitReference>? targetTraits)
    {
        ArgumentNullException.ThrowIfNull(reference);
        if (TargetKinds(reference) != 1 || string.IsNullOrWhiteSpace(targetRecordTypeId)) return false;
        if (!string.IsNullOrWhiteSpace(reference.TargetTypeId) ? !StringComparer.Ordinal.Equals(reference.TargetTypeId, targetRecordTypeId)
            : !string.IsNullOrWhiteSpace(reference.TargetClassId) ? !StringComparer.Ordinal.Equals(reference.TargetClassId, targetClassId)
            : !Declares(targetTraits, reference.TargetTraitId!)) return false;
        return reference.RequiredTraitId is null || Declares(targetTraits, reference.RequiredTraitId);
    }

    /// <summary>Checks a membership against an exact published Trait identity and digest supplied by the caller's closure.</summary>
    public static bool DeclaresExact(IReadOnlyList<TraitReference>? traits, string traitId, string version, string digest,
        Func<string, string, string?> publishedDigest)
    {
        ArgumentNullException.ThrowIfNull(publishedDigest);
        if (string.IsNullOrWhiteSpace(traitId) || string.IsNullOrWhiteSpace(version) || string.IsNullOrWhiteSpace(digest)) return false;
        return traits?.Any(trait => StringComparer.Ordinal.Equals(trait.TraitId, traitId)
            && StringComparer.Ordinal.Equals(trait.Version, version)
            && StringComparer.Ordinal.Equals(publishedDigest(traitId, version), digest)
            && (trait.Pin is null || (StringComparer.Ordinal.Equals(trait.Pin.DefinitionId, traitId)
                && StringComparer.Ordinal.Equals(trait.Pin.Version, version) && StringComparer.Ordinal.Equals(trait.Pin.Digest, digest)))) == true;
    }

    /// <summary>How many of the type, Class and Trait targets a reference names; exactly one is admitted (records-ck-46).</summary>
    public static int TargetKinds(RecordReferenceDefinition reference)
    {
        ArgumentNullException.ThrowIfNull(reference);
        return (string.IsNullOrWhiteSpace(reference.TargetTypeId) ? 0 : 1) + (string.IsNullOrWhiteSpace(reference.TargetClassId) ? 0 : 1)
            + (string.IsNullOrWhiteSpace(reference.TargetTraitId) ? 0 : 1);
    }

    private static bool Declares(IReadOnlyList<TraitReference>? traits, string traitId)
        => traits?.Any(trait => StringComparer.Ordinal.Equals(trait.TraitId, traitId)) == true;
}
