# T-1249 transitive-pinning review proof

Tested staged source tree: `d6dde7169faadcda32e99e1a81ed04135cf439c3`; parent head `276f02ff196ebe64bf206125ef8f25aa5be7d9fa`; Platform base `16a3e7835dd4fbaf5569aa251546714e7be97c27`. The resulting commit adds only this receipt to that tested source tree. The parent receipt remains historical evidence.

On Darwin x86_64 with Node 24.22.2 and .NET SDK 11.0.100, the host-lane focused run `node --test --test-reporter tap tooling/tests/endpoint-reference-boundary.test.mjs` exited 0: 16 passed, 0 failed or skipped. `node tooling/check-endpoint-reference-boundary.mjs` exited 0: five selected roots, zero violations or unexamined selected graphs, zero production browser applications and endpoint packages. Other production engine roots are not exhaustively classified.

`red-pinning.tap` records the pinning-only stale-assets fixture failing against the prior checker; `green-targeted.tap` records that fixture plus stale direct-version, central-range and changed-central-version cases passing after the change. The `fixtures/` files capture each checker invocation's raw output and status.

The checker compares the complete NuGet project restore specification; **no fields are excluded**. Object keys are sorted solely for structural comparison; array order and values remain significant. A restore made with a different packages path is reported unexamined because `restore.packagesPath` is part of the specification and the current evaluation does not establish the identity of the graph resolved under the other path. The gallery's earlier override differed at that field; a fresh restore with its configured path made the complete specifications equal.

`SHA256SUMS` binds every file in this receipt other than itself. Full gate qualification on this revision is pending hosted checks and the merge queue.
