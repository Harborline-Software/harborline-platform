// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { position, place, unplace } from '../../projections/blazor/ui/hlp.ui.user-menu/wwwroot/user-menu.js'

// The Blazor lane's top-layer placement, run here because bUnit cannot execute JavaScript: the same
// shared fixture cases the React lane asserts against its own positionSurface.
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures.yaml'), 'utf8')).cases
const fixture = id => cases.find(entry => entry.id === id)

describe('UserMenu Blazor surface placement', () => {
  afterEach(() => document.body.replaceChildren())

  it('user-menu.viewport-contained', () => {
    const { input, expected } = fixture('user-menu.viewport-contained')
    expect(input.situations.map(s => position(s.trigger, s.surface, s.viewport, s.placement, s.alignment, s.direction === 'rtl'))).toEqual(expected.positions)
  })

  it('user-menu.top-layer', () => {
    const { expected } = fixture('user-menu.top-layer')
    const trigger = document.createElement('button')
    const surface = document.createElement('div')
    surface.setAttribute('popover', 'manual')
    let shown = 0
    surface.showPopover = () => { shown += 1 }
    document.body.append(trigger, surface)
    const id = place(surface, trigger)
    expect(shown).toBe(expected.showPopoverCalls)
    // Placed at fixed coordinates, and placed again on resize while open.
    expect(surface.style.left).toMatch(/px$/)
    surface.style.left = ''
    window.dispatchEvent(new Event('resize'))
    expect(surface.style.left).toMatch(/px$/)
    unplace(id)
    surface.style.left = ''
    window.dispatchEvent(new Event('resize'))
    expect(surface.style.left).toBe('')
  })
})
