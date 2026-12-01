# T-616 / PR 591 fence handoff qualification (historical)

This record describes the candidate named below, not the final PR head. Current qualification evidence is in the PR description and round 11 comment.

Candidate: 812208a38e327de4b8217d038f71d2b83c41209b, based on b831ae579fa4a240f86a32d75fff3cb484dc02d4.

ADR-0110 open item 2 is the decision. Research: control ruling record R-0229 at `research/R-0229-how-does-the-host-prove-fence-order-between-a-revocation-and-a-claim/note.md` on harborline-control main, verified at dd7dcadaf76a28ecf9ebaa98198b42e2f03a5e0b.

The built-in command-specific revocation operation and claim share the existing store gate. Production builds the refusal audit and reuses the atomic journal refusal frame. Claimed state and its acceptance authority survive replay; fenced refusal retains its revocation authority. The engine uses the real retained-decision port by default for these stores. Explicit legacy ports retain their timestamp-based compatibility path; those tests do not qualify a fence.

This slice proves its own bounded public-consumer, commit-order, audit-skew and restart behavior. The API shared SQLite adapter and interleaved-transaction proofs remain T-619; host enablement remains held.

Oracle: `BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart` uses ADR-0110 open item 2 for literal outcomes and audit-only times, interface revision 16 for all six audit fields, fixture input bytes for revocation authority, ADR-0068 snapshot grammar for literal acceptance bytes, and receipt/outbox identity-binding properties. The test supplies inputs only; the store builds the audit.

Oracle: `ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim` uses ADR-0110 open item 2 and the claim contract for one real claim call, terminal refusal and zero effects; its forwarding fixture schedules a production revocation and forwards the production claim.

Oracle: `BuiltInClaimWinsAgainstPendingOnlyRefusal` uses the Pending-only public store contract for Changed true on claim and false on the stale refusal, in both stores. Its audit is a production-built input, never an expected audit.

Oracle: `BuiltInFencePreservesOrdinaryRevocationAndRefusesTenantSuspension` uses ADR-0110 decision 3/open item 2 and tenant isolation for literal states, refusal code and zero/one effects. `WorkerAuthorizationDenialRetainsClaimAndRetries` uses the separate worker authorization requirement and public sink retry contract; its empty lookup is a supplied input, not a fence proof.

Oracle: existing `EarliestNonOrdinaryRevocationDeterminesRefusalCode` uses revision-20 compatibility semantics with independent compromise at Now-2, suspension at Now-1, the literal compromise code and zero effects.

Interface history at this candidate: revisions 22 to 25 await the frozen-interface rule; the diff adds a public port and runtime changes.

## Evidence

Windows SDK 11.0.100, locked restore with the repository nuget.config. Restored focused accepted-command suite: 129 passed. Restored full forms-engine suite: 698 passed. Zero failures or skips. Catalog preflight (the repository existing allow-stale-gate mode) and provenance checks passed. Full gate validation requires renewed gallery/gate evidence and is not claimed here.

Production hand mutants (each source restored byte-for-byte):

- M1: Open item 6: a compromise or tenant suspension at or before the claim refuses the command, audited, with no Records effect(reason: Compromise, minutes: 0, code: "records.command.revoked_compromise").
- M2: Open item 6: a resumed claim is never refused for a revocation, since its interrupted run may have committed; it is quarantined, audited, and the record stands; R2-M1: a Records refusal after a resumed claim (an earlier run may have committed) quarantines the command instead of refusing it.
- M3: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInClaimWinsAgainstPendingOnlyRefusal(journal: False); L2: a refusal names the state it saw; a stale expected state changes nothing and adds no audit.
- M4: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedRecordCommandTests.EarliestNonOrdinaryRevocationDeterminesRefusalCode.
- S-memory-ahead: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: False, revocationFirst: True, auditSkewMinutes: 60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: False, revocationFirst: False, auditSkewMinutes: -60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim(journal: False, auditSkewMinutes: 60).
- S-memory-behind: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: False, revocationFirst: False, auditSkewMinutes: 60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: False, revocationFirst: True, auditSkewMinutes: -60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim(journal: False, auditSkewMinutes: -60).
- S-journal-ahead: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: True, revocationFirst: True, auditSkewMinutes: 60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: True, revocationFirst: False, auditSkewMinutes: -60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim(journal: True, auditSkewMinutes: 60).
- S-journal-behind: Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.ConsumerHonoursProductionRefusalCommittedAfterLeaseBeforeClaim(journal: True, auditSkewMinutes: -60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: True, revocationFirst: True, auditSkewMinutes: -60); Harborline.Foundation.Forms.Engine.Tests.FormAcceptedCommandFenceHandoffTests.BuiltInFenceCommitOrderSurvivesAuditClockSkewAndRestart(journal: True, revocationFirst: False, auditSkewMinutes: 60).

The skew mutants replace the Pending-state guard with an audit-time comparison (> or < against StateChangedAt, falling back to AcceptedAt). Together they kill every store/order/skew case and every after-lease skew case. These are executed hand mutants, not Stryker scores.

The M1 initial attempt failed to compile because the temporary mutation writer doubled CRLFs; that attempt is retained as build-only evidence and is not counted as a kill. The writer was corrected, sources restored and every mutant rerun with test failures in TRX reports.

Receipts: `C:\Users\Chris\AppData\Local\Temp\harborline\pc-591-fix3-20261130T132815Z`, with SHA256SUMS. The Mac mini gate at b831ae57 passed 23/23 and is superseded. This head needs a fresh Mac mini gate.
