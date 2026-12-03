import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

// Forced-colors mode swaps author colours for system ones, so the hatch and dot marks drawn in the chart surface colour
// would vanish against a CanvasText fill. These rules have to exist for patterned parts and their legend keys to stay
// distinguishable; jsdom cannot evaluate the media query, so the test reads the stylesheet.
// Resolved from this file, not the working directory: the aggregate runs the suite from hlp.ui.button.
const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
const forced = css.slice(css.indexOf('@media (forced-colors: active)'))

describe('Chart stylesheet in forced-colors mode', () => {
  it('draws hatched and dotted marks in Canvas over CanvasText for segments and legend keys', () => {
    expect(forced).toMatch(/\.hl-chart \.hl-chart__segment\[data-fill='hatched'\],\s*\.hl-chart \.hl-chart__legend-key\[data-fill='hatched'\] \{[^}]*Canvas 2\.5px 4\.5px/)
    expect(forced).toMatch(/\.hl-chart \.hl-chart__segment\[data-fill='dotted'\],\s*\.hl-chart \.hl-chart__legend-key\[data-fill='dotted'\] \{[^}]*radial-gradient\(circle, Canvas 1px/)
  })

  it('keeps patterned legend keys out of automatic colour adjustment, like the segments they name', () => {
    expect(forced).toMatch(/\.hl-chart__legend-key\[data-fill\] \{[^}]*forced-color-adjust: none/)
  })
})
