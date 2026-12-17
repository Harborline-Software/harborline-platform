# Harborline Blocks Builder Definitions

Local-shadow .NET package for the shared definition catalogue substrate. It provides advisory key suggestion, tenant-scoped durable archive lifecycle, and a projection-neutral platform package manifest with deterministic JSON export and validated replay into an empty catalogue.

`PlatformPackageContent.Unresolved(reference)` keeps DES-0007 policy gaps explicit. Validation refuses unresolved content rather than choosing a default. `PlatformPackageReplayer` validates the complete manifest before one atomic apply-to-empty call, and preserves declared bootstrap order in that batch. The target owns the atomic all-or-none commit and non-empty check. Stable refusal codes cover empty manifests, a missing or repeated first package record, non-empty targets, duplicate ids, unknown or reordered stages, missing or forward dependencies, and unresolved content.

`PlatformPackageSeed` is the ADR-0097 fixture for `platform-package-ck-1` through `-ck-14`, plus the released navigation item below. Its checked-in `_shared/packs/platform/platform-pack.export.json` is embedded in and packed with the assembly; `VerifyCheckedInExport` proves it is byte-identical to the provider-neutral closure, manifest, and SHA-256 digest document produced by the exporter. The fixture does not choose the still-open first-authority source or preloaded Access-pack provenance kind.

The seed is revision `2.2.0`, a minor revision under SemVer 2.0.0 item 7 because it adds the ck-2 member `platform.definition-type.record-set`. The released navigation definition keeps its own published version (`2.1.0`), independent of the seed revision. Revision `2.0.0` (owner ruling 2026-11-04) is a major revision under SemVer 2.0.0 item 8 because it removes the published ck-7 `authoring`, `dataExchangeAuthoring` and `schedulingAuthoring` members; the revision is a content number with no pre-release suffix, while the packages that carry it stay pre-release. The released revision 1.0.0 is kept byte for byte only as a test fixture, `hlp.blocks.builder-definitions.tests/Fixtures/platform-seed-1.0.0/platform-pack.export.json`, pinned by its file SHA-256 and embedded digest; `_shared/packs` holds exactly one export.

The ck-14 governance default `creationGate` is read only through `PlatformCreationGateCompatibility` (decision K6). Revision 1.0.0 spells the default `"form-only"`, and that exact spelling is read as `RecordCreationGate.FormOnly` for 1.0.0 only. The seed writes `SeedSpelling(revision)`: the released spelling for 1.0.0 and `form_only` for every new revision, so 2.0.0 writes `form_only`. A new revision reads exactly `form_only`, `role` or `engine`. Any other value, a value spelled for another revision, a non-string, an absent member, or a `ck-1` version that disagrees with the export's `revision` refuses `platform-package-creation-gate-malformed`; no published revision defines a default for an absent value. `PlatformPackageSeed.CreationGate` reads the checked-in export this way.

Released navigation (T-584, DES-0052 `layout-eng-24`). The seed item `platform.navigation.workshop` (stage Navigation, after ck-6) is `PlatformPackageSeed.ReleasedNavigation`, one admitted `ReleasedNavigationDefinition` exported through `ReleasedNavigationDefinitionPackageExporter`. It is the only source of the Workshop editor destinations: `platform.navigation.views.author` (Create view), `platform.navigation.data-exchanges.author` (Create data exchange), `platform.navigation.schedules.author` (Create schedule) and `platform.navigation.standards.author` (Create rule) select `platform.editor.views`, `platform.editor.data-exchange`, `platform.editor.scheduling` and `platform.editor.rules`, each its own surface id, in workspace `platform.workspace.workshop` with the React and Blazor projections. The Rules editor (T-592, DES-0018 `rules-eng-24`) names definition kind `Rules` under pillar `standards`. It is released at revision 2.0.0, which no release has published yet, and both app lanes keep it hidden until Rules transport ships (ADR 0005, ADR-0079); it adds no editor for `standing-rules`. The facts that definition does not carry keep their values at named ck-7 members: `dataExchangeMappingProfile`, `schedulingCreateActions` and `schedulingEditorDefaults`. `ReleasedNavigationDefinitionPackageExporter.Read(export, PlatformPackageSeed.ReleasedNavigationIdentity)` feeds `ReleasedNavigationLookup.Install`; an export without the item yields nothing, so each entry refuses `released-navigation.navigation-entry.missing`, and an unreadable one refuses `released-navigation.definition.invalid` at install. `tooling/member-shell-and-export.mjs` reads the same item and fails when it is absent, an entry's destination is missing, or an editor opens a surface other than its own.

`PackageSafetyFloorReattachment` owns the released raise-only rule for a reattached package candidate. It restores a missing `safetyFloors` object or seeded member, clamps a lower integer to the seed value, and refuses `platform-package-safety-floor-malformed` with the member name when a seeded floor is present as a non-integer. It returns an independent content snapshot and never mutates either input. Each restored or raised member is reported in `Clamps`. `SafetyFloorAuthoring` is the authoring side: a read reports each sealed member's writability and reason, and authoring refuses every lowered, missing or malformed member as a code and RFC 6901 pointer without changing anything, or refuses outright without the host-supplied Access verdict for `rules:author-floor`. `RuleDefinitionCatalog` takes the host's `RulesCapabilityCheck`: authoring operations need `rules:author`, publication and release materialisation need `rules:publish`. `RuleCrossPackageAuthoring` is an authoring-only check of cross-package references against the consumer `requires` clause and the producer's exposure; publication and installation gates are T-615's. `LayoutCrossPackageAuthoring` applies the same authoring-only check to a Layout surface's edges (`layout-auth-30`), reading a `requires` entry that names the producer's package as the declared dependency. Layout admission raises every refusal as a `DefinitionRefusalException` whose stage the caller states: authoring is `Author`, publication and pack export are `Publish`, a host's page register is `Install`, and the persisted-value gate before render is `Render`.

Four of the five items the api once carried alone are seed items too (T-670 owner ruling 2026-11-04), each in T-667's `{definitionKey, packageKey, contentKind, body}` shape: `platform.detail.form` and `platform.pack.author` (FormDefinition), `platform.workshop` (NavWorkspaceConfig), and `platform.defaults.pack-author` (CascadeDefaults). The fifth, the api's `platform.configuration` workspace, has no home here: DES-0044 places proposal and activation in the separate Configuration Management package. `platform.defaults.pack-author` carries the store audit on the pack-author form, which ck-14's `history` default does not supply. Their bodies are the api's content unchanged, except `platform.workshop`: the workspace and its 13 entries stay at ck-5 and ck-6, which gain the label keys, so its body names those items (`workspaceItem`, `entriesItem`) and adds the one group and the inspector `panelSet` (ADR-0102 decision 5). T-670's api intake resolves those two names. Because `platform.detail.form` opts in to catalogue fields, the export declares `capabilityRequirements: ["forms.catalogue-field-source"]` at package level, as the api's `catalogue-field-source-v1.md` requires; `PlatformPackageManifest.CapabilityRequirements` carries it, and a package with none exports no such member.

The 13 Workshop navigation item IDs and the `catalogue:read`, `records:read`, and `audit:read` bindings preserve the migration authority in `harborline-api/_shared/packs/platform/platform-pack.export.json`. DES-0007's broader grouping remains future authoring grammar; this fixture does not silently mint replacement identities.

## Shared versioned-definition store (T-620)

`IVersionedDefinitionStore` is the registry-neutral persistence contract. Its in-memory reference
implementation promotes the Layout session's locked revision map, defensive snapshots, semantic
version comparison and restore-as-draft lifecycle. Source: `LayoutDefinitionStore.cs` in platform
commit `e2f4bb6cbe6062d9aab0b590a1708608b8f8bcc2` (`handoff/t620-layout-store-source`). The shared
implementation removes Layout types and admission calls; Layout-specific exports stay with Layout.

A `DefinitionKey` contains tenant, registry and definition id. Every `DefinitionDocument` also
contains an opaque version id, a semantic-version label and an immutable JSON body string.
`DefinitionBinding` stores both the definition key and version id. Production resolution returns
published bodies only. The head selects the highest published semantic version; it never follows
a draft. `DefinitionKind` values are catalogue namespaces, not transport content kinds or primitive
numbers. Values 0 and 1 preserve existing Forms/Workflows archive namespaces; Layout retains 3.

Host composition supplies a pure admission function for each supported registry. Missing registry
admission fails closed. Member adapters validate their own typed source, numeric constraints and
metadata consistency; they return stable codes and RFC 6901 pointers. The store validates version
syntax and JSON syntax, retains the supplied body bytes and digest, and never normalizes a body.
Metadata lives outside the body so a generic restore can copy source without understanding it.

Every mutation requires the expected tenant/registry/definition stream revision and a request id.
Exact replay returns the original result; changed operation, fence or payload refuses. Validation
runs outside the store lock, followed by a second revision check before committing. Concurrent
edits cannot overwrite each other. Published versions never change, equal-precedence versions
cannot replace an existing published identity, and restore appends a new draft. History records
each accepted lifecycle event rather than rewriting the earlier draft or publication event.

`InMemoryVersionedDefinitionStore` is a reference implementation, not a durable host adapter.
Durable adapters must atomically commit the revision, history, published head and replay result.
Rules binds first in T-588; Layout, Records, Views and Data exchange retire their member stores
through their own slices. Forms, Workflows and Aggregates retain their existing stores under T-620's
explicit scope boundary. No released host consumption is claimed here.

### Definition Dependency (T-615, interface revision 29)

A Definition Dependency is DES-0004 §2's catalogue edge. `DefinitionDependency` carries
`FromDefinitionId`, `ToDefinitionId`, `Kind` (`Declared` or `Derived`) and `EdgeReason`. Each end is
a `CatalogueDefinitionReference` that targets the Catalogue Class (L769, ADR-0054). It holds the
definition's type, one of the seeded `platform.definition-type.*` ids in `CatalogueDefinitionType`,
beside its id (L1426), plus the version where the reference is pinned.

Edges are written by the store, not by member code after it. A host registers a
`DefinitionDependencyDerivation` for a registry beside its admission:
`RecordTypeDefinitionStore.Dependencies` for `Records`, `ClassDefinitionStore.Dependencies` for
`Classes`, and `ViewDefinitionCatalogue.Dependencies(registers)` for `Views`. The in-memory store runs the derivation under the same lock that commits the
publication. The derivation sees that commit's published heads and no store handle, and the store
keeps its edges with the published version. So:

