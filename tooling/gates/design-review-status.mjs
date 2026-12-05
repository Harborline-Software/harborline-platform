// Keep the runner's aggregation independent of the render parser: phase 4 imports this before
// root-clean-install has installed TypeScript in a fresh clone.

// T-1317, the owner's ruling of 2026-12-02: the human design review exists to see the components
// before release, so it binds at release, not at merge. On pull requests and merge groups a review
// that is not current is reported, naming the module and the reason, and does not fail the gate;
// tooling/release-receipt.mjs refuses R1 unless every catalogued UI module has a current approved
// verdict. This replaces T-631 (2026-09-20), which bound the 51 then-expired reviews to release but
// kept failing merges on any other expiry through a digest-frozen backlog; with nothing failing at
// merge the list no longer needed freezing, and the backlog and its digest are gone.
export const DESIGN_REVIEW_RULE = 'A design review that is not current is reported on pull requests and merge groups and refuses the R1 release.'

// Why a module's assertDesignReview row is not current. PASS and NOT-APPLICABLE are current.
function pendingReason({status, note = ''}) {
  if (status === 'PASS' || status === 'NOT-APPLICABLE') return null
  if (status === 'UNBUILT') return 'missing'
  if (/\bEXPIRED\b/.test(note)) return 'expired'
  if (/^recorded verdict is /.test(note)) return 'not-approved'
  return 'invalid'
}

// The sweep supplies exactly the UI modules counted by catalog/modules.yaml. The summary is the
// release's referent: run-phase-4-gate.mjs records it in gate.json, and the release receipt refuses
// while `pending` is non-empty.
export function designReviewSummary(modules) {
  const pending = modules.flatMap(({moduleId, gates}) => {
    const row = gates.find(gate => gate.id === 'assertDesignReview') ?? {status: 'UNBUILT', note: 'no assertDesignReview row'}
    const reason = pendingReason(row)
    return reason ? [{moduleId, reason, note: row.note}] : []
  })
  return {rule: DESIGN_REVIEW_RULE, pending}
}

export function designReviewMessage(summary) {
  return `${summary.rule} Pending design reviews: ${summary.pending.length}`
    + (summary.pending.length ? ` (${summary.pending.map(entry => `${entry.moduleId} ${entry.reason}`).join(', ')})` : '')
    + '. List them with node tooling/gates/design-review-queue.mjs.'
}
