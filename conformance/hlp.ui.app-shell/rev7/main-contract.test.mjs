import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Oracle: T-1306 gap 6 and the rev7-main-landmark acceptance contract.
test('the staged interface assigns the main landmark to the frame', () => {
  const spec = JSON.parse(readFileSync(new URL('../../../specs/modules/ui/hlp.ui.app-shell/rev7/interface.yaml', import.meta.url), 'utf8'))
  assert.ok(spec.invariants.includes('The frame owns the Main landmark; host content must not contain another main landmark.'))
})