- a refused publication commits no edges, and neither does a fault in the derivation;
- saving a draft writes none;
- a derivation that returns null refuses `definition.admission_invalid` at `/dependencies`;
- a derivation for an unadmitted registry, or a null one, refuses construction with
  `definition.registry_unknown` at `/dependencies`.

`ReadDependenciesAsync(tenant, definitionType, definitionId)` answers both directions from each
definition's published head only, so a later published version replaces an earlier version's
edges. It returns `DependsOn`, the edges from the definition, and `Dependents`, the edges to it from
any registry with a derivation. Dependents are ordered by source id, then registry. A store with no
derivations refuses `definition.dependencies_unsupported`, and so does the interface default, so a
host never mistakes "unsupported" for "no dependents". A blank type refuses
`definition.type_required` at `/definitionType`.

A published Record Type derives one edge for each reference it holds. The `EdgeReason` is the
DES-0004 §1 member that carries the reference:

| Reference | `EdgeReason` | Pinned version |
|---|---|---|
| Its Class | `class_id` | none |
| Each declared Trait revision | `traits` | the declared revision |
| Each reference target | `reference_target_type_id`, `reference_target_class_id` or `reference_target_trait_id` | the pin's version, if any |
| A reference's required Trait | `reference_trait_id` | the revision a target type declares; none on a Class or Trait target |

A self-reference is an edge to the type itself, and it takes the type's own Trait revision. A
pinned cross-package reference is `Declared`, because slice 9's publication gate already admits it
only where the envelope `requires` the package and the target `exposes` itself. This slice adds no
second gate. Every other edge is `Derived`, and repeated edges collapse, since edges are definition
grain.

An end with no published head refuses at the commit with the same code and pointer the Records
boundary uses, even for a caller that publishes through the store directly:
`records.class.unresolved` at `/class_id`, or `records.reference.target_unresolved` at
`/fields/{i}/reference/target_type_id`, `…/target_class_id` or `…/target_trait_id`. A target type that does not declare
a required Trait refuses `records.reference.trait_absent` at `…/required_trait_id`. A declared
Trait revision was already resolved by admission. A Class depends on nothing.

Out of scope: other primitives' edges, field-grain edges, pack transport (the api's
records-reference-extraction slice), and any UI for the seeded `platform.view.catalogue.*` views.

### Trait store (T-615/trait-definition-store, interface revision 42)

A Trait is a stored shape that Record Types join (DES-0015 `records-ck-43`; ADR-0207 decision 1). `TraitDefinitionStore` keeps it under `DefinitionKind.Traits` (16) beside `ClassDefinitionStore`, with the same minted `section.name-slug` id, immutable published versions and the store's body digest. A `TraitDocument` is the envelope, a name, its `trait_id` and its `slots`, each a `TraitSlotDefinition`; admission refuses `records.identity.trait_id_required`, a missing slot list or constraints (`records.document_invalid`), a blank slot key (`records.trait.slot_key_required`) and a repeated one (`records.trait.duplicate_slot_key`). A Trait depends on nothing (`TraitDefinitionStore.Dependencies`).

`StoredTraitSource` is the production `IRecordTraitSource`. It is bound to one tenant when it is made, so `Resolve(traitId, version)`, which carries no tenant, never answers with another tenant's Trait, and it resolves only a revision published at exactly that version: a draft, an absent version or another version never resolves. It reads synchronously over revisions read before (`LoadAsync`) or over the store's own read during admission, so nothing blocks on an asynchronous store read. `LoadAsync` learns that a store has no Trait registry from the store's `definition.registry_unknown` refusal, because `IVersionedDefinitionStore` exposes no cheaper check, so that store's refusal telemetry records one such refusal per load.

A host composes it in two places. It registers `RecordTypeDefinitionStore.CatalogueAdmission(window)` for `Records` among the store's catalogue admissions, through the four-argument `InMemoryVersionedDefinitionStore` constructor. A store that admits `Traits` refuses construction with `definition.registry_unknown` at `/catalogueAdmissions` while `Records` sits in its plain or predecessor admissions, and one that registers `Taxonomy` as a catalogue admission refuses at `/predecessors`. That `DefinitionCatalogueAdmission` is handed the store's exact published read, which answers only for the admitted document's tenant, so the synchronous admission on every entry path resolves stored Traits and refuses `records.trait.version_unresolved` for any other. `RecordTypeDefinitionStore` itself reads a type's declared Traits asynchronously before each Author or Publish admission, preview and bind, and compiles with a validator that resolves them first and the compiler's own composed source second; installation reads none. The plain `Admission(window, validator)` is unchanged and still refuses every Trait its validator cannot resolve.

Until a Trait's package can allow outside implementation (`records-ck-45`, ADR-0207 decision 6), a Record Type joins only Traits of its own package: a stored Trait whose envelope names another package refuses `records.trait.cross_package_join` at `/traits/{i}` at publication, through the wrapper and the raw store. That holds structurally for any `InMemoryVersionedDefinitionStore` that holds Traits, because such a store admits Records only through `CatalogueAdmission`. `AdmitInstallAsync` refuses the same code for every declared Trait the pack does not ship (`InstallDefinitionTarget(DefinitionKind.Traits, id)`); the store has no install path, so installation is fenced only where the host binds `AdmitInstallAsync`. A host that calls a Records admission delegate itself, or composes a `StoredTraitSource` into `Admission(window, validator)` outside such a store, gets no cross-package refusal: keeping that out is the host composition's duty. `RecordsCatalogueHealth` reports a published Trait that zero or one published Record Type joins as `records.trait.membership_degenerate`, never refusing it (`records-auth-43`); a store without the Trait kind reports none. Pack carriage of Traits, the api composition, cross-package membership and Trait reference targets are later slices.

### Cross-package trait membership (T-615/trait-cross-package-membership, interface revision 43)

Revision 43 replaces the blanket cross-package refusal above (`records-ck-45`; ADR-0207 decisions 5 and 6). A Trait allows other packages' Record Types to join it only by its own declaration, `exposes.implementable: true` (`RecordsExposure.Implementable`, written only when true); exposure alone permits a reference, never a join. A join of such a Trait carries the `records-ck-41` pin on its trait entry (`TraitReference.Pin`, a `RecordReferencePin` of the Trait's package, id, exact declared version, body digest and exposed interface version), written by `PinReferencesAsync` from the exact declared revision in the caller's tenant and checked at publication exactly as a cross-package reference's pin is (`records.reference.pin_required`, `dependency_undeclared`, `not_exposed`, `pin_stale`, `interface_incompatible`). A Trait without the declaration still refuses `records.trait.cross_package_join` at `/traits/{i}`, whatever pin the join carries: a signed pin proves what was joined and is not permission to implement. A same-package join needs no pin and refuses one (`records.reference.pin_unexpected`). The pin is checked only at real publication, its preview (`PreflightAsync`) and `DiagnoseAsync`; binding a published type (`ResolvePublishedSchemaAsync`, `ResolveStoredPublishedSchemaAsync`) re-checks only that the joined revision still allows outside implementation, since an installed join's pin was sealed against its producer's catalogue, whose Trait digest covers another tenant. A pinned join is a `Declared` dependency edge at its pinned version, and a Trait resolves only when its version label equals its version id, which the pin names.

The store has no caller identity. It keeps a published Trait stream in one package, but it cannot tell whether a writer acts for that package. A writer of the stream can still publish a revision under the owning package that declares `exposes.implementable: true`. The join rule is therefore exactly as strong as the host's authorization over who may publish for the owning package. The host must enforce that for each package. The install-side ownership check remains in T-615/trait-pack-transport.

`AdmitInstallAsync` re-resolves a pinned join from the pack's pinned dependency closure only, through the same check as a pinned reference: `PinnedExposure.Implementable` carries the pinned revision's declaration, a missing exposure refuses `records.reference.closure_missing`, a different version, digest or interface version (or a target declared twice with any difference; identical repeats collapse) `closure_changed`, a pin of another revision than the one joined `pin_stale`, and an exposure that is not implementable `records.trait.cross_package_join`. An unpinned Trait must ship in the pack. Every refusal comes back together and nothing is written. Building the closure's declaration from the producer's signed pack, and the Trait source an installing host composes, are the api's (T-615/trait-pack-transport).

### Trait reference target (T-615/trait-reference-target, interface revision 45)

A reference may name a Trait as its one target, `target_trait_id`, beside `target_type_id` and `target_class_id` (DES-0015 `records-ck-46`; ADR-0207 decision 4). Naming none or more than one refuses `records.reference.target_ambiguous`. Type and Class targets and `required_trait_id` are unchanged, and a concrete type target stays itself (ADR-0207 decisions 2 and 3).

The capability is fenced. A draft may hold a Trait target, but publication through the store, `PreflightAsync`, the raw store's registered admission and `AdmitInstallAsync` refuse it with `records.reference.trait_target_unavailable` at `…/target_trait_id`. T-615/trait-target-resolution-and-history removes that refusal, and only once every ADR-0207 decision 9 proof passes in one gate run.

Beneath the refusal the definition and write sides mirror a Class target. Publication resolves the Trait's published head, a Trait of another package takes the `records-ck-41` pin, the dependency derivation adds a `reference_target_trait_id` edge, and installation finds an unpinned Trait target in the pack. A write admits a target only when its type's current published head declares the Trait, through `RecordReferenceEligibility.Admits`, the predicate a picker uses (`records-eng-16`), and otherwise refuses `records.reference.trait_absent` at the field's pointer. A type a pack drops from the Trait is refused for every new write; a stored link to it is left as it is (ADR-0207 decision 7). `TraitReferenceTargetTests` proves the write side on a host whose registered Records admission drops only the fence code. ADR-0212 decision 17 requires an exact revision and digest match. The interim id-only comparison is non-conforming and unreachable while `records.reference.trait_target_unavailable` holds; T-615/trait-target-resolution-and-history owns the exact match and lift. Catalogue snapshots for reads are not built here.

### Trait stream package continuity (T-615/trait-stream-package-continuity, interface revision 52)

The first publication fixes a Trait stream's owning package. A draft can change the package, but the versioned store refuses publication unless its package matches every published revision, including revisions with higher version numbers. The refusal is `records.trait.package_changed` at `/envelope/package_id`; it contains no information about the published revisions. This applies to direct and wrapped publication without changing how hosts register Trait admission.

## Layout producer (T-580)

