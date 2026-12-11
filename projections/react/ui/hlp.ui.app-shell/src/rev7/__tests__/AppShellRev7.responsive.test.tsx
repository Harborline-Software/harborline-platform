import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppShellRev7, type AppShellRev7Props } from '../AppShellRev7'

let deliverWidth: (width: number) => void
let observed: Element
const disconnect = vi.fn()

function renderMeasured(props: Partial<AppShellRev7Props> = {}) {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) {
      deliverWidth = width => act(() => callback([{ contentRect: { width } } as ResizeObserverEntry], this as ResizeObserver))
    }
    observe(target: Element) { observed = target }
    disconnect() { disconnect() }
  })
  const view = render(<AppShellRev7 shellId="test" navigation={<button>Home</button>} startSidebar="Places"
    endSidebar={<button>Related record</button>} main="Work" {...props} />)
  const shell = view.container.querySelector('[data-shell-id="test"]')!
  expect(observed).toBe(shell)
  return { ...view, shell }
}
afterEach(() => { vi.unstubAllGlobals(); disconnect.mockClear() })

it('docks the End panel at 1180 CSS px of the shell, not the window', () => {
  const { shell, unmount } = renderMeasured({ endPanel: 'Panel', onPaneResize: vi.fn() })
  const panel = shell.querySelector('[data-pane="end-panel"]')
  deliverWidth(1179)
  expect(panel).toHaveAttribute('data-overlay', 'true')
  expect(shell.querySelector('[data-split="end-panel"]')).toBeNull()
  deliverWidth(1180)
  expect(panel).not.toHaveAttribute('data-overlay')
  expect(shell.querySelector('[data-split="end-panel"]')).not.toBeNull()
  unmount()
  expect(disconnect).toHaveBeenCalledOnce()
})

it.each([[1248, undefined], [1728, 'Panel']])('inlines details at %i CSS px with Start sidebar present', (boundary, endPanel) => {
  const { shell } = renderMeasured({ endPanel })
  deliverWidth(boundary - 1)
  expect(shell).toHaveAttribute('data-end-sidebar-mode', 'popover')
  expect(screen.queryByRole('button', { name: 'Related record' })).not.toBeInTheDocument()
  deliverWidth(boundary)
  expect(shell).toHaveAttribute('data-end-sidebar-mode', 'inline')
  expect(screen.getByRole('button', { name: 'Related record' })).toBeVisible()
})

it('retains the same End sidebar node across inline and overlay, closes it and returns focus', () => {
  const onEscape = vi.fn()
  renderMeasured({ onEscape })
  const record = screen.getByRole('button', { name: 'Related record' })
  deliverWidth(1000)
  const trigger = screen.getByRole('button', { name: 'End sidebar' })
  fireEvent.click(trigger)
  const panel = screen.getByRole('dialog', { name: 'End sidebar' })
  expect(panel).toHaveFocus()
  expect(within(panel).getByRole('button', { name: 'Related record' })).toBe(record)
  fireEvent.keyDown(record, { key: 'Escape' })
  expect(onEscape).not.toHaveBeenCalled()
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Close End sidebar' }))
  expect(trigger).toHaveFocus()
  deliverWidth(1248)
  expect(screen.getByRole('button', { name: 'Related record' })).toBe(record)
})

it('at phone width keeps pack destinations live while sidebar is closed, and preserves the selected destination when widened', () => {
  function Destinations() {
    const [selected, select] = useState('Campus')
    return <nav aria-label="Destinations">{['Campus', 'Clinic'].map(name =>
      <button key={name} aria-pressed={name === selected} onClick={() => select(name)}>{name}</button>)}</nav>
  }
  const { shell } = renderMeasured({ navigation: <Destinations />, onPaneResize: vi.fn() })
  const clinic = screen.getByRole('button', { name: 'Clinic' })
  deliverWidth(640)
  expect(shell).toHaveAttribute('data-frame', 'phone')
  expect(shell.querySelector('[role="separator"]')).toBeNull()
  expect(screen.queryByRole('navigation', { name: 'Start sidebar' })).not.toBeInTheDocument()
  const startTrigger = screen.getByRole('button', { name: 'Start sidebar' })
  fireEvent.click(startTrigger)
  expect(screen.getByRole('dialog', { name: 'Start sidebar' })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(startTrigger).toHaveFocus()
  fireEvent.click(clinic)
  expect(clinic).toHaveAttribute('aria-pressed', 'true')
  deliverWidth(641)
  expect(shell).toHaveAttribute('data-frame', 'desktop')
  expect(screen.getByRole('button', { name: 'Clinic' })).toBe(clinic)
  expect(clinic).toHaveAttribute('aria-pressed', 'true')
})


it.each([
  { name: 'Start sidebar', pane: 'start-sidebar', threshold: 641, close: 'Back', content: 'Locations' },
  { name: 'End sidebar', pane: 'end-sidebar', threshold: 1248, close: 'Close End sidebar', content: 'Related record' },
])('moves focus to the surviving $name control on resize without stealing surviving content focus', ({ name, pane, threshold, close, content }) => {
  const { shell } = renderMeasured({ startSidebar: <button>Locations</button> })
  const sidebar = shell.querySelector<HTMLElement>(`[data-pane="${pane}"]`)!
  const item = screen.getByRole('button', { name: content })
  item.focus()
  deliverWidth(threshold - 1)
  expect(screen.getByRole('button', { name })).toHaveFocus()
  deliverWidth(threshold)
  expect(sidebar).toHaveFocus()

  item.focus()
  deliverWidth(threshold - 1)
  const trigger = screen.getByRole('button', { name })
  expect(trigger).toHaveFocus()
  fireEvent.click(trigger)
  screen.getByRole('button', { name: close }).focus()
  deliverWidth(threshold)
  expect(sidebar).toHaveFocus()

  deliverWidth(threshold - 1)
  fireEvent.click(screen.getByRole('button', { name }))
  item.focus()
  deliverWidth(threshold)
  expect(item).toHaveFocus()
})
