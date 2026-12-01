import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppShellRev7 } from '../AppShellRev7'
import { REV7_PANE_ORDER, REV7_SHELL_BUDGETS, resolveRev7ShellGeometry, validateRev7ShellId } from '../shell-layout-state'

describe('hlp.ui.app-shell rev7', () => {
  it('enforces app-shell-id-required for invalid shellId values', () => {
    expect(() => validateRev7ShellId('harness-v7')).not.toThrow()
    expect(() => validateRev7ShellId('')).toThrow('app-shell-id-required')
    expect(() => validateRev7ShellId('Invalid_Id')).toThrow('app-shell-id-required')
    expect(() => render(<AppShellRev7 shellId="BAD" />)).toThrow('app-shell-id-required')
  })

  it('renders all 7 panes in canonical semantic DOM and focus order', () => {
    const { container } = render(
      <AppShellRev7
        shellId="harness-v7"
        navigation={<nav className="v7-rail" aria-label="Navigation"><button type="button">Nav btn</button></nav>}
        banner={<header className="v7-top"><button type="button">Banner btn</button></header>}
        startSidebar={<button type="button">Start btn</button>}
        main={<button type="button">Main btn</button>}
        endSidebar={<aside className="v7-details-in" aria-label="Details"><button type="button">End sidebar btn</button></aside>}
        endPanel={<aside className="v7-panel" aria-label="End panel"><button type="button">End panel btn</button></aside>}
        bottomPanel={<section className="v7-bottom" aria-label="Bottom panel"><button type="button">Bottom btn</button></section>}
      />,
    )

    const root = container.querySelector('[data-shell-id="harness-v7"]')
    expect(root).toHaveAttribute('data-revision', '7')
    expect(root).toHaveAttribute('data-hl-ui', 'app-shell-rev7')

    const labels = Array.from(container.querySelectorAll('button')).map(btn => btn.textContent)
    expect(labels).toEqual([
      'Nav btn',
      'Banner btn',
      'Start btn',
      'Main btn',
      'End sidebar btn',
      'End panel btn',
      'Bottom btn',
    ])
    expect(REV7_PANE_ORDER).toEqual([
      'navigation',
      'banner',
      'start-sidebar',
      'main',
      'end-sidebar',
      'end-panel',
      'bottom-panel',
    ])
  })

  it('computes rev7 responsive docking, rail width, inline details lane, and phone breakpoint accurately', () => {
    expect(REV7_SHELL_BUDGETS.expandedRailWidthPx).toBe(236)
    expect(REV7_SHELL_BUDGETS.compactRailWidthPx).toBe(64)
    expect(REV7_SHELL_BUDGETS.panelDockMinMainPlusPanelWidthPx).toBe(944)
    expect(REV7_SHELL_BUDGETS.phoneBreakpointMaxPx).toBe(640)

    const desktop = resolveRev7ShellGeometry({ hostWidth: 1440, railVisible: true, railLabels: true, panelOpen: true })
    expect(desktop.isPhone).toBe(false)
    expect(desktop.effectiveRailWidth).toBe(236)
    expect(desktop.panelDocked).toBe(true)
    expect(desktop.bodyWidth).toBe(1440 - 236 - 480)
    expect(desktop.endSidebarMode).toBe('popover')

    const wide = resolveRev7ShellGeometry({ hostWidth: 1800, railVisible: true, railLabels: true, panelOpen: false })
    expect(wide.endSidebarMode).toBe('inline')

    const narrowOverlay = resolveRev7ShellGeometry({ hostWidth: 1100, railVisible: true, railLabels: true, panelOpen: true })
    expect(narrowOverlay.panelDocked).toBe(false)

    const phone = resolveRev7ShellGeometry({ hostWidth: 390, railVisible: true, railLabels: true, panelOpen: true })
    expect(phone.isPhone).toBe(true)
    expect(phone.effectiveRailWidth).toBe(0)
    expect(phone.panelDocked).toBe(false)
  })

  it('renders Time Machine past depth stack, RTL dir, polite live announcements, and Escape handling', () => {
    const onEscape = vi.fn()
    const { container } = render(
      <AppShellRev7
        shellId="tm-shell"
        dir="rtl"
        past={true}
        infobar={<div className="v7-band" role="status">Viewing Oct 12</div>}
        main={<p>Historical view</p>}
        liveAnnouncement="Switched to historical snapshot"
        onEscape={onEscape}
      />,
    )

    const root = container.querySelector('[data-shell-id="tm-shell"]')!
    expect(root).toHaveAttribute('dir', 'rtl')
    expect(root).toHaveAttribute('data-past', '')
    expect(container.querySelectorAll('.v7-ghost')).toHaveLength(3)
    expect(screen.getAllByRole('status').map(node => node.textContent)).toContain('Switched to historical snapshot')

    fireEvent.keyDown(root, { key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })
})
