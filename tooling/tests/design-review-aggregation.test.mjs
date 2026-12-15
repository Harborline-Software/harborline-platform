// T-1317, the owner's ruling of 2026-12-02: design review binds at release, not at merge. On a pull
// request or merge group a design review that is not current is reported, naming the module and
// the reason, and the step still passes. tooling/release-receipt.mjs is where it refuses.
import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {evaluateStepStdout} from '../gate-step-evidence.mjs'
import {reviewVerdict} from '../gates/design-review.mjs'
import {createGateModel} from '../gates/gate-rows.mjs'
import {designReviewRefusal} from '../release-receipt.mjs'

const approved = {schemaVersion: 1, reviewer: 'A Person', recordedAt: '2026-08-26',
  verdict: 'approved', reference: {pin: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66', surface: {'Component.razor': 'before'}}}

function row(record, surface = {'Component.razor': 'before'}) {
  const [status, note] = reviewVerdict({record, revision: 'revision', surface})
  return {id: 'assertDesignReview', status, note}
}
const module = (moduleId, review) => ({moduleId, catalogStatus: 'extracted-candidate', terminal: false, gates: [review]})
const evaluate = modules => evaluateStepStdout({stepId: 'ui-gate-model', json: true, status: 0,
  stdout: JSON.stringify({modules})})

test('durable rows and pending notes count removed files while retaining review facts', t => {
  const root = mkdtempSync(join(tmpdir(), 'hlp-design-review-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  mkdirSync(join(root, 'specs/modules/ui'), {recursive: true})
  const moduleId = 'hlp.ui.accordion'
  const record = {...approved, reference: {...approved.reference, surface: {
    'Component.razor': 'before', 'Earlier.razor': 'old', 'Earlier.css': 'old',
  }}}
  const surface = {'Component.razor': 'after', 'Current.css': 'new'}
  const model = createGateModel(root, {compactRemovedFiles: true})
  const context = model.contextFor(moduleId)
  const reviewRow = (designReview, reviewSurface) => model.gateRows({
    ...context, designReview, reviewSurface, reviewRevision: 'revision',
  }).find(gate => gate.id === 'assertDesignReview')
  const outcome = evaluate([
    module(moduleId, reviewRow(record, surface)),
    module('hlp.ui.badge', reviewRow(null, surface)),
    module('hlp.ui.button', reviewRow(approved, {'Component.razor': 'before'})),
  ])

  assert.equal(outcome.status, 0)
  const [expired, missing, current] = outcome.report.modules.map(entry => entry.gates[0])
  const pending = outcome.report.designReview.pending
  const facts = 'verdict EXPIRED: approved by A Person on 2026-08-26 at cc9eb48ed68c5033ec128cd53c40b1d2786bee66 was recorded against a surface that has since '
  const compact = `${facts}changed in Component.razor; lost 2 files; has gained Current.css`
  assert.deepEqual([expired.note, pending[0].note], [compact, compact])
  assert.deepEqual([expired.status, missing.status, current.status], ['FAIL', 'UNBUILT', 'PASS'])
  assert.equal(current.note, 'approved by A Person on 2026-08-26 against 1 surface files')
  assert.deepEqual(pending.map(({moduleId, reason}) => ({moduleId, reason})), [
    {moduleId: 'hlp.ui.accordion', reason: 'expired'},
    {moduleId: 'hlp.ui.badge', reason: 'missing'},
  ])
  assert.deepEqual(designReviewRefusal(outcome.report.designReview), {
    code: 'release-receipt-design-review-expired', field: 'evidence.run.designReview',
  })
  const detailed = reviewVerdict({record, revision: 'revision', surface})
  assert.deepEqual(detailed, ['FAIL', `${facts}changed in Component.razor; no longer has Earlier.razor, Earlier.css; has gained Current.css`])
})

test('a pull-request run with an expired and a never-reviewed module passes and reports both', () => {
  const expired = row(approved, {'Component.razor': 'after'})
  assert.equal(expired.status, 'FAIL')
  assert.match(expired.note, /EXPIRED/)
  // The approved commit and date are in the note, so the PR report says what was approved and when.
  assert.match(expired.note, /approved by A Person on 2026-08-26 at cc9eb48ed68c5033ec128cd53c40b1d2786bee66/)
  const result = evaluate([
    module('hlp.ui.accordion', expired),
    module('hlp.ui.badge', row(null)),
    module('hlp.ui.button', row(approved)),
    module('hlp.ui.cn', {id: 'assertDesignReview', status: 'NOT-APPLICABLE', note: 'renders nothing'}),
  ])
  assert.equal(result.status, 0, 'an expired or missing design review no longer fails a pull request')
  assert.equal(result.failure, undefined)
  assert.deepEqual(result.report.designReview.pending.map(({moduleId, reason}) => ({moduleId, reason})), [
    {moduleId: 'hlp.ui.accordion', reason: 'expired'},
    {moduleId: 'hlp.ui.badge', reason: 'missing'},
  ])
  assert.match(result.report.designReview.pending[0].note, /cc9eb48ed68c5033ec128cd53c40b1d2786bee66/)
  assert.equal(result.report.designReview.pending[1].note, 'no design-review verdict recorded for this module')
  assert.match(result.report.designReview.rule, /refuses the R1 release/)
})

test('a non-approved or unreadable verdict is reported with its own reason and does not fail either', () => {
  const result = evaluate([
    module('hlp.ui.alert', row({...approved, verdict: 'changes-requested'})),
    module('hlp.ui.badge', row({...approved, reviewer: undefined})),
  ])
  assert.equal(result.status, 0)
  assert.deepEqual(result.report.designReview.pending.map(entry => entry.reason), ['not-approved', 'invalid'])
})

test('a case-only path change still expires a verdict even when the digest is identical', () => {
  const [status, note] = reviewVerdict({record: approved, revision: 'revision', surface: {'component.razor': 'before'}})
  assert.equal(status, 'FAIL')
  assert.match(note, /no longer has Component.razor; has gained component.razor/)
  assert.equal(evaluate([module('hlp.ui.accordion', {id: 'assertDesignReview', status, note})])
    .report.designReview.pending[0].reason, 'expired')
})
