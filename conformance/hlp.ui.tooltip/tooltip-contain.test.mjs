// @vitest-environment jsdom
import { connect } from '../../projections/blazor/ui/hlp.ui.tooltip/wwwroot/tooltip.js'

// The Blazor lane's viewport containment and Escape dismissal, run here because bUnit cannot execute
// JavaScript. The expected shifts are literals: an 8px margin inside a 1024x768 layout viewport, beside a
// 16px scrollbar that window.innerWidth and innerHeight include and the clamp must not.
describe('Tooltip Blazor viewport containment', () => {
  const bubble = rect => {
    const element = document.createElement('span')
    element.getBoundingClientRect = () => rect
    return element
  }
  beforeAll(() => {
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1024 })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 768 })
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1040 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 784 })
  })

  it.each([
    ['past the start edge', { left: -40, right: 180, top: 20, bottom: 44 }, '48px 0px'],
    ['past the end edge', { left: 900, right: 1100, top: 20, bottom: 44 }, '-84px 0px'],
    ['above the viewport', { left: 100, right: 300, top: -30, bottom: -6 }, '0px 38px'],
    ['below the viewport', { left: 100, right: 300, top: 750, bottom: 774 }, '0px -14px'],
    ['inside the viewport', { left: 100, right: 300, top: 20, bottom: 44 }, ''],
  ])('moves a bubble %s back inside', (_, rect, translate) => {
    const element = bubble(rect)
    const connection = connect(element, { invokeMethodAsync: () => Promise.resolve() })
    expect(element.style.translate).toBe(translate)
    expect(element.style.getPropertyValue('--hl-tooltip-viewport-width')).toBe('1024px')
    connection.dispose()
  })

  const open = rect => {
    const trigger = document.createElement('span')
    const button = document.createElement('button')
    const element = document.createElement('span')
    element.getBoundingClientRect = () => rect.current
    trigger.append(button, element)
    document.body.append(trigger)
    const calls = []
    const connection = connect(element, { invokeMethodAsync: name => { calls.push(name); return Promise.resolve() } })
    return { button, element, calls, connection }
  }

  it('contains a connected bubble again when the viewport resizes or scrolls, until it is disposed', () => {
    const rect = { current: { left: 100, right: 300, top: 20, bottom: 44 } }
    const { element, connection } = open(rect)
    expect(element.style.translate).toBe('')
    rect.current = { left: 900, right: 1100, top: 20, bottom: 44 }
    window.dispatchEvent(new Event('resize'))
    expect(element.style.translate).toBe('-84px 0px')
    rect.current = { left: -40, right: 180, top: 20, bottom: 44 }
    document.dispatchEvent(new Event('scroll'))
    expect(element.style.translate).toBe('48px 0px')
    rect.current = { left: 100, right: 300, top: 20, bottom: 44 }
    connection.contain()
    expect(element.style.translate).toBe('')
    connection.dispose()
    rect.current = { left: 900, right: 1100, top: 20, bottom: 44 }
    window.dispatchEvent(new Event('resize'))
    expect(element.style.translate).toBe('')
  })

  // Fixture tooltip.escape: one dismissal, and an Escape on the trigger is consumed there (propagationStopped).
  it('dismisses on Escape from the trigger, consuming it, and from anywhere else on the page, until disposed', () => {
    const { button, calls, connection } = open({ current: { left: 100, right: 300, top: 20, bottom: 44 } })
    const page = vi.fn()
    document.addEventListener('keydown', page)
    const fromTrigger = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    button.dispatchEvent(fromTrigger)
    expect(calls).toEqual(['OnEscapeKey'])
    expect(fromTrigger.defaultPrevented).toBe(true)
    expect(page).not.toHaveBeenCalled()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(calls).toEqual(['OnEscapeKey', 'OnEscapeKey'])
    connection.dispose()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(calls).toEqual(['OnEscapeKey', 'OnEscapeKey'])
    document.removeEventListener('keydown', page)
  })
})