The Layout producer adds the platform-owned surface contract: versioned envelopes, one ordered recursive block tree for screen and page media, typed bindings, intent, portable placement, page geometry and masters, authored interactions, and immutable form references. `LayoutDefinitionAdmission` is the common structural authoring and publish validator. Its numeric limits come only from `LayoutDefinitionSchema`; the React and Blazor persisted-value entry points use the same validator and refuse invalid storage without clamping. Admitted definitions export through the existing provider-neutral package content boundary. The shared versioned store, publication concurrency, immutable history, restore and production resolution belong to T-620; this producer neither persists nor publishes. Runtime layout, binding resolution, authorization, and editors remain outside this slice.

`_shared/layout/placement.schema.json` is also embedded by Forms, so its section and item admission use the same four numeric ranges. Hosts supply one immutable `LayoutBlockKindRegistry` to producer and persisted admission. `LayoutComposition.Detach` copies a pinned surface to an independent draft candidate; Form, Template, and Report identities remain separate and no synchronisation link is created. The shared catalogue owns resolving that pin and storing the candidate.

`LayoutPackIdentity` assigns content kind **17** and primitive bucket **12** additively, after the existing transport values 0–16 and 0–11 respectively. Archive `DefinitionKind` values are a different namespace; Forms remains 0 and Workflows remains 1. This producer carries the new wire identity in its export entry. It does not modify API transport, installation, the platform seed, or its pack exporter.

## Rules catalogue (T-588)

`RuleDefinitionCatalog` supplies create, load, exact version load, stable name/id listing,
duplicate, archive, draft save, publish, restore and caller-policy resolution. Register
`DefinitionKind.Rules` with `RuleDefinitionCatalog.Admit` in the shared store. The adapter
uses foundation's strict typed source and full compiler admission; foundation never depends
on blocks. Create fences revision zero. Duplicate copies source into a new identity and
independent history. Listing scopes the exact tenant, reads shared keys and returns detached
source; `includeArchived` exposes archived rows. Archive only changes list visibility and
never revokes a published pin.

Callers supply versionId, semantic version, requestId and expectedRevision; there is no Rules
patch allocator. Latest selects the highest published generic SemVer head, so an older history
arrival cannot lower it. Pinned binds the exact admitted label to an immutable published id,
independent of later heads. Draft resolution is sandbox-only; production refuses every draft.
The legacy offline `RuleRegistry` watermark remains separate and is not this shared store.
VersionPolicy is a caller selector, absent from authored source. Restore keeps original body
bytes while reconstructing source with the new shared identity and version metadata.

## Views catalogue (T-486, DES-0017 views-eng-16)

Register `DefinitionKind.Views` (2) with `ViewDefinitionCatalogue.Admission(registers)` and its
dependency derivation `ViewDefinitionCatalogue.Dependencies(registers)`, over the same registers (both in
`hlp.blocks.entity-views`), then bind one `ViewDefinitionCatalogue` over the store. The body is the `ViewDefinitionDraftJson` wire and
the version id is the definition's semantic version. Admission is pure and synchronous: the wire, the
catalogue key, and every structural rule over the host's fixed `ViewAdmissionRegisters` (kinds,
catalogue measures, filter functions, widgets, row actions, workflow transitions, and the admitted field
kinds the host's `FieldKindRegistry` holds, as an `IReadOnlyList<AdmittedFieldKind>`). As Records does, the
record type is checked in the derivation at publication, against its published head:
`view_definition.record_type_unresolved` at `/definition/recordType`, or `view_definition.field_unknown`
and `view_definition.shape_role_field_missing` at the naming member. Each shape-role field's view kind is
derived from the kind revision the head pins (T-1177): a field with no bound kind, or one whose kind does not
suit the role, refuses `view_definition.shape_role_field_incompatible` at `/binding/shapeRoles/{role}`.
Each publish stores the `record_type` edge. A caller that writes through the store directly is refused the
same way.

## Taxonomy catalogue (T-493 S7, DES-0024)

Register `DefinitionKind.Taxonomy` (14) with `TaxonomyDefinitionStore.Admission(window)` among the
shared store's predecessor admissions (the three-argument constructor), then `AddTaxonomyDefinitionStore()`
registers one `TaxonomyDefinitionStore` over it. A store that admits Taxonomy through its plain admissions
refuses construction with `definition.registry_unknown` at `/predecessors`. Save and publish are available
through the wrapper or the shared store. To restore as a draft, call the shared store's
`RestoreAsDraftAsync` directly. Each operation admits the candidate against the highest published version
below it, so a dropped code refuses `definition.concept_deleted` and a tombstone made Active again refuses
`definition.tombstone_reactivated`. A publish below an already published version is refused too when that
successor would not be admitted against it; the refusal's `Target` names the successor (T-493/store-write-admission).
The key is the tenant plus the dotted `TaxonomyDefinitionId`; the version id is the definition's
own three-part version. Author runs Author-phase Taxonomy admission, so an Authoritative scheme is
never saved as a tenant draft; publish runs Publish-phase admission and refuses a body whose
tenant, id or version disagrees with the catalogue (`definition.catalogue_mismatch`). Resolution
is pinned-only: `ResolveAsync` returns the exact published version or `TaxonomyDefinitionNotFound`
(absent, draft, other tenant), and a reference with no exact version refuses
`definition.reference_unpinned` at `/version` rather than resolving to a head. Foundation never
depends on blocks.

## Record Type policy declarations (T-615, partial)

`RecordTypeDocument` and `NewRecordType` add nullable init-only `AmendmentPolicy` and
`HistoryPolicy`, preserving their positional constructors. Amendment policy accepts exactly
`{"reason_required":true}` or `{"reason_required":true,"mode":"supersession"}`;
`"history_policy":"enabled"` remains the only history declaration. `RecordAmendmentPolicy.Mode`
is nullable and supports only `RecordAmendmentMode.Supersession`. Dedicated converters reject
unknown or duplicate decoded members, unsupported values and explicit null mode with the existing
`records.document_invalid` code and empty pointer. Absent or null policy members remain legacy
absence. Reason-only canonical bytes stay unchanged; explicit mode serializes as
`{"mode":"supersession","reason_required":true}`. Canonical serialization retains explicit defaults.

Only `CreateDraftAsync` initializes missing declarations to reason required and history enabled;
it does not select an amendment mode or enable temporal writes.
Save carries an omitted declaration from the accepted expected revision, so a positional resave
retains it and an exact historical retry retains its original payload. Shared catalogue replay and
CAS still refuse an unseen stale write. Save, publish, restore and install supply no policy default.
The unchanged legacy body and its digest remain valid; new creation has a different canonical body
and digest. A create retried across the upgrade can refuse `definition.replay_conflict`, and older
readers reject the new body. The held T618 grammar fixture keeps its original bytes.

`RecordTypePublication.PolicyWarnings` defaults to empty. Fresh and replayed `PublishAsync`
return `records.retention.unset` at `/retention_policy`, computed from the returned immutable body.
`ResolvePublishedSchemaAsync` binds without publication warnings; warnings are absent from refusal
and authoring diagnostics. Only the no-write `PreflightAsync` preview below shows them before publication.
Publication continues warning until retention becomes authorable.

The reason-only declaration implements the bounded default, carry-forward and warning slice;
it selects no mode. The additive temporal library below requires explicit supersession mode,
reason required and history enabled in the selected admitted immutable publication. History or a
reason-only policy never implies that opt-in. Retention, wider ck-20/ck-21 and host qualification
remain open; the temporal library does not change the meaning of `RecordedAt`.

Builder interface revision 27 combines the preflight and declaration additions below, each introduced at revision 26.
Slice revision references retain their original context; the declaration compatibility gate before first pack publication
or activation remains open.

### Conflict policy and categories (records-ck-16 and records-ck-23)

Two optional declarations, both nullable init-only members, so positional constructors and legacy bodies keep working:

- A field's `conflict_policy` says how an offline conflict on it is settled: `ask` (the default), `additive` or
  `latest_observation`, spelled exactly so (L1011). There is no last-write-wins spelling. Any other non-null spelling, a
  different case or a number is `records.document_invalid`; an explicit null reads as the absent default. The canonical
  body omits an explicit `ask`.
- A Record Type's `categories` are text tags, many per type and independent of the automatic package label (L103), kept
  in authored order. Absent, an explicit null and an empty list all mean no tags; there is no separate unspecified or
  inherited state. A null element is `records.document_invalid` at `/categories/{i}`, and a value that is not a list of
  text is `records.document_invalid` with the empty pointer. Every other text tag is admitted in every phase and kept
  verbatim: how tags compare is not ruled (L103 is open), so there is no blank, trimming, normalization, character or
  duplicate rule. The canonical body omits an empty list. Admission re-checks published bodies, so a comparison rule
  ruled later needs a migration or grandfathering path for tags written meanwhile.

The explicit-null, default-omission and save rules for these two members are owner rulings (2026-10-25); they apply to
these members only. Omitting an explicit `ask` and an empty list deliberately normalizes equivalent inputs, so absence
keeps meaning `ask` and no tags.

Save is full-document replacement, not a patch: the caller submits the complete intended body. Unlike the two policies
above, an omitted `conflict_policy` or `categories` is not carried forward from the expected revision, so a resave
without them clears them. The expected-revision fence alone does not stop an older client from dropping members it does
not understand. Every existing body, digest and compiled record schema is byte-identical; a reader older than interface
revision 26 refuses a body that carries either declaration, and the definition contract version is unchanged.

This prerelease declaration slice adds no version machinery. Compatibility must be resolved under ADR-0007 (change
classification, pack capability, version floor) before the first pack publishes or activates either member, not
afterward: an older reader's generic `records.document_invalid` is not compliant install or activation handling. The
builder interface revision stays distinct from the envelope contract version and the kernel interface revision. Both
members are declarations only: raising and settling an offline conflict belongs to the offline runtime
(records-eng-25), and nothing yet reads the categories.

### Field write role (records-ck-14)

A field's optional `write_role_id` names the one domain role that may write it: the only place read and write diverge
on one field (L075, L1008). It is a nullable init-only member and a bare string, as Records names roles elsewhere.
Absence and an explicit null declare no divergence and are omitted, so every existing body, digest and compiled record
schema is byte-identical. A present name is kept verbatim. Any other JSON value, including a qualified role object, is
`records.document_invalid`. A reader older than interface revision 28 refuses a body that carries it.

