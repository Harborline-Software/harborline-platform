// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { place, unplace } from '../../projections/blazor/ui/hlp.ui.user-menu/wwwroot/user-menu.js'

// The Blazor lane's top-layer placement, run here because bUnit cannot execute JavaScript: the same
// shared fixture cases the React lane asserts against its own positionSurface.
const cases = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures.yaml'), 'utf8')).cases
const fixture = id => cases.find(entry => entry.id === id)

describe('UserMenu Blazor surface placement', () => {
  afterEach(() => document.body.replaceChildren())

  it('user-menu.viewport-contained', () => {
    const { input, expected } = fixture('user-menu.viewport-contained')
    const positions = input.situations.map(s => {
      Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: s.viewport.width })
      Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: s.viewport.height })
      const trigger = document.createElement('button')
      const surface = document.createElement('div')
      trigger.style.direction = s.direction
      trigger.getBoundingClientRect = () => s.trigger
      surface.getBoundingClientRect = () => s.surface
      surface.dataset.placement = s.placement
      surface.dataset.alignment = s.alignment
      document.body.append(trigger, surface)
      const id = place(surface, trigger)
      const result = { left: parseFloat(surface.style.left), top: parseFloat(surface.style.top) }
      unplace(id)
      trigger.remove(); surface.remove()
      return result
    })
    expect(positions).toEqual(expected.positions)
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

  it('places the open surface again when its size, placement or alignment changes, until unplaced', async () => {
    const observers = []
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(callback) { this.entry = { callback, observed: [], connected: true }; observers.push(this.entry) }
      observe(element) { this.entry.observed.push(element) }
      unobserve() {}
      disconnect() { this.entry.connected = false }
    }
    try {
      const trigger = document.createElement('button')
      const surface = document.createElement('div')
      surface.dataset.placement = 'bottom'
      surface.dataset.alignment = 'inline-end'
      document.body.append(trigger, surface)
      const id = place(surface, trigger)
      const observer = observers.find(entry => entry.observed.includes(surface))
      expect(observer).toBeDefined()
      surface.style.top = ''
      observer.callback()
      expect(surface.style.top).toMatch(/px$/)
      surface.style.top = ''
      surface.dataset.placement = 'top'
      await new Promise(resolve => setTimeout(resolve))
      expect(surface.style.top).toMatch(/px$/)
      unplace(id)
      expect(observer.connected).toBe(false)
      surface.style.top = ''
      surface.dataset.alignment = 'center'
      await new Promise(resolve => setTimeout(resolve))
      expect(surface.style.top).toBe('')
    } finally { globalThis.ResizeObserver = original }
  })
})
