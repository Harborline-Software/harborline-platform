import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveRev7ShellGeometry } from '../../../projections/shared/ui/hlp.ui.app-shell/rev7/shell-layout-state.mjs'

const { cases } = JSON.parse(readFileSync(new URL('./geometry-cases.json', import.meta.url), 'utf8'))

for (const c of cases) {
  test(`shared rev7 geometry: ${c.id}`, () => {
    assert.deepEqual(resolveRev7ShellGeometry(c.input), c.expected)
  })
}
