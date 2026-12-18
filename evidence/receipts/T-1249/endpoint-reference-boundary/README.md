# T-1249 endpoint reference boundary receipt

- Tested source commit: `a6a66c91d813039da3d2c42605d1e3bf7aeb4676`
- Tested source tree: `195f3e8e831555a19a82871616143da313f34488`
- Merge base: `9729472f221fece228ceccaeccca9eb218445152`
- Host: Darwin x86_64; Node v24.22.2; .NET SDK 11.0.100. All three validation commands ran on the host lane with the tested source commit as candidate.
- Resolved dependencies: the repository's `node tooling/verify-package-fixtures.mjs --pack-libraries` produced the local feed; `restore.log` records successful `dotnet restore <project> --verbosity quiet` for Forms Engine, Blazor adapter and gallery. `pack-result.json` records the producer’s package versions and hashes. No restore or build was performed by the checker.

| Evidence | Command | Exit and counts |
| --- | --- | --- |
| `focused.tap`, `fixtures/*` | `T1249_RECEIPT_DIR=<scratch>/fixtures node --test --test-reporter tap tooling/tests/endpoint-reference-boundary.test.mjs` | 0; 10 passed, 0 failed, skipped or cancelled. Each fixture's raw checker stdout, stderr and exit status is saved separately. Refusals are expected nonzero checker exits. |
| `inventory.json`, `inventory.stderr` | `node tooling/check-endpoint-reference-boundary.mjs` | 0; five identified roots, 0 production browser applications, 0 endpoint packages, 0 violations and 0 unexamined selected graphs. Additional engine roots are not exhaustively classified. |
| `selftests.json`, `selftests.stderr` | `node tooling/run-tooling-selftests.mjs` | 0; 1,380 passed, 0 failed, skipped or cancelled. The maintained runner supplies `tooling/tests/*.test.mjs` to Node; the named focused file matches that discovery pattern. |
| `catalog.json`, `catalog.stderr` | `node tooling/validate-repository.mjs --allow-stale-gate` | 0. |
| `provenance.log` | `node tooling/refresh-provenance-hashes.mjs --check` | 0; 99 records, 0 stale hashes. |
| `stryker-inventory.log` | `node tooling/strykerjs.mjs check` | 0; inventory check only, not mutation evidence. |

`red-initial.tap` records the initial five fixture failures against the claim tree, identical to merge-base tree `c9f8b758f80196bf51b99ec6ade26463ffd680fd`; the checker was absent. The initial tests were uncommitted and their file hash was not retained. `red-engines.tap` records the later uncommitted catalogue-root test failing before its implementation. Neither red run is a passing receipt.

No scoped mutation score or per-mutant attribution is claimed: `tooling/strykerjs.mjs` excludes repository-root tooling and documents no Node test runner. The actual endpoint package, route mapping, authorization decisions and API composition remain outside this slice. `SHA256SUMS` binds the receipt files other than itself.
