import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import * as shell from '../../../projections/shared/ui/hlp.ui.app-shell/rev7/shell-layout-state.mjs'

const { declaredPanels, cases, widthCases } = JSON.parse(readFileSync(new URL('./geometry-cases.json', import.meta.url), 'utf8')).endDock
const definitions = new Map(declaredPanels.map(panel => [panel.id, panel]))

for (const scenario of cases) {
  test(`default End dock: ${scenario.id}`, () => {
    const openPanels = scenario.openedInOrder.map(id => definitions.get(id))
    assert.deepEqual(shell.resolveRev7EndDock(openPanels, scenario.availableHeight), scenario.expectedPanes)
  })
}

for (const { openPanelCount, primaryPreference, width, primary, extra } of widthCases) {
  test(`default End dock width: ${openPanelCount} panels, ${primaryPreference ?? "default"}`, () => {
    assert.deepEqual(shell.resolveRev7EndDockWidth(openPanelCount, primaryPreference), { width, primary, extra })
  })
}


test('Blazor packages the same native End column layout helper used by the React projection', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  assert.equal(read('../../../projections/blazor/ui/hlp.ui.app-shell/rev7/wwwroot/app-shell-rev7-dock.js'),
    read('../../../projections/shared/ui/hlp.ui.app-shell/rev7/end-dock-columns.js'))
})
