// @vitest-environment jsdom
import { contain } from '../../projections/blazor/ui/hlp.ui.tooltip/wwwroot/tooltip.js'

// The Blazor lane's viewport containment, run here because bUnit cannot execute JavaScript. The
// expected shifts are literals: an 8px margin inside a 1024x768 viewport.
describe('Tooltip Blazor viewport containment', () => {
  const bubble = rect => {
    const element = document.createElement('span')
    element.getBoundingClientRect = () => rect
    return element
  }
  beforeAll(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 })
  })

  it.each([
    ['past the start edge', { left: -40, right: 180, top: 20, bottom: 44 }, '48px 0px'],
    ['past the end edge', { left: 900, right: 1100, top: 20, bottom: 44 }, '-84px 0px'],
    ['above the viewport', { left: 100, right: 300, top: -30, bottom: -6 }, '0px 38px'],
    ['below the viewport', { left: 100, right: 300, top: 750, bottom: 774 }, '0px -14px'],
    ['inside the viewport', { left: 100, right: 300, top: 20, bottom: 44 }, ''],
  ])('moves a bubble %s back inside', (_, rect, translate) => {
    const element = bubble(rect)
    contain(element)
    expect(element.style.translate).toBe(translate)
  })

  it('contains an open bubble again when the viewport resizes or scrolls, until it is removed', () => {
    let rect = { left: 100, right: 300, top: 20, bottom: 44 }
    const element = document.createElement('span')
    element.getBoundingClientRect = () => rect
    document.body.append(element)
    contain(element)
    expect(element.style.translate).toBe('')
    rect = { left: 900, right: 1100, top: 20, bottom: 44 }
    window.dispatchEvent(new Event('resize'))
    expect(element.style.translate).toBe('-84px 0px')
    rect = { left: -40, right: 180, top: 20, bottom: 44 }
    document.dispatchEvent(new Event('scroll'))
    expect(element.style.translate).toBe('48px 0px')
    element.remove()
    rect = { left: 900, right: 1100, top: 20, bottom: 44 }
    window.dispatchEvent(new Event('resize'))
    expect(element.style.translate).toBe('48px 0px')
  })
})
