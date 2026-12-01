import { describe, expect, it } from 'vitest'
import cases from '../../../../../../../conformance/hlp.ui.app-shell/rev7/geometry-cases.json'
import { resolveRev7ShellGeometry, type Rev7ShellGeometryInput } from '../shell-layout-state'

// The case table is shared with the Blazor projection and the shared module, so the three geometries cannot drift.
const table = cases as { cases: { id: string; input: Rev7ShellGeometryInput; expected: unknown }[] }

describe('hlp.ui.app-shell rev7 geometry cases', () => {
  it.each(table.cases.map(c => [c.id, c] as const))('%s', (_id, c) => {
    expect(resolveRev7ShellGeometry(c.input)).toEqual(c.expected)
  })
})
