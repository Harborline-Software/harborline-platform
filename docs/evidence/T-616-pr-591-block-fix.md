# T-616 accepted-command fence correction

This record replaces the earlier compatibility-round note. Earlier clock-based lookup proofs and mutation numbers are historical and do not qualify revision 23.

## Authority and scope

[Control #1819](https://github.com/Harborline-Software/harborline-control/pull/1819) records the owner ruling after [ADR-0205](https://github.com/Harborline-Software/harborline-control/blob/main/adrs/ADR-0205-frozen-module-interfaces-have-one-classified-revision-per-merge/adr.md). [ADR-0110 open item 2](https://github.com/Harborline-Software/harborline-control/blob/main/adrs/ADR-0110-durably-accepted-records-commands/adr.md#open-item-2-how-acceptance-is-ordered-against-revocation-the-owners-ruling-2026-11-24) and [R-0229](https://github.com/Harborline-Software/harborline-control/blob/main/research/R-0229-how-does-the-host-prove-fence-order-between-a-revocation-and-a-claim/note.md) govern the same-fence ordering and audit-only timestamps. Released revisions 20 and 22 are unchanged. Revision 23 is breaking for a host that previously treated missing, separate or legacy lookup results as sufficient to deliver.

The built-in memory and file-journal adapters are not the shared SQLite API adapter. T-619 still owns that transaction proof, T-616 producer qualification remains separate, and R-0181 still holds host enablement.

## Literal oracles

- `ContendedFenceRereadsWinnerUnderGateAndRetainsIt` and `BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart`: either commit order, both clock-skew directions, retained claim/refusal authority and zero/one delivered effects. The journal reopens to prove durable retention.
- `LegacyEarliestRevocationDoesNotDetermineRefusalCode`, `EmptySeparateFenceLookupLeavesMatchingClaimPending` and `UnusableRevocationDecisionLeavesClaimRetryable`: a distinct or missing decision cannot authorize an effect or pick a refusal by wall time. Require Claimed, a retry, and zero delivery; the separate lookup is never consulted for the fence decision.
- `WorkerAuthorizationDenialRetainsClaimAndRetries`: the production claiming fence and worker authorization are separate. A valid fenced claim stays Claimed on worker denial and retries to one effect when worker authority is available.
- Inspection Review uses the ordinary `IFormProjectionSink.DeliverAsync` contract; Layout Runtime reads the publication impact authoring contracts. Neither consumes accepted-command recovery or the revocation lookup. Retain their existing interface pins.

## Verification

With pinned .NET SDK 11.0.100, the Forms Engine project passed 733/733, Inspection Review passed 21/21, and Layout Runtime passed 96/96, with no failures or skips. This is focused local evidence; whole-gate, mutation, and exact-head review results must be supplied on the PR before landing.
