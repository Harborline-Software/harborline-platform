// T-1317: the owner's review queue, so pending design reviews can be batched before R1.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {resolve} from 'node:path'
import test from 'node:test'
import {formatQueue} from '../gates/design-review-queue.mjs'

const root = resolve(import.meta.dirname, '../..')

test('the text queue names each module, its reason, and what was recorded and when', () => {
  const text = formatQueue([
    {moduleId: 'hlp.ui.accordion', reason: 'expired', note: 'verdict EXPIRED: ...',
      recorded: {verdict: 'approved', reviewer: 'cic', recordedAt: '2026-08-26T19:27:53.253Z', commit: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66'}},
    {moduleId: 'hlp.ui.badge', reason: 'missing', note: 'no design-review verdict recorded for this module', recorded: null},
  ])
  assert.equal(text, [
    '2 module(s) need a current approved design review before R1',
    '  hlp.ui.accordion  expired  approved by cic on 2026-08-26T19:27:53.253Z at cc9eb48ed68c5033ec128cd53c40b1d2786bee66',
    '  hlp.ui.badge  missing  no design-review verdict recorded for this module',
    '',
  ].join('\n'))
  assert.equal(formatQueue([]), 'every catalogued UI module has a current approved design review\n')
})

test('the queue over this tree lists only pending modules, each with a reason and its record', () => {
  const run = spawnSync(process.execPath, ['tooling/gates/design-review-queue.mjs', '--json'],
    {cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024})
  assert.equal(run.status, 0, run.stderr)
  const queue = JSON.parse(run.stdout)
  assert.ok(Array.isArray(queue.pending))
  for (const entry of queue.pending) {
    assert.match(entry.moduleId, /^hlp\.ui\./)
    assert.ok(['expired', 'missing', 'not-approved', 'invalid'].includes(entry.reason), entry.reason)
    if (entry.reason === 'expired') {
      assert.match(entry.recorded.commit, /^[0-9a-f]{40}$/, `${entry.moduleId} names the commit it was approved at`)
      assert.ok(!Number.isNaN(Date.parse(entry.recorded.recordedAt)))
    }
    if (entry.reason === 'missing') assert.equal(entry.recorded, null)
  }
  // A module with a current approval is not queued: hlp.ui.select-field carries Chris's 2026-09-20 approval.
  assert.ok(!queue.pending.some(entry => entry.moduleId === 'hlp.ui.select-field'))
})