Publication, installation and a diagnosis with a supplied vocabulary resolve each write role through the same check as a
creation role: a domain role in Access's role vocabulary, failing closed when publication or installation has no
vocabulary, and never re-run on the bind path. An unresolved one refuses `records.write_role.unknown` at
`/fields/{i}/write_role_id`, after any `/creation_role_id` refusal and in field order, before the reference refusals. A
blank name has no gate to make it required, so it is undefined like any other unknown name. The code name and that blank
rule are interim until the owner rules; refusing a blank can be relaxed later to treating it as absent. Only domain
roles can be named, and pack ownership is not checked. Save replaces the whole document: callers submit the complete intended body, and an omitted write role is cleared.
The expected-revision fence alone does not prevent older clients from dropping members they do not understand. This
prerelease declaration adds no version machinery; ADR-0007 compatibility (change classification, pack capability and
version floor) must be resolved before a pack first publishes or activates this member. An older reader's generic
`records.document_invalid` is not compliant install or activation handling. The builder interface revision is distinct
from the envelope contract version and kernel interface revision. This is the declaration only: enforcing the role, and any write authorization, belongs to the write path.

## Record Type preflight (T-618, interface revision 26)

`RecordTypeDefinitionStore.PreflightAsync(tenant, document)` returns a `RecordTypePreflight`: the canonical materialized
document, every computable refusal at the Publish stage, the draft schema whenever the body compiles (even beside other
refusals) and the publication-warning preview. It writes, registers and publishes nothing. It is not a publication
verdict: no revision, replay, expected-revision or head fence, receipt or authorization. It takes no record type id, so
the catalogue identity checks of `SaveDraftAsync` stay outside it.

The stages run in order, each only when its prerequisite holds:

1. typed completeness (`records.document_invalid` at the first missing pointer) and canonical form
   (`records.document_invalid`, empty pointer);
2. the envelope stop checks: `records.envelope_required` at `/envelope`, then `definition.catalogue_mismatch` at
   `/envelope/tenant` when the envelope names another tenant than the trusted one;
3. kind defaults, then Publish-phase structural admission;
4. the draft compile, the catalogue edges (the class home, publication's fail-closed creation-role check, the reference
   targets) and the warning preview.

Edges resolve on a lookup copy that drops a blank `class_id`, a reference not naming exactly one target and a blank
`required_trait_id`, with field indices unchanged; the returned document, the compile and the warnings use the
canonical candidate. The list keeps the first occurrence per code, pointer and target. An edge-free body reads nothing
from the catalogue.

A blank tenant (`ArgumentException`, or `ArgumentNullException` for null), a null document (`ArgumentNullException`)
and a field domain scope for another tenant (`InvalidOperationException`) are thrown before any read. Without a scope
the preview still runs, and `records.field.runtime_required` appears only when a trait slot binding needs narrowing.
The host validates the tenant at `TenantId` and binds the role vocabulary to it; the preview proves no authorization.
Dependency faults and cancellation propagate unchanged.

## Records write: one record create (T-616, bounded)

