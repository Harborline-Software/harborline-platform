import './main-contract.test.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  keyRev7PaneSize,
  resetRev7PaneSize,
  resolveRev7ShellGeometry,
  setRev7PaneSize,
} from '../../../projections/shared/ui/hlp.ui.app-shell/rev7/shell-layout-state.mjs'

const { cases, resizeCases } = JSON.parse(readFileSync(new URL('./geometry-cases.json', import.meta.url), 'utf8'))

for (const c of cases) {
  test(`shared rev7 geometry: ${c.id}`, () => {
    assert.deepEqual(resolveRev7ShellGeometry(c.input), c.expected)
  })
}

function runResizeCase(c) {
  const { size, railLabels = true, key, shiftKey = false, rtl = false } = c.input
  if (c.op === 'set') return setRev7PaneSize(c.pane, size, railLabels)
  if (c.op === 'key') return keyRev7PaneSize(c.pane, { size, railLabels, key, shiftKey, rtl })
  return resetRev7PaneSize(c.pane)
}

for (const c of resizeCases) {
  test(`shared rev7 pane resize: ${c.id}`, () => {
    assert.deepEqual(runResizeCase(c), c.expected)
  })
}
