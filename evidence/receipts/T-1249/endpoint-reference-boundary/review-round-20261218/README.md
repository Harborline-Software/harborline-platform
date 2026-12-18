# T-1249 review-round proof

- Base head: `ddb61a3c376744e98a4424e71a6537410533721c`; Platform main: `16a3e7835dd4fbaf5569aa251546714e7be97c27`.
- Tested staged source tree before adding this receipt: `fdf09064f6960ae59343d2b13b0836e36316a427`. The receipt-only difference between this tree and the resulting commit is under this directory.
- Host: Darwin x86_64; Node 24.22.2; .NET SDK 11.0.100. All proof ran under the host lane. Release configuration is used for MSBuild evaluation, graph generation and the selected restores.
- `red-release-and-empty.tap`: the two new Release and absent-graph tests failed before the corresponding checker changes. `red-version.tap`: the newer, correctly located assets fixture with a stale 1.0.0 request failed before restore-spec comparison.
- `focused.tap`: `node --test --test-reporter tap tooling/tests/endpoint-reference-boundary.test.mjs`, exit 0: 15 passed, none failed or skipped. `fixtures/` records each actual checker stdout, stderr and status.
- `inventory.json` and `inventory.stderr`: `node tooling/check-endpoint-reference-boundary.mjs`, exit 0 after the standard `node tooling/verify-package-fixtures.mjs --pack-libraries` producer and Release restores. Five roots, no violations or unexamined selected graphs, zero production browser apps and endpoint packages. Other production engine roots are not exhaustively classified.
- The parent directory's receipt is historical old-base evidence; it is not current-tree evidence. Full qualification and mutation evidence for this review round are pending.
