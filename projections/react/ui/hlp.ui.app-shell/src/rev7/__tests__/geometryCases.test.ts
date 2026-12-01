import { describe, expect, it } from 'vitest'
import cases from '../../../../../../../conformance/hlp.ui.app-shell/rev7/geometry-cases.json'
import {
  keyRev7PaneSize,
  resetRev7PaneSize,
  resolveRev7ShellGeometry,
  setRev7PaneSize,
  type Rev7ResizablePane,
  type Rev7ShellGeometryInput,
} from '../shell-layout-state'

// The case table is shared with the Blazor projection and the shared module, so the three geometries cannot drift.
const table = cases as {
  cases: { id: string; input: Rev7ShellGeometryInput; expected: unknown }[]
  resizeCases: {
    id: string
    op: 'set' | 'key' | 'reset'
    pane: Rev7ResizablePane
    input: { size?: number; railLabels?: boolean; key?: string; shiftKey?: boolean; rtl?: boolean }
    expected: unknown
  }[]
}

describe('hlp.ui.app-shell rev7 geometry cases', () => {
  it.each(table.cases.map(c => [c.id, c] as const))('%s', (_id, c) => {
    expect(resolveRev7ShellGeometry(c.input)).toEqual(c.expected)
  })
})

describe('hlp.ui.app-shell rev7 pane resize cases', () => {
  it.each(table.resizeCases.map(c => [c.id, c] as const))('%s', (_id, c) => {
    const { size = 0, railLabels = true, key = '', shiftKey = false, rtl = false } = c.input
    const actual =
      c.op === 'set'
        ? setRev7PaneSize(c.pane, size, railLabels)
        : c.op === 'key'
          ? keyRev7PaneSize(c.pane, { size, railLabels, key, shiftKey, rtl })
          : resetRev7PaneSize(c.pane)
    expect(actual).toEqual(c.expected)
  })
})
