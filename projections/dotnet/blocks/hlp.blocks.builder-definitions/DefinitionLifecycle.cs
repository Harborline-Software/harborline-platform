namespace Harborline.Blocks.BuilderDefinitions;

/// <summary>The definition families whose archive namespaces are isolated from each other, as pinned.</summary>
public enum DefinitionKind
{
    /// <summary>Form definitions.</summary>
    Forms = 0,
    /// <summary>Workflow definitions.</summary>
    Workflows = 1,
    /// <summary>View definitions.</summary>
    Views = 2,
    /// <summary>Layout surface definitions.</summary>
    Layout = 3,
    /// <summary>Data-exchange definitions.</summary>
    DataExchange = 4,
    /// <summary>Report definitions.</summary>
    Reports = 5,
    /// <summary>Schedule definitions.</summary>
    Schedules = 6,
    /// <summary>Rule definitions.</summary>
    Rules = 7,
    /// <summary>Record-type definitions.</summary>
    Records = 8,
    /// <summary>Pilot definitions.</summary>
    Pilot = 9,
    /// <summary>Booking Resource definitions (DES-0025 booking-ck-2).</summary>
    Resources = 10,
    /// <summary>Booking Bookable definitions (DES-0025 booking-ck-9).</summary>
    Bookables = 11,
    /// <summary>Documents template definitions (DES-0021 documents-ck-16).</summary>
    Templates = 12,
    /// <summary>Released navigation definitions (DES-0052 layout-eng-24).</summary>
    Navigation = 13,
    /// <summary>Taxonomy concept-scheme definitions (DES-0024, T-493 S7).</summary>
    Taxonomy = 14,
    /// <summary>Record Type Class definitions, each type's one catalogue home (DES-0015 records-ck-18, records-auth-2; T-615).</summary>
    Classes = 15,
    /// <summary>Trait definitions, the stored shapes Record Types join (DES-0015 records-ck-43; ADR-0207 decision 1; T-615).</summary>
    Traits = 16,
    /// <summary>Named record set definitions (ADR-0210 decision 1).</summary>
    RecordSets = 17,
}

/// <summary>Identifies one definition inside a tenant- and kind-scoped archive namespace.</summary>
/// <param name="Tenant">The owning tenant.</param>
/// <param name="Kind">The definition kind namespace.</param>
/// <param name="DefinitionKey">The definition's key inside that namespace.</param>
public sealed record DefinitionLifecycleKey(string Tenant, DefinitionKind Kind, string DefinitionKey);

/// <summary>
/// The durable server-side archive lifecycle (migration ticket 090 ruling, 2026-08-17,
/// superseding the pinned device-local localStorage store). Archive changes visibility
/// only; it never deletes an authored definition.
/// </summary>
public interface IDefinitionLifecycleStore
{
    /// <summary>Marks the definition archived. Idempotent, as pinned.</summary>
    /// <param name="key">The definition to archive.</param>
    /// <param name="cancellationToken">Cancels the operation.</param>
    ValueTask ArchiveAsync(DefinitionLifecycleKey key, CancellationToken cancellationToken = default);

    /// <summary>Removes the archived mark. Idempotent, as pinned.</summary>
    /// <param name="key">The definition to unarchive.</param>
    /// <param name="cancellationToken">Cancels the operation.</param>
    ValueTask UnarchiveAsync(DefinitionLifecycleKey key, CancellationToken cancellationToken = default);

    /// <summary>Reports whether the definition is currently archived.</summary>
    /// <param name="key">The definition to inspect.</param>
    /// <param name="cancellationToken">Cancels the operation.</param>
    ValueTask<bool> IsArchivedAsync(DefinitionLifecycleKey key, CancellationToken cancellationToken = default);

    /// <summary>Streams the archived definition keys inside one tenant- and kind-scoped namespace.</summary>
    /// <param name="tenant">The owning tenant.</param>
    /// <param name="kind">The definition kind namespace.</param>
    /// <param name="cancellationToken">Cancels the enumeration.</param>
    IAsyncEnumerable<string> ListArchivedAsync(string tenant, DefinitionKind kind, CancellationToken cancellationToken = default);
}