`RecordWriteOperation.CreateAsync` is the first public Records write. It composes existing producers only:
`AccessProvider` over the host's sole `IAuthorizationDecider`, `RecordTypeDefinitionStore` and its registered
schema, `ISchemaRegistry` validation, `KernelTransactionBoundary.ExecutePreparedAsync`, and, since interface
revision 21 (records-eng-15), the two field runtimes from `Harborline.Contracts.Fields`: `IFieldKindRuntime fieldKinds`
(the compiler's admitted field-kind runtime) and `IFieldDomainRuntime fieldDomains` (the runtime over the tenant's
complete domain sources and the executor's read authority). Both are mandatory constructor inputs. The host supplies one
transaction port and one `IRecordWriteReceiptReader` over the same committed state. Hosts do not enable the operation
yet; the API adapter is T-619.

On both create paths (`CreateAsync` and `CompleteAcceptedAsync`), after schema validation and before anything is
staged, each bound field's kind binds (`Bind`), its declared constraints intersect over the tenant's domain sources in
the executor's scope (`IntersectAsync`), and its submitted value validates (`Validate`). The first failing field refuses
with the existing `validate` / `entity.validation.body_invalid` at that field's escaped RFC 6901 pointer, and nothing is
staged; no field-runtime diagnostic is disclosed.

The gate decides every call first, a retry included, so a denial discloses no receipt and no conflict. A committed
operation is looked up by ambient tenant, authenticated caller and stable `operation_id`
(`RecordWriteOperationKey`). Another caller or tenant is another scope and never sees that receipt. A committed
operation is never re-executed. The same intent returns the original receipt with its original version, definition
digest and schema, even after a newer publication. A changed body, Record Type or explicit pin refuses
`records.write.replay_conflict` with the pointer `/operation_id`. A first-seen operation binds its explicit pin, or the
published head when unpinned, so a newer publication governs the next new write.

The operation id is the request's `operation_id` member, taken exactly as sent: nonempty, at most 255 UTF-8 bytes,
compared ordinally, and never trimmed or normalized. So `" op"`, `"op "` and `"op"` are three operations, and so are
the NFC and NFD spellings of one name. An empty, longer or non-text id refuses `records.write.operation_id_invalid` at
`/operation_id` in the validate stage, after the gate and before any lookup. The rule is approved (D6); the spelling of
that code is proposed.

A lookup miss (the reader returns null) is the only way to a first-seen write. An operation that is already accepted
is settled from what was stored, by one rule, wherever it is found:

- the lookup returns it, or
- the host's commit settles the staged operation identity as `Replayed` or `Conflict` (a concurrent first write) and
  returns the stored operation as `RecordWriteCommit.Stored`.

The rule:

- a stored encoding version this producer does not write, or a blank stored digest, refuses
  `records.write.receipt_unsupported`;
- another intent refuses `records.write.replay_conflict`, whether or not a receipt is readable;
- the same intent needs the stored receipt for this operation id, or refuses `records.write.receipt_unsupported`.

A commit that reports `Replayed` or `Conflict` without `Stored` refuses `records.write.receipt_unsupported`. Nothing
is disclosed on any of these refusals. A host reader returns an accepted operation even when its receipt is unreadable,
never null. A `Created` commit must return the new receipt naming the requested operation id. Otherwise it refuses
`records.write.receipt_unsupported`; the record and its authority snapshot were committed by the host, so no `Decision`
is returned, and a retry settles from the stored operation.

Insert-freedom differs by path:

- On the lookup path it is structural: nothing is staged.
- On the commit path it rests on the host. **Host conformance (T-619 qualification):**
  - the store keys committed operations by `RecordWriteOperationKey.IdempotencyKey` under a uniqueness constraint
    enforced inside the commit;
  - a `Replayed` or `Conflict` commit publishes no record, audit or authority snapshot;
  - it returns the operation exactly as stored.

  Test this against the real store, including two concurrent first writes.

Retry identity is the intent, `records-write-intent/1` (proposed; byte grammar on `RecordWriteIntent`). It is
structural and exact: `3`, `3.0` and `3e0` are one number and the string `"3"` is another; object member order is
ignored at every depth; array order and `null` versus a missing member are meaningful. Numbers are never converted to
binary64, and an exponent is never expanded or parsed at arbitrary precision: its leading zeros are skipped, and a
written exponent with more than 18 significant digits (magnitude 10^18 or more, whatever the significand) has no intent,
so encoding costs time and memory linear in the body. Every number within that bound encodes exactly. That
normalization is for comparison only. The validator and the store
receive the submitted body with object members in ordinal key order, every number in its submitted text, and every other
value equal to the submitted one (the JSON writer may re-escape strings). So `3.0` under `fraction_digits` 0 still
refuses `field.fraction_digits_exceeded`, and the committed body keeps `3.0`. A body string that is not Unicode text
(a lone surrogate), or a body number whose exponent is beyond that bound, has no intent and refuses
`entity.validation.body_invalid` with no pointer before any lookup (a provisional mapping). The encoding version is
persisted with the committed operation.

Refusals carry an ADR 0038 stage, a stable code and RFC 6901 pointers. They never carry the body, an intent digest or
authority evidence. The codes are:

| Code | Stage | Pointer |
|---|---|---|
| `entity.validation.schema_unknown` | bind or validate | none |
| `entity.validation.body_invalid` | validate | the body's pointers |
| `records.write.operation_id_invalid` | validate | `/operation_id` |
| `records.write.replay_conflict` | commit | `/operation_id` |
| `records.write.receipt_unsupported` | commit | none |
| `records.write.form_only` | bind | `/record_type_id` |
| `records.write.engine_only` | bind | `/record_type_id` |

Under D6 (approved 2026-10-10), `records.write.replay_conflict` and `records.write.receipt_unsupported` are the only
codes for their conditions. A host adapter maps them as they are and emits no competing code for the same condition,
for example `authorization.idempotency_key_reused`, a forms idempotency code or `definition.replay_conflict`. So a
Records write route does not also pass through a generic idempotency-key layer.

The audit payload of a create has exactly seven identifier keys, in this order: `act` (`records:write`),
`operation_id`, `record_id`, `record_type_id`, `version`, `definition_digest`, `schema_id`. `version` is the published
Record Type definition version the write bound to, the same version the receipt reports. It is not the intent
encoding version, a schema version or a payload format version. The payload has no body value, no intent digest and no
authority evidence. Format versioning, tenant, the actual executor, submitter provenance and outcome belong to the
audit envelope, never the payload. `KernelAuditEvidence` carries the audit id, the executor (`ActorId`), the recorded
instant and the authority snapshot. It has no format-version, tenant, on-behalf-of or outcome member yet; that is an
open envelope gap, not a payload key.

The gate is asked once, through `AccessProvider.CheckWithEvidenceAsync`. A create stages the gate's own
`AuthorizationDecisionEvidence` as its audit's `KernelAuditEvidence.AuthoritySnapshot` inside the one prepared
command. The snapshot therefore commits or rolls back with the record, its operation identity and its audit in one
transaction through `KernelTransactionBoundary` (ADR 0068). There is no append after the commit, and the create's
outcome returns no `Decision`. The snapshot bytes are the evidence's tenant, principal, trace version and four projected
steps (the `AuthorizationTraceSnapshot` shape; byte grammar proposed for review).

The payload and the snapshot are compact UTF-8 JSON written by the default `Utf8JsonWriter`. Its encoder escapes `+`
as `\u002B` (for example in the snapshot's `at:` fact), and escapes non-ASCII and HTML-sensitive characters as
`\uXXXX` (for example in a non-ASCII `operation_id`). The bytes are deterministic, but consumers parse the JSON and
never compare it byte for byte.

Every other outcome (a denial, a refusal after the gate, a replay or a conflict) commits nothing and returns `Decision`
for the host to persist through its existing trace plumbing, so a denial keeps its four-step trace (RW-1). `Decision`
is null only when the request never reached the gate or the gate's evidence named another context.

There is one exception: `records.write.receipt_unsupported` after the host's `Created` commit returned a missing or
foreign receipt. It is the only refusal after which something persisted: the record, its identity, its audit and the
snapshot all committed. So `Decision` is null, `Committed` is false (no usable receipt came back), and a retry with the
same `operation_id` settles from the stored operation. The trace's target
is the record id minted for that attempt; for a replay or a refusal no such record exists, so a host joins a trace to
its operation by tenant, caller, `operation_id` and instant, never to a receipt by record id. A fault after an allowed
gate propagates without `Decision` and commits nothing. Hosts do not log the authority snapshot, the operation's
fingerprint or a stored intent digest, and the operation itself emits no telemetry.

### Creation policy (decision D1, K9; plan W2 and W9)

A Record Type declares who may create its records (records-ck-22):

- `creation_gate`: `form_only` (the default), `role` or `engine`, spelled exactly so. Any other spelling, a different
  case or a number is `records.document_invalid`. An absent gate means `form_only`, the default DES-0004 section 1
  defines. The canonical body omits an explicit `form_only`, so every existing body, digest and the goal-4 canonical
  literal are byte-identical.
- `creation_role_id`: for a `role` gate only, the one role whose holders create the type's records, a domain role name
  as Records names roles elsewhere. Outside the Author stage a `role` gate without one refuses
  `records.creation_role.required`, and any other gate with one refuses `records.creation_role.unexpected`, both at
  `/creation_role_id`.

Publication resolves a `role` gate's creation role through the `RoleVocabulary` the store was constructed with. With no
vocabulary, or a role it does not define, publication refuses `records.creation_role.unknown` at `/creation_role_id`. A
supplied vocabulary is honoured by `DiagnoseAsync` too. The bind path never re-resolves the role, so a later vocabulary
change cannot make a published type unbindable.

`RecordCreationPolicy.Of(document)` and `RecordTypeDefinitionStore.GetCreationPolicyAsync(tenant, recordTypeId,
version?)` are the one governing policy read. The second reads the published head or a pinned published version and
returns null when it is not published.

`CreateAsync` asks the gate for a typed target: `AccessRecord.RecordTypeId` is the requested Record Type, and the
evidence must name the same type (`hlp.foundation.actor` revision 5). It adds no trace fact.

**Host decider contract (W10), stated on `RecordCreationAuthorization`.** Platform sends exactly one request per call,
before any other stage:

- act `records:write` (`RecordCreationAuthorization.Act`), the principal, the tenant and the act instant;
- record kind `record` (`RecordCreationAuthorization.RecordKind`), the record id minted for the attempt, and the
  requested type as `RecordTypeId`;
- empty `Fields`: no version pin, no creation role and no form.

A conforming adapter reads the type's published head policy through `GetCreationPolicyAsync` (version null). It allows
only when that policy is `role` and the principal holds its `creation_role_id`. It denies `form_only`, `engine`, an
unpublished type and an engine or reserved principal.

So the newest publication's policy governs every create of the type (lead convention E4). A pin to an older version
whose role differs is decided under the head's role: a holder of the head's role creates a record bound to the older
version, and a holder of only the older role is denied.

**L152 (role-gated creation) is met only when a W10 adapter honours this contract.** Platform itself enforces the
type-level rule that needs no verdict. Tests whose trait `Proves` is `w10-decider-contract-fixture` prove the
contract's specification against a fixture decider, not production enforcement.

`CreateAsync` is a principal's direct create. After the gate allows and the type binds, the bound revision's own gate is
enforced before anything is staged, whatever the gate answered and whatever form metadata existed:

- `form_only` refuses `records.write.form_only`;
- `engine` refuses `records.write.engine_only`;
- `role` proceeds on the decider's allow.

**Host-provisioned record identity (T-1339, ADR-0219).** `ProvisionHostIdentityAsync` takes the authenticated
host's scope and the authoritative tenant, source and exact id the host resolved. Records admits only
`platform.party` with source `People` in R1. The published Party type is identity-only and uses the
`engine` creation gate. The host's authorization decider evaluates the dedicated `records:provision-identity`
act for the ambient tenant and typed target with the source in `AccessRecord.Fields["identity_source"]`.
The decider evaluates each call, including replay. Ordinary creates of other types continue to mint UUIDv7 ids.

The transaction reads the exact tenant and id with the existing Records write lock. An exact match of tenant,
type, id and stored source returns the original receipt. A conflicting or missing source on an existing row
refuses the write. A new identity uses the shared schema validation and commits its source with the row and
audit. The file journal's `provisioned/4` entry binds the exact id and source to the published definition
binding. Existing `legacy/1`, `bound/2` and `temporal/3` entry encodings still apply to their corresponding writes.
The API host supplies the People binding and production authorization under T-1340.

Both refusals are in the **bind** stage at `/record_type_id`, because the refusing fact belongs to the bound revision,
not to the principal (ADR 0038 order: authorize, bind, ...). They return `Decision`, which is the authorize stage's own
verdict on the typed act, exactly as `entity.validation.schema_unknown` does at bind. No refusal is ever reported in the
authorize stage beside an allowed decision, so the trace equals enforcement (DES-0032). The two layers together mean that a
pin to an older `role` version cannot widen a newer `form_only` head (the decider refuses), and a pin to a `form_only`
version is refused although the head is `role` (the bound revision refuses). A form that invokes a `role` type's create
uses this same single decision and adds no creation gate (D1). The two refusal spellings are proposed.

### Accepted commands: the form-origin entry (plan W8, ADR-0110 accepted 2026-10-12)

A `form_only` type's records are created only from a durably accepted form submission. The accepting store (the Forms
submission store) commits the exact command, the submit gate's authority snapshot and the delivery row together; the
host's recovery worker then calls `RecordWriteOperation.CompleteAcceptedAsync(RecordWorkerScope, AcceptedRecordCreate)`
while it holds the store's execution claim on the command. In order:

1. **The worker's own act is decided first** (RW-1): act `records:complete-accepted` on record kind `accepted-command`,
   id the command id, typed by the command's Record Type, with the submitter and operation id as fields
   (`AcceptedRecordCommandAuthorization`; the spellings are accepted 2026-10-12, ADR-0110 open item 4). A conforming
   host adapter allows only its recovery worker, only for a command its store holds and has claimed, and never through
   a tenant-wide or root grant (K7). A refused worker learns nothing and the command stays pending.
2. **The submitter is never decided for again.** Creation authorization was decided at acceptance by the form's submit
   gate (ADR-0043), so an ordinary revocation after acceptance does not cancel the command (D4, K2). This is ADR-0110
   decision 1's reading, accepted 2026-10-12, `AcceptedRecordCommandReadings.CreationAuthorizationDecided`.
3. **The binding is validated at runtime.** The worker must act in the command's tenant and must not be the submitter
   (`records.command.binding_mismatch`). The acceptance snapshot must be this command's own acceptance decision
   (`AcceptedRecordCommandReadings.IsAcceptanceEvidence`, revision 2): a gate decision of `forms:submit-gate` on
   `form/{FormRevision}`, allowed, for that tenant and submitter, at exactly `AcceptanceDecidedAt`
   (`records.command.not_accepted`). The body's `records-write-intent/1` digest must equal the `BodyDigest` bound at
   acceptance (`records.command.binding_mismatch`). A command without that evidence is ordinary queued work and goes
   through `CreateAsync`, decided at commit (ADR-0100 decision 3). Bytes alone cannot prove that the accepting store holds
   the command; that residual is escalated.
4. **Idempotency on the original operation.** The key is the command's tenant, the submitter and the original operation
   id, with the fourth frame `accepted-command` (`RecordWriteOperationKey.Origin`). Direct-create keys are byte-unchanged.
   Duplicate delivery and recovery by another worker or a delegate replay the stored receipt and never insert twice;
   another payload under the operation is `records.write.replay_conflict`; a missing or unreadable receipt is
   `records.write.receipt_unsupported` and never authorizes another insertion.
5. **Execution-time invariants.** The head published at execution binds and validates the body. An `engine` head refuses
   `records.write.engine_only`; any other head that is no longer `form_only` refuses
   `records.command.creation_gate_changed` (open item 11 reading: only a form-originated create of a `form_only` type is
   an accepted command).
6. **One atomic commit with provenance.** The row and the audit name the worker as actor and the submitter as
   originator (`RecordWriteRow.OriginatorId`, `KernelAuditEvidence.OriginatorId`), the row links the command
   (`AcceptedCommandId`) and its acceptance audit (`AcceptanceAuditId`), and the authority snapshot is the worker's own
   decision.

`AcceptedRecordCreateOutcomes.IsTerminalRefusal` tells the worker which outcomes end the command: authorize-stage
refusals and `records.write.receipt_unsupported` stay pending, every other refusal is terminal. The three
`records.command.*` spellings are provisional (ADR-0110 open item 7).

The bounded create slice built none of Mutate, Rules or React. T-616/prevalidation-mutation later built Mutate's
creation defaults and derived fields (interface revision 31, `recordDerivedFields`), and T-616/postcommit-reactions builds
React's committed events and reaction writes (next section). Rules is still not built here.

## Records committed events and reactions (T-616/postcommit-reactions)

Interface revision 37, `recordsCommittedEvents` (ADR-0038 React stage, ADR 0124 decisions 2 and 3, ADR 0131 decision 2,
ADR-0154 decisions 1 and 3, DES-0015 `records-run-3`).

**Committed events.** The committed journal is the transactional outbox.
`FileJournalRecordWriteStore.ReadCommittedAsync(tenant, after)` returns, in commit order, one `RecordCommittedEvent` per
committed entry of the tenant after the 1-based position `after`. The position is the file journal's own entry index,
shared by every tenant: a private cursor with gaps per tenant, not a portable sequence. Each read returns every later
event; there is no paging and no durable checkpoint. An event carries `Position`, `EventId` (the source operation's
idempotency key, the consumer's dedupe key), `EventType` (`records.record.created` for revision 1,
`records.record.updated` for a later temporal revision), `Tenant`, `RecordTypeId`, `RecordId`, `Version`, `Revision`,
`OperationId`, `Principal` and `Executor`. Every field is read from the committed row, so a redelivery equals the first
delivery. A refused, faulted or rolled-back write publishes nothing, and a replay publishes nothing again. `Principal` is
an accepted command's submitter, with its worker as `Executor`; for a direct write it is the caller, with a null
`Executor`.

**Joined participants.** `RecordWriteOperation.CreateJoinedAsync(scope, request, IRecordWriteParticipant, operationOrigin)` is
`CreateAsync` with a second store joined to the same kernel execution (T-606; ADR-0195). It runs the direct create's gate,
creation gate, bind and validate path unchanged. After the row is bound to its publication, the participant's
`StageAsync(row)` runs inside the open execution, before the record's own operation, record and audit are staged; it joins
with `KernelTransactionBoundary.JoinAsync`. The participant's `CommitAsync` wraps the host's one commit and publishes its own
state only when that commit created the record. An exception before the host commit rolls back the staged write; a participant
refusal first rechecks the scoped receipt and can settle a concurrent replay. A participant must not fail after the host commit:
a post-commit exception cannot roll back a committed row. A receipt found at the initial lookup avoids the participant, while
an overlapping replay can reach it. The required nonblank origin isolates joined operations from direct-create receipts; accepted-command and reaction origins are reserved.
`CreateAsync`, accepted-command and reaction keys are unchanged.

**The sealed Allocation.** The seed's ck-2 member `platform.definition-type.allocation` declares its Records type,
`recordTypeId` `platform.allocation`, and its seven `booking-ck-16` members in DES order (ADR-0196 decision 1):
`bookable_id`, `bookable_version_id`, `subject_id`, `window`, `state`, `held_resources` (the one list, at least one) and
`swapped_from_id` (the one optional member), each `text`. `PlatformPackageSeed.AllocationRecordType(...)` builds the
transactional, role-gated Records type from the same declaration, so the type a claim writes and the type the package
seeds cannot drift. The other 33 sealed types are unchanged.

**Reactions.** `RecordWriteOperation.CreateReactionAsync(scope, RecordReactionCreate)` is the React stage's only write. It
creates a new record from a committed event and never amends the event's source record. It runs the direct create's
gate, creation gate, bind, mutate and validate path unchanged, in the event's tenant, and keeps the source
`operation_id`.

- **Identity check.** After the gate decides, the scope's caller must be the event's `Principal`, and
  `RecordReactionCreate.Executor` (optional, null by default) must equal the event's `Executor`: the host passes the
  event's executor back unchanged, never the reacting run's own worker. A reaction to an accepted command's event acts
  for the submitter, with the command's worker as executor; a reaction to a direct write's event acts as its caller,
  with no executor, even when a worker runs the reaction. Both compare ordinally, so a case variant, or an empty string
  for a null executor, is another identity. Any other pair refuses `records.command.binding_mismatch` at bind and
  persists nothing. The row and audit record the worker as `ActorId`, the submitter as `OriginatorId`, and the workflow
  key and version as `DelegatedActor`. Without a source executor the principal remains `ActorId` and the originator is null.
  Delegated actor provenance grants no authority.
- **Key.** The operation key is the scope's tenant, caller and source operation id, with the origin `reaction:`
  followed by these length frames: the `RecordReactionKey` (`WorkflowKey`, `WorkflowVersion`, `TriggerId`), the source
  `EventId`, then the `RecordReactionEffect` parts `InstanceId`, `Iteration` (invariant digits), `Step` and `Purpose`.
  The effect is the run step's `(instance, iteration, step)`, as the Workflow engine's `WorkflowStepKey` holds it
  (`hlp.blocks.workflow` `WorkflowStepKey.cs:10`), plus the purpose that tells one step's effects apart (DES-0019 K10).
  `WorkflowStepKey.Value` joins the three parts with `:` and no framing, so Records frames each part separately. Two
  effects whose joined text matches never share a key.
- **Replay.** A redelivered effect replays its record, and another body for it refuses `records.write.replay_conflict`.
  Each of the following creates its own record: another reaction key, another effect of one run, or another committed
  event that shares the operation id (a direct and an accepted-command create, or a reaction's own output event).
  Direct-create and accepted-command keys are byte-unchanged.
- **Host requirement on T-488/event-trigger-start.** The instance id must be the same on every redelivery of one source
  event to one trigger. Derive it from that event and trigger; never mint it fresh. A fresh instance id is a new effect
  and a second record.
- **Bounds.** No key collision stops a reaction chain. The in-run loop bound is the Workflow engine's `MaxIterations`
  (platform ADR 0135 A0, `WorkflowEngineOptions.cs:4`). Bounding a cascade of reactions across runs belongs to
  T-488/event-trigger-start.

Not built here:

- the host composition that relays committed events to Workflow Event triggers;
- the relay's checkpoint;
- paging.

## Configuration generations (T-459)

`ConfigurationGeneration.Resolve` identifies a complete host-resolved tenant configuration. Pass active package keys, the full transitive package closure (manifest references, all content references and direct dependency keys), one package ownership selection per distinct content key, the platform contract reference, and all applicable policy references. Empty policy is an explicit host resolution, never an inferred default. Public keys and revisions are case-sensitive; digests are lowercase SHA-256. Duplicate identities, unresolved dependencies, unreachable packages and incomplete or invalid ownership refuse admission.

The digest hashes compact UTF-8 JSON with a versioned domain, fixed property order, ordinal-sorted collections, and no trailing newline. The read document exposes the digest, algorithm and canonical reference snapshot. Inputs are copied before hashing. The host remains responsible for authenticating the caller, authorizing tenant reads, verifying the referenced released content and obtaining one complete effective snapshot. This producer cannot discover omitted active roots or policies from host input, and a digest is not proof of authority or release status. Secret content never belongs in this reference-only DTO.

`ConfigurationGenerationDetail.Definition` ships in ck-7 as `configurationGenerationDetail`; `Bind(generation)` returns the matching public field values. Both runtime lanes consume this definition with host read-only mode enabled. The pinned neutral fixture and both renderer tests distinguish the complete generation digest from constituent package versions. This slice does not install packages, switch effective pointers, implement API routes, or mount app pages.

## Prepared activation contracts (T-460)

Resolve the baseline and candidate through `ConfigurationGeneration.Resolve`, then call
`ConfigurationPreparation.Prepare` with the expected baseline digest and a trusted host projection
validator. It receives those same immutable generations. It must build an isolated immutable
projection and validate every applicable content kind, platform contract, policy, destination data
shape and pinned instance. An empty finding list means explicitly checked and compatible. Missing
validation, incomplete projection references and named projection or compatibility findings refuse;
unknown compatibility must produce a finding. No prepared token is returned on refusal or interruption.
The prepared token binds the baseline, candidate, projection reference and canonical ownership choices.
Preparation neither authorizes activation nor changes the effective generation.

`ConfigurationActivationRequest` adds the server-derived acting principal and evidence intent identity
and reason to that token. `DecideCompareAndSwap` asks the host's live Access callback to authorize that exact request, then compares the complete current baseline again and refuses staleness without retrying. A refused caller gets `configuration-authority-refused` whatever the current generation's state, so it cannot learn whether its baseline is stale (T-1046).
The returned decision binds the request and retained Access decision identity. No independent ownership
list or workflow approval can substitute for those inputs. Host-provided projection validation and
Access callbacks are trusted adapters, not client-supplied assertions.

The API implements `IConfigurationActivationTarget.CompareAndSwapAsync`. Within its transaction it
must verify projection availability and integrity, fence destination compatibility, read the complete
current generation, resolve authority, and atomically commit ownership, the effective pointer, the
Access decision reference and reconstructable evidence intent. The evidence intent identity is scoped
to the tenant and binds the entire decision. The host must refuse reuse with different inputs and use
the committed intent to recover an interrupted acknowledgement. Evidence publication follows through
the committed outbox. Reads and writes pin one generation for their entire unit of work.

A successful pure decision is permission to commit. Only the host's post-commit
`ConfigurationActivationOutcome.ConfirmCommitted` attestation produces an effective result.
`Refused` retains the current effective generation, including when a prepared projection disappears
or destination compatibility changes at the switch. Exceptions propagate without manufacturing an
outcome. A lost commit acknowledgement is indeterminate and requires recovery; it must never be
reported as a refusal or blindly retried. The platform does not implement that durable transaction,
recovery storage, outbox publisher, transport, installation or app pages.

ck-7 exports `configurationActivationDetail` and `configurationActivationStatuses`, the single Form
and released/preparing/refused/effective vocabulary. `ConfigurationActivationDetail` derives read-only
bindings from preparation or the host-confirmed outcome. Even successful preparation displays
Preparing; a refusal cannot be confirmed as committed or bound as Effective. Baseline observations
are point-in-time snapshots: the host refreshes them for current reads. The host verifies release
authenticity before using the Released binding. Both SchemaForm lanes render the same exported Form
against `conformance/hlp.blocks.builder-definitions/activation.json`, and producer tests check every
fixture value. Contract interruption tests cover preparation and switch decisions, not API crash
recovery or durable atomicity.

## Proposed change, Saved version and Released package (T-461)

`ConfigurationProposal` is the propose, save and release half of the governed loop, and it is pure:
the host owns every store. `Start` records the exact effective generation as the proposed change's
baseline. `Autosave` replaces only the named definition's body and preserves the rest of the working
set; an unparseable body refuses rather than being repaired. `WorkingDigest` identifies the exact
state now being edited, and it moves on every edit — that movement is what makes a **Saved version**
and a recorded check distinguishable from the state now in front of the author.

`Save` freezes the working edits into an immutable checkpoint with a required author, a required
rationale and an admitted instant. Its frozen edit list cannot be written through, and a later
autosave leaves it untouched. `ProposedChangeCheck` binds one working digest; the verification engine
and receipt content are the verification slice's, and this producer owns only the binding and its
invalidation through `IsCurrent`.

`ProposedDefinitionEdit` carries the **transport content kind** its definition is, stated by whoever
authored the edit (T-667). That is the whole of the definition-key to content-kind mapping: it is
stated once, per edit, in the block that owns definitions, and a consumer turning a released package
into an installable artifact reads the kind rather than deriving it from the definition key. A
host-side key-to-kind table would be a second place that has to know the set of kinds, so this block
validates only that a kind was stated and deliberately does not enumerate them — a name the transport
does not define is that consumer's named refusal. The stated kind is part of the working digest, so
restating a definition under another kind is an edit like any other and invalidates an earlier check.

`Release` exports exactly the named saved version as one provider-neutral document through the
existing `PlatformPackageExporter`: closure, manifest and digest, validated as replayable before it
is exported. Its own package record carries the baseline generation, the saved version digest and
ordinal, the author, the rationale and the check receipt, so a reader of the bytes alone can tell
what the package was proposed against. `ReleasedPackage.Digest` is the SHA-256 of those exact bytes,
so the digest shown to the author cannot drift from the artifact it names. Release refuses
`configuration-check-invalidated` when the proposed change moved after the check, and
`configuration-baseline-stale`, naming both generations, when the effective generation moved under
the author, and `configuration-check-required` when no check was recorded at all, so a host never
has to author a release rule of its own. **The platform signs nothing**: transport, signing and installation are the api's, per
ADR 0097 decision 6.

The released document's `closure.dependencies` is the package's real closure (DES-0029 ck-2): every package its edits reference, the baseline owner of each edited definition and the package each edit names, except the released package itself, each once as `{key, version}` in ordinal key order and pinned at the revision the baseline generation resolved. The pin is a minimum-inclusive floor, and the closure resolves under `Harborline.Kernel.Core.KernelPackageClosure`. A referenced package the baseline does not resolve has no pin, so Release refuses `configuration-release-dependency-unpinned` naming it rather than dropping the dependency. `PlatformPackageManifest` takes the closure as `PlatformPackageDependency` values and refuses a blank key or version, its own key and a repeated key.

A definition can also name packages in its own envelope (records-ck-41, ADR-0006): Codec-recognized Rule sources, including stored bodies with shared identity metadata omitted, use bare package strings; Layout uses objects whose `capability` is the bare package ID, and Records uses `pack-key@interfaceVersion` objects. Each joins the closure at the baseline's pin like any other referenced package, and refuses `configuration-release-dependency-unpinned` the same way when the baseline does not resolve it. Bare IDs are preserved exactly; no interface version or package revision is inferred from them. Layout's sealed `platform.layout` requirement is a platform capability and adds no package dependency. Non-package Records requirement objects and malformed requirement shapes are ignored, as is an `exposes` member of any other shape. The released document lists only the package's own definitions whose envelopes declare a positive integer `exposes.interface_version` as `exposes`, with that version as `interfaceVersion` (ADR-0028), the names the api manifest already reads. For an existing definition, the complete baseline's canonical ownership selection takes precedence over the edit's stated package; a new key absent from that baseline uses the edit's stated owner. Key prefixes confer no ownership. Foreign narrowing retains its authored body and exact dependency pins, but its exposure declaration contributes neither a manifest key nor an interface version. A package has one interface version, so owned definitions exposed at different ones refuse `configuration-release-interface-ambiguous`. A release exposing nothing writes neither member. The transport carries the baseline digest and each edit's stated package, without an authenticated ownership map; the host supplies the verified effective baseline and the installer must still check installed ownership before export or write. `PlatformPackageManifest` takes the exposure as a `PlatformPackageExposure` and refuses an interface version below 1 and an empty, blank or repeated definition key.

Goal 3 P1 (Option A, approved 2026-10-12; DES-0015 records-ck-40, records-ck-41) adds a `Release` overload that takes a host published-revision resolver (`Func<string, DefinitionRevision?>`). It asks the host only for the package's own exposed definitions, in ordinal key order, and binds each to the exact published revision whose body it is: the revision must be `Published` in the proposal's tenant, of kind `Records`, hold the edit's `BodyJson` byte for byte (ordinal), be catalogued under the top-level `record_type_id` string that body names (its `Document.Key.DefinitionId`, ordinal; review #282 identity), and name the released package key as its envelope `package_id`, which is what a consumer's pin names. Otherwise the release refuses `configuration-release-exposure-unpublished` (no revision, not `Published`, another tenant's, a body naming no `record_type_id` string, or a revision catalogued under another id), `configuration-release-exposure-not-records`, `configuration-release-exposure-body-mismatch` or `configuration-release-exposure-package-mismatch`, naming the definition key, rather than exposing the definition unbound. Records admission makes a Record Type's body id its catalogue key, so a revision passing every check is the definition its own body names; a revision of another definition with a byte-equal body refuses. The exposed key is the baseline-closure name, not a catalogue key, and the block derives no catalogue id from it: mapping the key to the definition it names stays the resolver's (host) duty. Under the Class hold an exposed Class is not a Record Type: it refuses `configuration-release-exposure-not-records`, so a package that exposes a Class cannot be released bound until a Class content kind exists. A bound release writes `exposedDefinitions` right after `interfaceVersion`: one `{definitionKey, version, digest}` per exposed key in ordinal key order, where `version` is the revision's catalogue `Document.Version` and `digest` is `CatalogueFieldSource.DigestOf` of it, the `sha256:` store digest of the stored bytes. These are the facts a consumer's pin carries and the Records install gate compares (`PinnedExposure`). They are never the package revision, a content id or a body member, and the digest is never recomputed from the re-serialized body the definition item carries. An edited definition that is not exposed is never resolved and may still be an unpublished working body. A release exposing nothing asks for nothing and exports the same bytes as the overload without a resolver. That overload binds nothing and is unchanged, so its exposure names keys and an interface version only, and a consumer pin to it refuses `records.reference.closure_missing` at install. `PlatformPackageExposure.ExposedDefinitions` defaults to empty, and an empty list writes no member, so every existing export, including the released platform package 1.0.0, keeps its bytes (K6). `PlatformPackageManifest` refuses `platform-package-exposure-malformed` for an entry naming a key the exposure does not, a repeated key, a blank version, or a digest other than `sha256:` and 64 lowercase hex digits.

ck-7 exports `configurationProposalDetail` and `configurationProposalStatuses`, one released Form and
the domain-facing **Proposed change**, **Saved version** and **Released package** vocabulary. Both
SchemaForm lanes render that exported Form over one shared fixture,
`conformance/hlp.blocks.builder-definitions/proposal.json`, which is the single Records-and-Forms
example — adding a purchase-order number to the invoice Record type and showing it on the invoice
Form — completed identically in React and Blazor rather than twice in two similar shapes. This slice
adds no API route, no signing, no installation, no persistence and no app page.

## Declarative verification: suite, catalogue and receipt (T-463)

`VerificationSuite` is the declarative half of domain verification, and it is pure: the platform
executes nothing. A **fixture** is a controlled starting world — instant, time zone, locale,
identifier seed, collection ordering, actor, the grants that actor actually holds, every registered
port with the deterministic simulator standing in for it, and the seed facts. None of those are
defaulted; a blank one refuses `verification-fixture-input-required`, because a result that depended
on an undeclared input would be coincidental. An **invariant** is one fixture, one action and one
set of assertions. A **parameterized claim** is the same assertions repeated once per examples row,
with the row identity carried into the result so a failure names the row.

`VerificationCatalog` is the closed action and predicate catalogue, and closing it is what keeps the
format declarative. A case can only *name* an action and a predicate, so there is nowhere for a
script, an expression language, a network address or an LLM prompt to go. Each predicate reads one
observation channel and compares it with an expected value of one declared kind. The catalogue has
its own versioned reference, and a receipt must carry it.

**A check containing no meaningful assertion cannot pass**, and that is enforced twice, structurally.
An assertion is *meaningful* when it can fail: it names a registered predicate, it carries an
expected value that is well typed for that predicate's declared kind, and it reads a channel the
case's own action produces. `Declare` refuses anything else by name — `verification-assertion-required`
for a case that asserts nothing, `verification-predicate-unknown`, `verification-expected-invalid`,
`verification-observation-unavailable`, `verification-input-unbound` for a case whose action
parameter is unbound, and `verification-expected-invalid` for an examples row that states no
expectation. `Parse` re-admits a document through `Declare`, so a suite arriving over the wire
cannot carry a case that authoring would have refused; it also refuses a document written against
another catalogue rather than re-deriving its meaning under this one, reads only string members so a
malformed document reaches a named refusal rather than an exception, and treats an instant that does
not parse as an undeclared instant. The second gate is in the result:
`VerificationCaseOutcome.Status` is *derived* from the observations, and there is no constructor,
factory or setter anywhere that produces `Passed` without a matched observation. Nothing observed is
`Vacuous`; `Unsupported` and `Blocked` are results, not skips; and a receipt whose outcomes are not
all `Passed` is not a passing run.

`VerificationReceipt.Mint` produces one immutable receipt or refuses by name. It binds the tenant,
the exact candidate generation, the baseline it was prepared over, the suite reference, one
reference per fixture — derived by the suite itself, not supplied — and every engine identity
including the catalogue. It must answer every declared case and every declared examples row exactly
once, and an outcome that observed anything must have observed every assertion its case declares —
so a run cannot be made green by dropping a case, nor by dropping the one assertion it would have
failed. Observing nothing at all stays legal and stays `Vacuous`. Engine identities are deduplicated
and fully ordered, so the digest depends on the engine set rather than on how the caller assembled
the list, and a list repeating the catalogue is not a second engine. `ReceiptId` is what `ProposedChangeCheck`
binds, which is the seam [[T-461]] left for this slice. `Digest` is the SHA-256 of the canonical
receipt document, so the receipt is replayable rather than a colour.

ck-7 exports `verificationRunDetail`, `verificationRunStatuses` and `verificationCatalogue`, one
released Form and the **Passed**, **Failed**, **Nothing was checked**, **Not supported** and
**Blocked** vocabulary. Both SchemaForm lanes render that exported Form over one shared fixture,
`conformance/hlp.blocks.builder-definitions/verification.json` — the single Records-and-Rules
example, an invoice whose total is a business rule and whose approved status is an authorization
rule — with the canonical suite document both app lanes author and run, the refusal an empty case
earns, and three runs: clean, one business-rule defect and one authorization defect, each failing
its own claim and not the other.

**This slice adds no execution.** Isolated execution through the production interpreters, the
ephemeral tenant context, receipt persistence and transport are the api's, per R-0091's authority
table and ADR 0096 decision 3, under which producers are built in the platform and the api consumes
the released feed; the app pages are the app's.

`IDefinitionKeyAuthority` remains intentionally unimplemented until allocation authority is ruled. This package owns no API transport, signing, installation, Pilot bridge, or UI renderer.
## Released Layout registers

`LayoutFieldControlRegistry.Released` exposes the existing `text` and `currency` controls from
metadata embedded in this library. The first bounded release carries these two controls; other
schema-form hints do not become authored Layout controls merely because a lane can render them.
Text takes no parameters. Currency accepts `decimals` (integer), `currencyCode` (string), `min`
and `max` (number); other names, including `precision`, refuse at admission. The ids and parameter
names are checked against both schema-form lane implementations.

`LayoutValidationRuleRegistry.Released` is empty while the installed Rules catalogue supplies no
published Validate-action rules. A host can construct a register from its admitted closure using
the existing constructor. The release invents no named rule for capture's `required` property.
Hosts supply these registers to the existing `LayoutHostRegisters` seam; API adoption is T-1013.

## Durable Records write store

`FileJournalRecordWriteStore` implements the prepared transaction port, receipt reader and committed
record read port over the same journal. It is composed into no host. Its source writes the record,
operation identity, receipt and opaque audit evidence into a completed temporary file, flushes and
validates that entire candidate, then replaces the journal. The writer gate is process-wide across
instances and paths; it supplies no cross-process exclusion. Native qualification remains owed.

`records-write-file-journal/2` retains a contiguous prefix of raw legacy `/1` entries and appends
bound `/2` entries. The first temporal Created converts `/1` or `/2` directly to
`records-write-file-journal/3`, retaining the raw legacy prefix and bound entries and appending
`temporal/3` entries. Ordinary and accepted Created writes on `/3` preserve that format and every
existing temporal span before appending an unchanged bound entry. Open, read, replay and conflict
do not convert; only a new Created atomically converts and appends. Whole-journal validation checks
the versioned eight-field binding and all seven receipt fields, and refuses corruption anywhere
without a `/1` fallback. Legacy provenance and raw spans remain legacy. The binding hash supplies
integrity evidence, not authentication or valid-downgrade detection.

The first successful host-provisioned create writes the pre-release
`records-write-file-journal/4` envelope. It appends the row, identity binding, audit and receipt in
the same replacement and retains the raw legacy, bound and temporal entry spans from /1, /2 or /3.
Legacy entries retain their original provenance. Subsequent ordinary, accepted and temporal commits
preserve /4 and its host identity bindings. A pre-replacement failure leaves the journal bytes intact.
After replacement, a retry with the matching authoritative identity returns the original receipt values.
This pre-release format adds coverage for existing source fixtures. There are no released journals
or deployed data requiring a migration or older-binary interoperability qualification for /4.

Current, effective, history and amendment-target reads share the existing async 16 MiB bound;
constructor, receipt and commit loads of existing state remain uncapped. A completed candidate
containing a host-provisioned row must pass the same bounded read before it can replace the current
journal, including when a later ordinary or temporal write appends to it. Even target metadata can refuse an oversized
journal before authorization or replay. Legacy `/1` retains JSON depth 64. Formats `/2` through `/4` allow 65 for
the retained legacy wrapper, and the writer validates its complete temporary output before replacement. Cancellation and I/O errors keep their distinct
behavior. These source limits and replacement behavior require qualification on the final head.

A bound row's nullable init-only `PublicationVersionId` identifies its exact immutable Published
revision. Current read resolves that identity, verifies tenant/type, label, exact body digest and
stored schema, and preserves the stored opaque schema id. Warm and cold schema binding register
current first, try legacy only after a successful nonmatch, and stop on match, failure or
cancellation; at most two registrations are permitted. A legacy row retains its exact version
lookup and identical-body identity limitation. No current-head fallback is supplied.

Before first `/2` write, stop and drain all `/1` writers and fence their restart sources. Before
first `/3` write, do the same for every writer unable to preserve `/3`, including a `/2` writer
loaded before conversion. A newly opened old reader's refusal does not prove that exclusion. Preserve
a read-only backup/hash and stray temporary files, use one qualified writer, and verify the complete
converted prefix, original receipts, exact replay and later ordinary preservation before reopening
traffic. Restoring `/1` or `/2` requires explicit reconciliation of newer events and operation
identities. This source contract grants no operational cutover or host enablement.

Ordinary retry settles from the committed operation receipt. The replacement has no Unix
parent-directory fsync or Windows write-through, so it supplies no power-loss durability guarantee.
A missing directory reads as empty and commit recreates it, retaining the existing behavior and
owner/T619 boundary. External Windows handles can refuse replacement. Cross-process races and
production-adapter durability remain separate qualification and T619 work.

## Opt-in temporal Records library (T-617, unqualified)

`RecordWriteOperation.CreateEffectiveAsync` creates a new logical record with an explicit
`EffectiveFrom` and nullable exclusive `EffectiveTo`; `AmendAsync` appends an immutable revision
with a required reason and exact `RecordTemporalBasis` revision/hash. No existing row is retrofitted.
The half-open UTC interval requires an end later than its start. Later causal revisions overlay
that interval and retain unaffected segments and gaps; history follows causal revision order,
not authority time. The amendment basis is the latest causal head, which can differ from the
revision selected by an effective-time read. A stale basis returns `BasisMismatch` without writing.

The explicit constructor takes temporal prepared, receipt and read ports on the same object as
the ordinary ports. Existing composition returns `TemporalStoreUnavailable` for temporal writes.
A new Created requires an explicitly configured journal authority clock; an exact accepted retry
can replay without a fresh stamp. `AuthorityRecordedAt` is sampled inside the commit critical
section after replay and CAS, and differs from the unchanged gate-act `Receipt.RecordedAt`.
The caller supplies every interval/AsOf value; this library supplies no request-JSON adapter.

Detach the supplied body before awaiting the current `records:write` gate; validate that snapshot
only after the gate allows. A gate denial wins over request-shape refusals for the operation id,
interval, predecessor, reason, version and body/encoding. The gate decides a create on the requested
Record Type and an amend on an untyped request naming only the record id, before any journal read.
After authorization, amendment uses bounded same-journal target metadata to resolve its Record Type.
Only after current access may an exact operation-key/intent retry return its original detached receipt, without rechecking
publication, temporal policy, basis or head. Unsupported receipts and conflicting intents retain
the existing refusal codes. A genuinely new write selects one admitted immutable publication,
requires the explicit temporal policy and validates existing schema/field/domain constraints;
creation additionally checks the bound creation policy during bind. The prepared transaction stages the row, operation,
receipt and audit together. Locked replay precedes exact-head CAS and clock allocation; complete
finished-output validation precedes one atomic replacement. Refusal publishes no partial event,
audit or stamp; registry side effects can remain. No sidecar journal or post-commit audit is added.

`RecordReadOperation.ReadAsync` selects the effective revision at its single sampled current
instant on a temporal-capable store; an old-only store retains its old `FindAsync` path.
`ReadAtAsync` uses the supplied AsOf for selection and a separately sampled current instant for
access. `ReadHistoryAsync` authorizes every causal revision at one current act instant and returns
all detached results or no bodies, prefix or count. Each selected row binds its own exact immutable
publication and current-first stored-schema sequence. No historical grant is reconstructed.
Explicit temporal reads distinguish `NoEffectiveRevision` and `UnsupportedLegacyBasis`; the old
current read retains its public miss semantics. Direct untimed journal `FindAsync` on a temporal
identity requires an explicit authority clock; effective/history reads need no implicit clock.

Interface revision 46 adds hidden-reference-target redaction. Every one of those reads redacts a reference value whose target the reader may not read now (records-eng-35, ADR-0207 decisions 7 and 8). Each distinct target is looked up once, at the revision the same read selects (current effective for `ReadAsync` and `ReadHistoryAsync`, `AsOf` for `ReadAtAsync`), and asked about once through `records:read` at the read's current instant: `AsOf` picks the revision, never the grants. A hidden cardinality-one value is omitted, a many value keeps only readable targets in stored order, and a Structured List row whose reference part is hidden is dropped whole. Per T-617/hidden-reference-target, an array emptied by redaction is omitted like a never-set field regardless of requiredness; an array stored empty remains unchanged. When the published schema requires a value, omission remains the accepted disclosure that a target is hidden. A missing target, one the read cannot serve, a type mismatch and any target-side fault redact the same way, so hidden and absent are byte-identical; none throws or refuses the read. Where the published schema requires a value, omission still shows that some target is hidden, never which. The returned `Decision`, refusal, miss and `schema_unknown` stay the referring record's. A reader who may read every target gets the stored bytes; otherwise the redacted body is re-serialized in stored member order. An editor must not send a redacted body back as a whole-record amend. Each distinct target costs one store lookup and one gate question; an allowed target also costs one publication resolution, without per-type memoization, and up to two schema registrations. A target allowed by the gate whose publication cannot be served is redacted for permitted readers too. On the file journal each lookup loads the journal and takes its mutation lock. A many-valued reference has no item bound, so a writer can make a read cost N lookups once a host enables it; a batch target-lookup port is the upgrade path when that cost matters. A temporal result's `BindingHash` still commits to the unredacted stored body mixed with writer-side audit inputs a reader does not hold, so a reader can neither recompute it nor check a redacted body against it.

All current/effective/history/target, constructor, receipt and commit routes validate the whole
local journal before returning data. Missing owned members, malformed unrelated entries and broken
receipt/binding/chain evidence refuse as existing journal corruption; dependency, I/O and
cancellation exceptions retain their classes. Binding hashes are integrity evidence, not authority.
The existing test controls, fault distinctions and old-writer fencing require final-head proof.
This is an additive producer library, with no host enablement/cutover, accepted-command or Forms
temporal adoption, broad queries/paging, historical grants, retention/legal hold, offline policy,
cross-process/power-loss durability or full T-617/M11 qualification. T-616 literal defaults remain
outside this implementation slice.

`DefinitionKind.RecordSets` (17) reserves a distinct namespace for record sets. The in-memory store requires both a catalogue admission and dependency derivation when admitting it. RecordSetPinResolver resolves an exact published version and checks its body digest; it never resolves a head.
`RecordSetPinResolver` compares the consumer package id to the published body packageId using ordinal equality with null treated as empty, refusing `record_set.cross_package_pin` when they differ.

`InMemoryVersionedDefinitionStore.SelectPublishedHead` applies the store semantic-version head rule to a supplied closure.

The published-head selector and version validation use the same semantic-version grammar as the store.

Interface revision 47 adds an optional activation receipt to schema-version 2 install receipts. A catalogue constructed with a caller-supplied tenant and operation identity records the closure digest in the apply that commits. Existing constructors supply neither value and emit no activation receipt. The caller supplies both identities; this module chooses no default tenant.
