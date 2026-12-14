# Measuring and estimating — incomplete definition work

This directory is **not an installable package export**. T-1300/package-record-kinds
cannot meet all of its acceptance requirements through the existing admissions at
platform base `660c0b379f948f82822b36d0fb067e8166bbb396` within its allowed paths.
The draft must remain unaccepted. No package version, signature, release, tenant
configuration, grant, assembly data, catalogue data or prices are supplied here.

Authority: [the slice at Control d974d3d3](https://github.com/Harborline-Software/harborline-control/blob/d974d3d3caaf5d855e1bd61726772d6ccad79b53/tickets/T-1300-no-trade-package-measures-and-estimates-so-each-trade-would-need-its-own-estimating-package/slices/package-record-kinds.md).

## Retained fragments

- `site-measurement.record-type.json` declares a title, site and bounded take-off
  lines. Each line has the existing structured-list row identity, what was
  measured, an exact decimal quantity and a declared unit choice. The finite
  numeric facets and 1,000-line bound are explicit authoring choices, not defaults
  prescribed by the slice. Unit values are neutral codes; no unit parser is used.
- `new-site-measurement.form-fragment.json` retains the intended three questions.
  It is deliberately a fragment: it carries neither an invented scalar binding
  for the line list nor a tenant's submit authority. Its full question set fails
  the existing Forms authoring publisher at `/take_off_lines`.
- `site-measurements.view-draft.json` uses the native Views draft wire and existing
  `layout.table` kind. It lists title and site and passes native Views admission
  against the measurement fragment. This does not establish API export/install
  compatibility. The `conformance` tenant coordinate is synthetic admission context,
  not a tenant configuration record or an install target.

## Remaining four-kind outcome

| Kind | Required definition | Remaining |
| --- | --- | --- |
| Site measurement | Take-off lines with subject, quantity and declared unit | Native record/list fragments retained; full New form blocked |
| Assembly | Components with quantity/unit, exact Money unit cost, supplier item reference and waste factor | Money and composite/reference form admission unavailable |
| Supplier catalogue item | Supplier, item, declared unit and exact Money price with currency | Money unavailable; no price or item instances may ship |
| Estimate | Lines linking a measured line to an assembly | Needs declared reference questions; a parent reference plus arbitrary row-id text would not prove a valid measured-line link |

There are **not** four completed record types, four admitted New forms or four
admitted views. Creating a nominal export would conceal the gaps below.

## Existing admissions that prevent completion

1. **Exact Money with currency (acceptance 2).**
   `projections/dotnet/contracts/hlp.contracts.identities/Fields/FieldDefinitions.cs`
   restricts `FieldScalarValueShape` to Text, Boolean, Integer, Number and
   ContentReference. `foundation/hlp.foundation.field-runtime/FieldKindRuntime.cs`
   binds these shapes; `FieldKindLimits.cs` admits numeric/text facets only.
   An admitted Text name accepts non-decimal strings, while `currency` and
   `pattern` parameters are refused as `field.kind_parameter_unknown`. A Number
   rejects an exact-decimal string as `field.value_type_mismatch`. The existing
   Rules `MoneyDecimal` arithmetic and EntityViews `MoneyWire` transport model
   are not Records field admissions. Registering an arbitrary Text/Number name
   as Money would not supply currency or the missing value validation.

2. **Composite and reference questions (acceptances 1 and 5).**
   `foundation/hlp.foundation.forms-engine/IFormFieldBindingSource.cs` exposes a
   map of `FieldBindingDefinition`, each a scalar kind plus constraints.
   Records `FieldDefinition` separately represents `StructuredList` and
   `Reference`; neither can be carried in that map. `FormFieldBinding.ResolveAsync`
   requires every overlay question to resolve in the map. The real
   `FormDefinitionAuthoringPublisher.RegisterAndPublishAsync` refuses the retained
   New form with `field.binding_unresolved` at `/take_off_lines`, before persistence.
   Omitting the question or replacing it with text would weaken the requirement.

3. **API transport is a separate, unproved boundary.**
   The inspected API checkout at `81bceb754f6e2b83dd04520998796f5e128c8415`
   routes Records-shaped `AssetTypeDefinition` bodies
   through `packages/foundation-packs/Install/Compatibility/RecordsInstallClosureGate.cs`
   into the native Records gate. Its host's `PackFormDefinitionContent` consumes
   `SaveFormDefinitionRequest`, and `HostViewKindDescriptorRegistry` consumes the
   API's `entityType`/`fields` view grammar, rather than the native Views draft
   retained here. No API install was attempted. Native admission of a fragment
   is not evidence of installing an unchanged signed/released package.

The first two fixes require producer contracts/implementations outside both
authorized directories. They need separately authorized work and review; this
slice must not widen validators or create pack-local substitute runtimes.
The estimate's measured-row reference must also be agreed against the actual
reference contract before implementing it.

4. **Required test registration is also outside the allowed paths.**
   The scoped test project runs explicitly, but `node tooling/stryker.mjs check`
   refuses it because it has neither a config nor a registered exclusion.
   `tooling/stryker-exclusions.json` (if an integration-probe exclusion is agreed),
   or a measured configuration plus `tooling/stryker-baselines.json`, and the
   native runner/solution registration all require separately authorized edits.
   No gate configuration was changed to hide this failure.

## Reproduction

See [the focused conformance probes](../../../conformance/packs/measuring-and-estimating/README.md).
They call production Records, Forms and Views admissions, with positive controls
and negative cases. Passing probes establish the supported fragments and the
current blockers; they do not establish slice acceptance or a merge gate.
