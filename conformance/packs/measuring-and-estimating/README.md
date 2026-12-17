# Admission feasibility probes

Run from the repository root with the exact SDK in `global.json` (11.0.100):

```sh
dotnet test conformance/packs/measuring-and-estimating/AdmissionProbes.csproj \
  --logger 'trx;LogFileName=admission-probes.trx' \
  --results-directory /tmp/t1300-results
```

The project uses centrally pinned test dependencies and source project references.
It does not install the API, publish a package, or change any validator. It is
invoked explicitly: registering a new project in `tooling/run-native.mjs` and
`Harborline.Platform.slnx` would change paths outside this slice's touches.

The tests exercise these existing entry points:

| Path | Positive evidence | Negative evidence |
| --- | --- | --- |
| `RecordTypeDefinitionStore.AdmitInstallAsync` | The retained measurement definition passes Install admission | A line list with a conflicting scalar binding is refused |
| `RecordTypeSchemaCompiler.CompileAsync`, `InMemorySchemaRegistry.ValidateAsync` and `ValueDomainRuntime` | A quantity with unit `m2` validates | The schema refuses excessive fractional precision; the shared domain runtime refuses an unlisted unit (membership is not a schema enum) |
| `FormDefinitionAuthoringPublisher.RegisterAndPublishAsync` | A **scalar-only control**, fully wired through policy, field-domain and creation-gate checks, publishes | An unknown question is refused; the full New form and a native typed-reference control are blocked at their composite/reference questions; no refused form is published |
| `ViewDefinitionAdmission.ValidateAsync` | The retained native measurement list draft passes | A column absent from its record is refused |
| `FieldKindRuntime.Bind` / compiled kind `Validate` | The probe exposes that Text alone accepts non-money | Currency and decimal-pattern parameters are refused, and Number refuses an exact-decimal string |

The host ports supply synthetic authenticated context, a powerless role name for
the control form's submit gate, and declarations read from the retained record
fragment. They do not return admission verdicts. The Money candidate name is
registered **only inside its limitation probe**, as Text, to isolate the existing
runtime's capabilities; it is not a released Money kind or a proposed workaround.
No test-only role, synthetic record or price is part of a package artifact.

Oracles are literal requirements from [the pinned slice](https://github.com/Harborline-Software/harborline-control/blob/d974d3d3caaf5d855e1bd61726772d6ccad79b53/tickets/T-1300-no-trade-package-measures-and-estimates-so-each-trade-would-need-its-own-estimating-package/slices/package-record-kinds.md)
and literal refusal codes/pointers from the existing admission contracts at base
`660c0b379f948f82822b36d0fb067e8166bbb396`. Expected outcomes are never copied
from production output. These are feasibility probes, not a package-acceptance
receipt. The remaining outcome and out-of-scope producer changes are recorded in
[the definition directory](../../../_shared/packs/measuring-and-estimating/README.md).

`node tooling/stryker.mjs check` must also be run after staging the project. It
currently fails on this new project's missing config/exclusion. Registering an
integration-probe exclusion or recording a measured baseline requires a change to
the global tooling files outside the slice's touches. No mutation run or full gate
pass is claimed.

## Observed run, 2026-12-14 UTC

Raw outputs are retained in `receipts/`; they are local focused evidence, with no
signature or full-gate standing. `source-sha256.txt` binds the tested JSON, C# and
project files. The TRX contains the actual test identities, outcomes and timestamps.

- [Focused tests](receipts/admission-probes.trx): 12 passed, 0 failed, 0 skipped.
  [Build/test output](receipts/test.log) retains the new project's advisory CA1014
  warning and the test SDK's artifact-directory warning.
- [NuGet audit](receipts/nuget-audit.txt): no vulnerable packages, including
  transitive packages, from the configured NuGet source.
- [pnpm audit](receipts/pnpm-audit.json): all severities zero, using pinned pnpm
  11.1.3. Node was 24.19.0, matching the repository's Node 24 CI line.
- [Preliminary preflight](receipts/preflight.log): passed after fetching main's
  history. The missing Reuse-note advisory was emitted before the PR body update.
- [Stryker configuration check](receipts/stryker-check.log): exit 1, missing
  config/exclusion for this project. No mutation execution was attempted.

The commands used on the Cloud computer were:

```sh
XDG_RUNTIME_DIR=/workspace/.toolchains/runtime \
DOTNET_CLI_HOME=/workspace/.toolchains/dotnet-home \
NUGET_PACKAGES=/workspace/.toolchains/nuget DOTNET_CLI_TELEMETRY_OPTOUT=1 \
/workspace/.toolchains/dotnet/dotnet test \
  conformance/packs/measuring-and-estimating/AdmissionProbes.csproj \
  --no-restore --logger 'trx;LogFileName=admission-probes.trx' \
  --results-directory /tmp/t1300-results -v minimal

# With the same .NET cache/runtime environment:
dotnet list conformance/packs/measuring-and-estimating/AdmissionProbes.csproj \
  package --vulnerable --include-transitive
npm_config_cache=/workspace/.toolchains/npm-cache npx --yes pnpm@11.1.3 audit --json
node tooling/run-pr-preflight.mjs
node tooling/stryker.mjs check
```

The SDK was installed locally at exactly 11.0.100. Its default cache locations
were read-only; the documented CLI/cache/runtime variables placed those caches
inside the workspace. No sandbox escalation or safety-denial retry was used.
