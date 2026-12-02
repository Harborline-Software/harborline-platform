import { fireEvent, render } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AppShellRev7, type AppShellRev7Props } from '../AppShellRev7'

// Expected values are literals from the DES-0008 Harness v7 prototype's SPLIT (harborline-control
// designs/DES-0008-chrome/supporting/harness-v7/app.js): rail { def 236, min 180, max 360, fold 150 },
// nav { def 260, min 200, max 440 }, panel { def 480, min 320, max 900 }, bottom { def 220, min 120, max 520 };
// arrows step 16, Shift+arrows 64. The Blazor mirror is AppShellRev7ResizeTests.cs.

const span = (text: string) => <span>{text}</span>

function renderShell(props: Partial<AppShellRev7Props> = {}, container?: HTMLElement) {
  const onPaneResize = vi.fn()
  const onRailLabelsChange = vi.fn()
  const view = render(
    <AppShellRev7
      shellId="s"
      navigation={span('n')}
      startSidebar={span('s')}
      main={span('m')}
      endPanel={span('p')}
      bottomPanel={span('t')}
      onPaneResize={onPaneResize}
      onRailLabelsChange={onRailLabelsChange}
      {...props}
    />,
    container ? { container } : undefined,
  )
  const split = (pane: string) => view.container.querySelector(`[data-split="${pane}"]`) as HTMLElement
  return { ...view, split, onPaneResize, onRailLabelsChange }
}

