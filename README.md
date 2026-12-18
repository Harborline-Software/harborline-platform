# Harborline Platform

Reusable behavioral contracts for Harborline, the language- and framework-specific implementations of those contracts, and the conformance evidence that checks one against the other.

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![Status: pre-release](https://img.shields.io/badge/status-pre--release-orange)](#harborline-platform)
[![verify](https://github.com/Harborline-Software/harborline-platform/actions/workflows/verify.yml/badge.svg?event=merge_group)](https://github.com/Harborline-Software/harborline-platform/actions/workflows/verify.yml)

> **Status: pre-release.** Harborline is under active development and is not ready for production use. APIs, schemas, storage formats and package names change without notice, and there are no supported installs yet. Source is licensed under [Apache-2.0](LICENSE); see [NOTICE](NOTICE) and the [trademark policy](TRADEMARKS.md).

## What this repository is

Harborline Platform is three things kept side by side:

- **Specifications** that define each module's intended behavior and quality requirements.
- **Implementations** of those specifications for specific languages and frameworks.
- **Conformance evidence**: shared fixtures and checks that assess an implementation against its specification.

A module being specified, catalogued or implemented here does not mean that the Harborline API or App consumes it, that it is permanent, or that it has shipped. Registrations are not readiness.

Harborline is developed across four repositories:

| Repository | Role |
|---|---|
| App | The human UI. |
| API | Governed programmatic access and authoritative execution. |
| **Platform** (this repository) | Reusable contracts and implementations. |
| Toolbox | An optional operator interface. |

This repository is for:

- **Module authors** who write or revise a module specification and its catalog entry.
- **Projection implementers** who build or maintain a language- or framework-specific implementation of a module.
- **Conformance reviewers** who check whether an implementation satisfies its specification.

If you want to use Harborline rather than work on its reusable modules, start with the [Harborline solution overview](https://github.com/Harborline-Software/harborline-app/blob/main/docs/solution-overview.md), which explains the shared product model and who each part of Harborline is for.

## How it fits together

```mermaid
flowchart LR
    spec["Module specification (specs/modules)"] --> modules["Module catalog (catalog/modules)"]
    modules --> projections["Projection catalog (catalog/projections.yaml)"]
    projections --> impl["Implementation (projections/...)"]
    fixtures["Conformance fixtures (conformance)"] --> impl
```

- **Module**: a cohesive capability behind one stable interface.
- **Module specification**: the projection-neutral contract for a module: its interface, quality requirements and related material.
- **Module catalog**: one file per module recording ownership, dependencies, interface and declared projections ([HLP-0009](docs/architecture/decisions/HLP-0009-one-file-per-module-for-catalog-and-provenance.md)).
- **Projection**: a language- or framework-specific realization of a module interface, such as React, Blazor, .NET or TypeScript.
- **Projection catalog**: every registered projection with its location, role and declared status. It records the module catalog as its source.
- **Conformance fixtures**: neutral cases shared across projections. Projection parity means each realization satisfies the same fixtures; matching names alone are not parity.

A module can have several projections, and a projection can live inside another module's directory. UI support behavior may have a .NET implementation without a standalone Blazor component. Directory counts therefore do not measure behavioral coverage.

[CONTEXT.md](CONTEXT.md) is the authority for these and related terms.

## Documentation

| Read this | To answer |
|---|---|
| [PRODUCT.md](PRODUCT.md) | Who uses Platform, and what design principles guide it? |
| [CONTEXT.md](CONTEXT.md) | What do module, interface, projection, seam and related terms mean? |
| [Module specifications](specs/modules/) | What is a module supposed to do, and what quality requirements apply? |
| [Module catalog](catalog/modules/) | Who owns a module, what does it depend on, and which projections does it declare? |
| [Projection catalog](catalog/projections.yaml) | Where does each implementation live, and what status does it declare? |
| [Conformance fixtures](conformance/) | Which shared cases must every projection of a module satisfy? |
| [Architecture decisions](docs/architecture/decisions/) | Why is the repository structured the way it is? |
| [repository.yaml](repository.yaml) | What package identity and distribution decisions apply to this repository? |

## Repository map

| Path | Purpose |
|---|---|
| [`specs/modules/`](specs/modules/) | Module specifications, grouped by module family. |
| [`catalog/`](catalog/) | The module catalog (`modules/`, indexed by `modules.yaml`), the projection catalog (`projections.yaml`) and other registries. |
| [`conformance/`](conformance/) | Per-module conformance fixtures and the runners that apply them. |
| [`projections/dotnet/`](projections/dotnet/) | .NET implementations. |
| [`projections/typescript/`](projections/typescript/) | TypeScript implementations. |
| [`projections/react/`](projections/react/) | React UI implementations. |
| [`projections/blazor/`](projections/blazor/) | Blazor UI implementations. |
| [`projections/shared/`](projections/shared/) | UI projection material shared across frameworks. <!-- TODO: confirm a precise purpose statement for projections/shared/ with its owners. --> |
| [`projections/shared.tests/`](projections/shared.tests/) | Tests for shared projection material. <!-- TODO: confirm a precise purpose statement for projections/shared.tests/ with its owners. --> |
| [`gallery/`](gallery/) | Gallery applications and scenarios that present modules through the React and Blazor projections. See [gallery/README.md](gallery/README.md). |
| [`tests/`](tests/) | Repository-level tests, including Blazor browser tests and package-consumer fixtures. |
| [`_shared/`](_shared/) | JSON definitions and schemas grouped as content kinds, layout, packs and records. <!-- TODO: confirm a precise purpose statement for _shared/ with its owners. --> |
| [`experiments/`](experiments/) | Experimental work. <!-- TODO: confirm the status and purpose of experiments/ with its owners. --> |
| [`eng/`](eng/) | Engineering scripts, such as the boundary check in `verify-boundaries.sh`. |
| [`tooling/`](tooling/) | Repository scripts: validation, gates, generators and reports. [package.json](package.json) maps the npm commands to them. |
| [`docs/`](docs/) | Architecture decisions, recorded evidence, provenance, release and maintenance notes. |
| [`.github/`](.github/) | GitHub workflows and repository automation. |

## Working with the catalogs

Use the catalogs to calculate inventory and coverage for the revision you are reviewing, rather than relying on totals written into documents.

For example, this read-only command reports the number of distinct registered UI modules for each projection:

```sh
npm run report:ui-projections
```

These totals describe registrations, not passing tests or production readiness. Inspect each projection's recorded status and run the relevant checks before making a conformance claim. Package identity and distribution decisions are recorded in [repository.yaml](repository.yaml); consult the applicable release workflow and its evidence before publishing.

## Verify a checkout

### Prerequisites

- **Node.js 24**, the version the CI workflows set up.
- **pnpm**, pinned by the `packageManager` field in [package.json](package.json).
- **.NET SDK**, pinned exactly by [global.json](global.json) (roll-forward is disabled).
- **Docker with a running Linux daemon**, for the tooling self-tests and the positive
  internal-checkout receipt proof. The worker requires a non-root host user and a
  Linux kernel with recursive read-only bind support (5.12 or newer). Tests build
  the repository-pinned worker image; allow the normal pinned toolchain restore.
- **Git Bash on Windows**, for the scripts that run under `bash`.

The [gate implementation](tooling/run-phase-4-gate.mjs) defines any further prerequisites. Consult it when preparing an environment or investigating a failure.

### Provision the tooling scanner

The tooling self-tests (including the full local Phase 4 gate) require
[Syft 1.57.2](https://github.com/anchore/syft/releases/tag/v1.57.2). Install the
pinned executable for your host before running the tests, and set
`HARBORLINE_TEST_SYFT` to its absolute path in the shell running the checks.

For Bash:

```sh
export HARBORLINE_TEST_SYFT=/absolute/path/to/syft
"$HARBORLINE_TEST_SYFT" version -o json
```

For PowerShell:

```powershell
$env:HARBORLINE_TEST_SYFT = 'C:\path\to\syft.exe'
& $env:HARBORLINE_TEST_SYFT version -o json
```

Confirm the reported `version` is `1.57.2`, then run your check. The tests
fail if the executable is missing or the version differs; they do not install it.

### Prepare the app-shell feed on a fresh gate host

Before the gate, build the two pinned public API tarballs once on the host,
outside any Phase 4 worker. From the trusted Platform checkout, replacing the
absolute checkout paths below with your own:

```sh
cd /absolute/path/to/harborline-platform
HARBORLINE_API_REPO=/absolute/path/to/harborline-api node tooling/resolve-appshell-feed.mjs
```

For PowerShell:

```powershell
Set-Location -LiteralPath 'C:\absolute\path\to\harborline-platform'
$env:HARBORLINE_API_REPO = 'C:\absolute\path\to\harborline-api'
node tooling/resolve-appshell-feed.mjs
```

The resolver checks both SHA-256 pins in
[`tooling/appshell-feed-provenance.json`](tooling/appshell-feed-provenance.json)
and caches the matching bytes in `~/.harborline/feed-cache`. If you set
`HARBORLINE_FEED_CACHE` to another absolute directory, use the same setting for
this prerequisite and the gate. The gate verifies both cached tarballs before
starting a worker and prints a checkout-specific build command if either is
missing or mismatched. Workers receive the checked bytes through their existing
owned output handoff; they never build the feed. `/tmp` remains no-execute.

### Full gate

```sh
npm run gate:phase4
```

### Focused checks

Run `npm run` to list the commands available in this checkout. [package.json](package.json) maps each command to its maintained implementation. Common focused checks include:

| Command | Checks |
|---|---|
| `npm run validate` | Repository and catalog policy. |
| `npm run build` | The native build, without running tests. |
| `npm run test:native` | The native test suites. |
| `npm run test:shared` | Shared conformance runners. |
| `npm run test:packages` | Package-consumer fixtures. |
| `npm run test:tooling` | Self-tests for the repository tooling. |
| `npm run test:gallery` | The gallery gate. |

> [!WARNING]
> A passing subset of checks does not establish that the complete gate passed. Choose the checks relevant to your change, and run the full gate before claiming a full pass.

## Community and policy

| Read this | For |
|---|---|
| [CONTRIBUTING.md](CONTRIBUTING.md) | The contribution policy and the change and compatibility requirements for maintainers. |
| [SUPPORT.md](SUPPORT.md) | Usage questions and bug reports. |
| [SECURITY.md](SECURITY.md) | Reporting a suspected vulnerability privately. |
| [LICENSE](LICENSE) and [NOTICE](NOTICE) | The Apache-2.0 license and attribution notices. |
| [TRADEMARKS.md](TRADEMARKS.md) | What you may do with the Harborline name and marks. |
