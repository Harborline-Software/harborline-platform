# Harborline.Blocks.EntityViews

The .NET entity-view substrate for Harborline's entity list/detail, containment tree,
condition history, submissions, form bindings, and navigation targets.

It provides:

- **Wire records** matching the Harborline App entity-view payloads, including string timestamps.
- **Ports** for entity reads, previewed writes, condition history, submissions, and form bindings.
- **Renderer-safe helpers** that resolve breadcrumbs without exposing raw entity IDs.
- **Deterministic memory storage** for tests and local composition.
- **Development preview** carrying the pinned Harborline House seed and refusing Production use.

The package owns no HTTP routes, EF persistence, host composition, or renderer. It references only
the frozen identities/forms contracts and is not authorized for public distribution.

## Authored and bound views

The package also owns the platform definition and execution seams for authored views:

- `ViewDefinitionAuthoring` admits typed drafts against the same kind, record-shape, expression,
  measure, widget, action, and transition registries used by runtime composition.
- `ViewKindRegistry.Platform` supplies the production registry for the canonical `layout.table`
  identity; hosts may compose another immutable registry from additional Layout descriptors.
- `IViewDefinitionCatalogue` keeps immutable definition-and-binding snapshots at append-only coordinates;
  publishing selects the highest semantic-version head, while restore creates a new draft.
  `ViewDefinitionCatalogue` binds it to the shared definition store as `DefinitionKind.Views`; the host registers
  `ViewDefinitionCatalogue.Admission(registers)` and `ViewDefinitionCatalogue.Dependencies(registers)` over the same
  `ViewAdmissionRegisters`, so admission is structural on every draft save and publish (DES-0017 `views-eng-16`). The
  derivation reads the Record Type head current at each commit and checks every shape role against the kind revision its
  field pins, through `ViewBindingCompatibility.KindOf` and the admitted `FieldKinds` (T-1177).
- `ViewDefinitionPackExporter` exports published system/public definitions with their authored
  bindings and excludes personal definitions.
- `ViewQueryRuntime` checks view-open authority and record shape before data access, then applies
  the Access predicate before authored filters, sorting, grouping, paging, counts, or measures.
- Measures see only current authorized rows and an injected `TimeProvider` instant. Results are
  transient and carry rows, totals, groups, measures, row-action authority, and evaluation time.

Hosts provide persistence, Access policy, record rows, measure implementations, and registries.
Layout owns renderers; this module retains the binding contracts and registered view kinds.

`RecordSetDefinition` and `RecordSetDefinitionJson` describe a record set wire. RecordSetDefinitionCatalogue wraps the shared store. Its admission accepts a published Record Type or exact Trait source and an optional Rules filter bound through the supplied pinned closure. Record Type projection and order fields are checked against the published head. Concrete Record Type traversals check declared references and backward targets. Trait slot projection and ordering use the exact published Trait revision. Qualified Trait member fields require exact Trait membership and a published member field. Trait-source backward traversal accepts references to an exact Trait member; Trait-target references and Trait-slot forward traversal remain refused. Optional positive result limits and sort-override permission are retained in the published body; absent override permission is denied. RecordSetResolver resolves a typed published definition only through an exact version-and-digest pin. RecordSetInstallAdmission checks shipped bodies and pins against the supplied closure without writes.
`RecordSetDefinitionExporter` copies published bodies in id and version order with their exact pins for install admission.

`RecordSetDefinition.PackageId` is optional, caller-authored with the body and covered by its digest. Install admission currently receives no pack identity.

The record-set wire rejects case variants, duplicate members, null collection elements and numeric strings. The consumer resolves an effective non-nullable override permission. Install reports the affected pin or shipped entry and rejects conflicting duplicate identities. Publication requires its version label and id to match.

Install admission reports malformed referenced Record Type and Trait shapes needed for record-set checks, and null closure bodies, as targeted refusals; identical shipped entries count as one. Sort direction values use exact casing.