describe('hlp.ui.app-shell rev7 pane resize handles', () => {
  it('draws a separator for each present pane with the prototype ARIA and tooltip', () => {
    const { container, split } = renderShell({ railWidth: 250, navWidth: 300, panelWidth: 500, bottomWidth: 200 })
    expect(Array.from(container.querySelectorAll('[role="separator"]')).map(e => e.getAttribute('data-split'))).toEqual([
      'rail',
      'start-sidebar',
      'end-panel',
      'bottom-panel',
    ])
    const expected = [
      ['rail', 'vertical', 'Resize the rail', '180', '360', '250'],
      ['start-sidebar', 'vertical', 'Resize the start sidebar', '200', '440', '300'],
      ['end-panel', 'vertical', 'Resize the end panel', '320', '900', '500'],
      ['bottom-panel', 'horizontal', 'Resize the bottom panel', '120', '520', '200'],
    ]
    for (const [pane, orientation, label, min, max, now] of expected) {
      const el = split(pane)
      expect(el).toHaveClass('hl-app-shell__split')
      expect(el).toHaveAttribute('role', 'separator')
      expect(el).toHaveAttribute('tabindex', '0')
      expect(el).toHaveAttribute('aria-orientation', orientation)
      expect(el).toHaveAttribute('aria-label', label)
      expect(el).toHaveAttribute('aria-valuemin', min)
      expect(el).toHaveAttribute('aria-valuemax', max)
      expect(el).toHaveAttribute('aria-valuenow', now)
      expect(el).toHaveAttribute('title', 'Drag to resize · double-click to reset')
    }
  })

  it('reports the default sizes when the host gives none, and a folded rail as 64 from 64', () => {
    const { split } = renderShell({ railLabels: false })
    expect(split('rail')).toHaveAttribute('aria-valuenow', '64')
    expect(split('rail')).toHaveAttribute('aria-valuemin', '64')
    expect(split('start-sidebar')).toHaveAttribute('aria-valuenow', '260')
    expect(split('end-panel')).toHaveAttribute('aria-valuenow', '480')
    expect(split('bottom-panel')).toHaveAttribute('aria-valuenow', '220')
  })

  it('sits each handle on its pane edge: after the rail and Start sidebar, before the End and Bottom panels', () => {
    const { split } = renderShell()
    expect(split('rail').previousElementSibling).toHaveAttribute('data-pane', 'navigation')
    expect(split('start-sidebar').previousElementSibling).toHaveAttribute('data-pane', 'start-sidebar')
    expect(split('end-panel').nextElementSibling).toHaveAttribute('data-pane', 'end-panel')
    expect(split('bottom-panel').nextElementSibling).toHaveAttribute('data-pane', 'bottom-panel')
  })

  it('draws no handle for an absent pane, an overlay End panel, a non-rail Navigation pane, or without onPaneResize', () => {
    expect(renderShell({ navigation: null, startSidebar: null, endPanel: null, bottomPanel: null }).container.querySelector('[data-split]')).toBeNull()
    expect(renderShell({ endPanelOverlay: true }).split('end-panel')).toBeNull()
    expect(renderShell({ railMode: 'settings' }).split('rail')).toBeNull()
    expect(renderShell({ railMode: 'no-rail' }).split('rail')).toBeNull()
    expect(render(<AppShellRev7 shellId="s" navigation={span('n')} main={span('m')} />).container.querySelector('[data-split]')).toBeNull()
  })

  it('hides every handle at phone width in the authority stylesheet', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 640px)'))
    expect(phone).toMatch(/\.hl-app-shell\[data-revision="7"\] \.hl-app-shell__split \{\s*display: none;/)
  })

  // The prototype fades only the bar's scrolling destinations (.v7-rmid), so the account at the bar's end stays clear; the rail's
  // content draws that fade, and a fade over the whole rail would wash out the account.
  it('lays the phone rail out as a bar without fading the whole rail', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const phone = css.slice(css.indexOf('@media (max-width: 640px)'))
    expect(phone).toMatch(/\.hl-app-shell__rail \{[^}]*flex-direction: row;/)
    expect(phone).not.toMatch(/mask-image/)
  })

  it('drags each pane within its min and max', () => {
    const { split, onPaneResize } = renderShell()
    const drag = (pane: string, from: number, to: number) => {
      const el = split(pane)
      const axis = pane === 'bottom-panel' ? 'clientY' : 'clientX'
      fireEvent.pointerDown(el, { button: 0, pointerId: 1, [axis]: from })
      fireEvent.pointerMove(el, { pointerId: 1, [axis]: to })
      fireEvent.pointerUp(el, { pointerId: 1, [axis]: to })
    }
    drag('start-sidebar', 0, 40)
    drag('start-sidebar', 0, -500)
    drag('start-sidebar', 0, 500)
    drag('end-panel', 0, -40)
    drag('end-panel', 0, 500)
    drag('end-panel', 0, -900)
    drag('bottom-panel', 0, -30)
    drag('bottom-panel', 0, 500)
    drag('bottom-panel', 0, -900)
    drag('rail', 0, 100)
    drag('rail', 0, 300)
    expect(onPaneResize.mock.calls).toEqual([
      ['start-sidebar', 300],
      ['start-sidebar', 200],
      ['start-sidebar', 440],
      ['end-panel', 520],
      ['end-panel', 320],
      ['end-panel', 900],
      ['bottom-panel', 250],
      ['bottom-panel', 120],
      ['bottom-panel', 520],
      ['rail', 336],
      ['rail', 360],
    ])
  })

  it('mirrors inline drags in right-to-left', () => {
    const { split, onPaneResize } = renderShell({ dir: 'rtl' })
    fireEvent.pointerDown(split('start-sidebar'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('start-sidebar'), { pointerId: 1, clientX: -40 })
    fireEvent.pointerDown(split('end-panel'), { button: 0, pointerId: 2, clientX: 0 })
    fireEvent.pointerMove(split('end-panel'), { pointerId: 2, clientX: 40 })
    expect(onPaneResize.mock.calls).toEqual([
      ['start-sidebar', 300],
      ['end-panel', 520],
    ])
  })

  it('mirrors drags and arrows when an ancestor sets right-to-left and the shell passes no dir', () => {
    const host = document.body.appendChild(Object.assign(document.createElement('div'), { dir: 'rtl' }))
    const { split, onPaneResize } = renderShell({}, host)
    fireEvent.pointerDown(split('start-sidebar'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('start-sidebar'), { pointerId: 1, clientX: -40 })
    fireEvent.pointerDown(split('end-panel'), { button: 0, pointerId: 2, clientX: 0 })
    fireEvent.pointerMove(split('end-panel'), { pointerId: 2, clientX: 40 })
    fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowRight' })
    expect(onPaneResize.mock.calls).toEqual([
      ['start-sidebar', 300],
      ['end-panel', 520],
      ['start-sidebar', 244],
    ])
  })

  it('starts from the rendered size when the host passes none, and from the passed size when it does', () => {
    const { container, split, onPaneResize } = renderShell({ style: { '--hl-app-shell-sidebar-size': '320px' } as AppShellRev7Props['style'], panelWidth: 500 })
    const rendered = (pane: string, width: number, height: number) =>
      vi.spyOn(container.querySelector(`[data-pane="${pane}"]`) as HTMLElement, 'getBoundingClientRect').mockReturnValue({ width, height } as DOMRect)
    rendered('navigation', 300, 0)
    rendered('start-sidebar', 320, 0)
    rendered('end-panel', 600, 0)
    rendered('bottom-panel', 0, 300)
    fireEvent.keyDown(split('rail'), { key: 'ArrowRight' })
    fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowRight' })
    fireEvent.keyDown(split('end-panel'), { key: 'ArrowLeft' })
    fireEvent.keyDown(split('bottom-panel'), { key: 'ArrowUp' })
    fireEvent.pointerDown(split('start-sidebar'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('start-sidebar'), { pointerId: 1, clientX: 10 })
    expect(onPaneResize.mock.calls).toEqual([
      ['rail', 316],
      ['start-sidebar', 336],
      ['end-panel', 516],
      ['bottom-panel', 316],
      ['start-sidebar', 330],
    ])
  })

  it('ignores moves from another pointer and moves after the pointer is released', () => {
    const { split, onPaneResize } = renderShell()
    const el = split('start-sidebar')
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 40 })
    fireEvent.pointerDown(el, { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(el, { pointerId: 2, clientX: 40 })
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 40 })
    expect(onPaneResize).not.toHaveBeenCalled()
  })

  it('folds the rail when dragged below 150 and ends the drag', () => {
    const { split, onPaneResize, onRailLabelsChange } = renderShell()
    fireEvent.pointerDown(split('rail'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('rail'), { pointerId: 1, clientX: -87 })
    fireEvent.pointerMove(split('rail'), { pointerId: 1, clientX: 0 })
    expect(onRailLabelsChange.mock.calls).toEqual([[false]])
    expect(onPaneResize).not.toHaveBeenCalled()
  })

  it('stays labelled at exactly 150, clamping to 180', () => {
    const { split, onPaneResize, onRailLabelsChange } = renderShell()
    fireEvent.pointerDown(split('rail'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('rail'), { pointerId: 1, clientX: -86 })
    expect(onRailLabelsChange).not.toHaveBeenCalled()
    expect(onPaneResize.mock.calls).toEqual([['rail', 180]])
  })

  it('unfolds a folded rail at 180 when dragged past 150', () => {
    const { split, onPaneResize, onRailLabelsChange } = renderShell({ railLabels: false })
    fireEvent.pointerDown(split('rail'), { button: 0, pointerId: 1, clientX: 0 })
    fireEvent.pointerMove(split('rail'), { pointerId: 1, clientX: 86 })
    expect(onPaneResize).not.toHaveBeenCalled()
    fireEvent.pointerMove(split('rail'), { pointerId: 1, clientX: 87 })
    expect(onPaneResize.mock.calls).toEqual([['rail', 180]])
    expect(onRailLabelsChange.mock.calls).toEqual([[true]])
  })

  it('steps by 16 with the arrows, 64 with Shift, and goes to min and max with Home and End', () => {
    const { split, onPaneResize } = renderShell({ navWidth: 300, panelWidth: 500, bottomWidth: 200 })
    fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowRight' })
    fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowLeft', shiftKey: true })
    fireEvent.keyDown(split('start-sidebar'), { key: 'Home' })
    fireEvent.keyDown(split('end-panel'), { key: 'ArrowLeft' })
    fireEvent.keyDown(split('end-panel'), { key: 'End' })
    fireEvent.keyDown(split('bottom-panel'), { key: 'ArrowUp' })
    fireEvent.keyDown(split('bottom-panel'), { key: 'ArrowDown' })
    fireEvent.keyDown(split('bottom-panel'), { key: 'End' })
    fireEvent.keyDown(split('rail'), { key: 'End' })
    expect(onPaneResize.mock.calls).toEqual([
      ['start-sidebar', 316],
      ['start-sidebar', 236],
      ['start-sidebar', 200],
      ['end-panel', 516],
      ['end-panel', 900],
      ['bottom-panel', 216],
      ['bottom-panel', 184],
      ['bottom-panel', 520],
      ['rail', 360],
    ])
  })

  it('prevents the default only for keys it handles, and leaves Mod chords and other keys alone', () => {
    const { split, onPaneResize } = renderShell()
    expect(fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowRight' })).toBe(false)
    expect(fireEvent.keyDown(split('start-sidebar'), { key: 'Tab' })).toBe(true)
    expect(fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowUp' })).toBe(true)
    expect(fireEvent.keyDown(split('start-sidebar'), { key: 'ArrowRight', ctrlKey: true })).toBe(true)
    expect(onPaneResize).toHaveBeenCalledTimes(1)
  })

  it('folds the rail with Home', () => {
    const { split, onRailLabelsChange, onPaneResize } = renderShell()
    fireEvent.keyDown(split('rail'), { key: 'Home' })
    expect(onRailLabelsChange.mock.calls).toEqual([[false]])
    expect(onPaneResize).not.toHaveBeenCalled()
  })

  it('resets each pane to its default on double-click, unfolding a folded rail', () => {
    const { split, onPaneResize, onRailLabelsChange } = renderShell({ railLabels: false, railWidth: 300, navWidth: 300, panelWidth: 700, bottomWidth: 400 })
    for (const pane of ['rail', 'start-sidebar', 'end-panel', 'bottom-panel']) fireEvent.doubleClick(split(pane))
    expect(onPaneResize.mock.calls).toEqual([
      ['rail', 236],
      ['start-sidebar', 260],
      ['end-panel', 480],
      ['bottom-panel', 220],
    ])
    expect(onRailLabelsChange.mock.calls).toEqual([[true]])
  })

  it('resets with Enter, and does not report an unchanged rail fold', () => {
    const { split, onPaneResize, onRailLabelsChange } = renderShell({ railWidth: 300 })
    fireEvent.keyDown(split('rail'), { key: 'Enter' })
    expect(onPaneResize.mock.calls).toEqual([['rail', 236]])
    expect(onRailLabelsChange).not.toHaveBeenCalled()
  })
})
