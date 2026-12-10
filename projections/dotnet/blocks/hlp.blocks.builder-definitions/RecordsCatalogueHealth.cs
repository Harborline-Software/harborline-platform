using System.Text;

namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>A catalogue health finding: a question about the model, reported rather than refused (ADR-0027).</summary>
/// <param name="Code">The stable finding code.</param>
/// <param name="DefinitionId">The definition the finding is about.</param>
/// <param name="Members">The published member Record Types it counted: none, or the one.</param>
public sealed record RecordsHealthFinding(string Code, string DefinitionId, IReadOnlyList<string> Members);

/// <summary>
/// The Records catalogue health report for one tenant, over published definitions only. It reports a Class with
/// fewer than two published member types as one defect (DES-0015 records-auth-40; ADR-0054): a reference to a
/// one-member Class is a reference to that type in disguise, and a zero-member Class is an edge that looks resolved
/// and resolves to nothing. A Class is reported, never refused, because its membership is derived and changes as
/// types are published. A published Trait that fewer than two published types join is reported the same way
/// (<see cref="DegenerateTrait"/>). Findings are ordered by definition id, then code.
/// </summary>
public sealed class RecordsCatalogueHealth
{
    /// <summary>A Class whose published membership is zero or one type.</summary>
    public const string DegenerateClass = "records.class.membership_degenerate";

    /// <summary>
    /// A published Trait that zero or one published Record Type joins (DES-0015 records-auth-43; ADR-0207 decision 10;
    /// L767, L1430). It is reported, never refused, as a degenerate Class is.
    /// </summary>
    public const string DegenerateTrait = "records.trait.membership_degenerate";

    private readonly IVersionedDefinitionStore _store;

    /// <summary>Creates a report over the host's shared store.</summary>
    public RecordsCatalogueHealth(IVersionedDefinitionStore store)
    {
        ArgumentNullException.ThrowIfNull(store);
        _store = store;
    }

    /// <summary>Returns every finding for <paramref name="tenant"/>, ordered by definition id, then code.</summary>
    public async ValueTask<IReadOnlyList<RecordsHealthFinding>> ReportAsync(string tenant, CancellationToken cancellationToken = default)
    {
        // Membership counts each type's published head: the home a type has now, not one it had at an older version.
        var members = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        var joins = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var key in await _store.ListKeysAsync(tenant, DefinitionKind.Records, cancellationToken).ConfigureAwait(false))
        {
            var head = await _store.GetPublishedHeadAsync(key, cancellationToken).ConfigureAwait(false);
            if (head is null) continue;
            var type = RecordTypeDefinitionJson.Deserialize(Encoding.UTF8.GetBytes(head.Document.BodyJson));
            // Publication requires a Class, so every published head names one.
            Add(members, type.ClassId!, key.DefinitionId);
            // A type joins a Trait by declaring it, at whichever revision its head pins.
            foreach (var traitId in (type.Traits ?? []).Select(trait => trait.TraitId).Distinct(StringComparer.Ordinal))
                Add(joins, traitId, key.DefinitionId);
        }

        var findings = new List<RecordsHealthFinding>();
        await Degenerate(DefinitionKind.Classes, DegenerateClass, members).ConfigureAwait(false);
        // records-auth-43 (ADR-0207 decision 10): only a declared Trait is reported; a concrete type is never reported so.
        await Degenerate(DefinitionKind.Traits, DegenerateTrait, joins).ConfigureAwait(false);
        return findings.OrderBy(finding => finding.DefinitionId, StringComparer.Ordinal)
            .ThenBy(finding => finding.Code, StringComparer.Ordinal).ToArray();

        async ValueTask Degenerate(DefinitionKind kind, string code, Dictionary<string, List<string>> counted)
        {
            IReadOnlyList<DefinitionKey> keys;
            try { keys = await _store.ListKeysAsync(tenant, kind, cancellationToken).ConfigureAwait(false); }
            // A store that registers no Trait kind holds no Traits to report.
            catch (DefinitionRefusalException refused) when (kind == DefinitionKind.Traits
                && refused.Refusals is [{ Code: "definition.registry_unknown" }])
            {
                return;
            }
            foreach (var key in keys)
            {
                if (await _store.GetPublishedHeadAsync(key, cancellationToken).ConfigureAwait(false) is null) continue;
                var list = counted.TryGetValue(key.DefinitionId, out var found) ? found : [];
                if (list.Count < 2)
                    findings.Add(new(code, key.DefinitionId, list.ToArray()));
            }
        }

        static void Add(Dictionary<string, List<string>> map, string id, string member)
        {
            if (!map.TryGetValue(id, out var list)) map[id] = list = [];
            list.Add(member);
        }
    }
}
