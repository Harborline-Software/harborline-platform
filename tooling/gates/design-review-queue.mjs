#!/usr/bin/env node
// T-1317, the owner's ruling of 2026-12-02: design review binds at release, so the owner needs one
// list of what R1 is waiting on, to review in batches. Every catalogued UI module whose verdict is
// not current, with the reason and what was last recorded for it (verdict, reviewer, date, commit).
// The same rows and the same summary the `ui-gate-model` step and the release receipt use, so the
// queue cannot disagree with the refusal. It writes nothing; record verdicts with
// record-design-verdict.mjs.
//
// Usage: node tooling/gates/design-review-queue.mjs [<platform-root>] [--json]
import {resolve} from 'node:path'

import {loadModuleCatalog} from '../module-catalog.mjs'
import {loadRecord, recordedCommit} from './design-review.mjs'
import {designReviewSummary} from './design-review-status.mjs'
import {createGateModel} from './gate-rows.mjs'

export function reviewQueue(platformRoot) {
  const {gateRows, contextFor} = createGateModel(platformRoot)
  const moduleIds = Object.keys(loadModuleCatalog(platformRoot).modules).filter(id => id.startsWith('hlp.ui.')).sort()
  const {pending} = designReviewSummary(moduleIds.map(moduleId => ({moduleId, gates: gateRows(contextFor(moduleId))})))
  const records = resolve(platformRoot, 'docs/evidence/design-review')
  return pending.map(entry => {
    const record = loadRecord(entry.moduleId, records)
    const recorded = record && {verdict: record.verdict, reviewer: record.reviewer, recordedAt: record.recordedAt, commit: recordedCommit(record)}
    return {...entry, recorded}
  })
}

export function formatQueue(pending) {
  if (pending.length === 0) return 'every catalogued UI module has a current approved design review\n'
  const detail = ({reason, note, recorded}) => (reason === 'expired' || reason === 'not-approved') && recorded
    ? `${recorded.verdict} by ${recorded.reviewer} on ${recorded.recordedAt}${recorded.commit ? ` at ${recorded.commit}` : ''}`
    : note
  return [`${pending.length} module(s) need a current approved design review before R1`,
    ...pending.map(entry => `  ${entry.moduleId}  ${entry.reason}  ${detail(entry)}`), ''].join('\n')
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const platformRoot = resolve(argv.find(argument => !argument.startsWith('--')) ?? `${import.meta.dirname}/../..`)
  const pending = reviewQueue(platformRoot)
  process.stdout.write(argv.includes('--json') ? `${JSON.stringify({pending}, null, 2)}\n` : formatQueue(pending))
}
