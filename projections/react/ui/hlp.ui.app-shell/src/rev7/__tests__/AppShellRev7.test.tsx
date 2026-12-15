import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppShellRev7 } from '../AppShellRev7'
import fixture from '../../../../../../../conformance/hlp.ui.app-shell/rev7/geometry-cases.json'
import { REV7_PANE_ORDER, REV7_SHELL_BUDGETS, resolveRev7ShellGeometry, validateRev7ShellId } from '../shell-layout-state'

function semanticMains(container: Element) {
  return Array.from(container.querySelectorAll('main, [role]')).filter(element => {
    const role = element.getAttribute('role')?.trim().split(/\s+/)[0]
    return role ? role === 'main' : element.tagName === 'MAIN'
  })
}

describe('hlp.ui.app-shell rev7', () => {
  it('owns the only main landmark with and without page content', () => {
    const panes = { navigation: <span>Navigation</span>, banner: <span>Banner</span>, infobar: <span>Infobar</span>,
      startSidebar: <span>Start</span>, endSidebar: <span>End sidebar</span>, endPanel: <span>End panel</span>, bottomPanel: <span>Bottom</span> }
    const { container, rerender } = render(<AppShellRev7 shellId="s" {...panes} main={<div dangerouslySetInnerHTML={{ __html: fixture.mainContent }} />} />)
    const mains = () => semanticMains(container)
    expect(mains()).toHaveLength(1)
    expect(within(container).queryAllByRole('main')).toHaveLength(1)
    expect(mains()[0].querySelector('article h1')?.textContent).toBe('Work orders')
    rerender(<AppShellRev7 shellId="s" {...panes} />)
    expect(mains()).toHaveLength(1)
    expect(within(container).queryAllByRole('main')).toHaveLength(1)
    expect(container.querySelector('article')).toBeNull()
  })

  it('counts an empty role on main and only the first role token', () => {
    const { container } = render(<div><main role="" /><div role="region main" /><div role="main region" /></div>)
    expect(semanticMains(container)).toHaveLength(2)
  })

  it('enforces app-shell-id-required for invalid shellId values', () => {
    expect(() => validateRev7ShellId('harness-v7')).not.toThrow()
    expect(() => validateRev7ShellId('')).toThrow('app-shell-id-required')
    expect(() => validateRev7ShellId('Invalid_Id')).toThrow('app-shell-id-required')
    expect(() => render(<AppShellRev7 shellId="BAD" />)).toThrow('app-shell-id-required')
  })

  it('renders all 8 panes in canonical semantic DOM and focus order', () => {
    const { container } = render(
      <AppShellRev7
        shellId="harness-v7"
        navigation={<nav className="v7-rail" aria-label="Navigation"><button type="button">Nav btn</button></nav>}
        banner={<header className="v7-top"><button type="button">Banner btn</button></header>}
        infobar={<button type="button">Infobar btn</button>}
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
      'Infobar btn',
      'Start btn',
      'Main btn',
      'End sidebar btn',
      'End panel btn',
      'Bottom btn',
    ])
    expect(REV7_PANE_ORDER).toEqual([
      'navigation',
      'banner',
      'infobar',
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
    expect(root).toHaveAttribute('data-past', 'true')
    expect(container.querySelectorAll('.hl-app-shell__ghost')).toHaveLength(3)
    expect(screen.getAllByRole('status').map(node => node.textContent)).toContain('Switched to historical snapshot')

    fireEvent.keyDown(root, { key: 'Escape' })
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  // The rev7 authority stylesheet (specs/modules/ui/hlp.ui.app-shell/rev7/style.css) styles these elements, scoped
  // to data-revision="7"; the literals below are its selectors, so a markup drift leaves this test red.
  it('emits the authority stylesheet structure: root attributes, one element per pane, overlay and live region', () => {
    const { container } = render(
      <AppShellRev7
        shellId="s"
        className="host"
        railMode="settings"
        railLabels={false}
        endPanelOverlay
        bottomWidth={320}
        navigation={<span>n</span>}
        banner={<span>b</span>}
        infobar={<span>i</span>}
        startSidebar={<span>s</span>}
        main={<span>m</span>}
        endSidebar={<span>e</span>}
        endPanel={<span>p</span>}
        bottomPanel={<span>t</span>}
        liveAnnouncement="Saved"
      />,
    )

    const root = container.firstElementChild!
    expect(root).toHaveAttribute('class', 'hl-app-shell host')
    expect(root).toHaveAttribute('data-revision', '7')
    expect(root).toHaveAttribute('data-rail-mode', 'settings')
    expect(root).toHaveAttribute('data-rail-labels', 'false')
    expect(root.getAttribute('style')).toContain('--hl-app-shell-bottom-size: 320px')
    expect(Array.from(container.querySelectorAll('[data-pane]')).map(node => [node.getAttribute('data-pane'), node.className])).toEqual([
      ['navigation', 'hl-app-shell__rail'],
      ['banner', 'hl-app-shell__banner'],
      ['infobar', 'hl-app-shell__infobar'],
      ['start-sidebar', 'hl-app-shell__start-sidebar'],
      ['main', 'hl-app-shell__body'],
      ['end-sidebar', 'hl-app-shell__end-sidebar'],
      ['end-panel', 'hl-app-shell__end-panel'],
      ['bottom-panel', 'hl-app-shell__bottom-panel'],
    ])
    expect(container.querySelector('.hl-app-shell__end-panel')).toHaveAttribute('data-overlay', 'true')
    expect(container.querySelector('[role="status"]')).toHaveClass('hl-app-shell__live')
  })

  it('leaves out empty panes and drops the rail in no-rail mode', () => {
    const { container } = render(<AppShellRev7 shellId="s" railMode="no-rail" navigation={<span>n</span>} main={<span>m</span>} />)
    expect(Array.from(container.querySelectorAll('[data-pane]')).map(node => node.getAttribute('data-pane'))).toEqual(['main'])
    expect(container.querySelector('[data-past]')).toBeNull()
    expect(container.querySelector('[data-overlay]')).toBeNull()
  })
  it('omits a pane whose content is null or false, as Blazor omits a null RenderFragment', () => {
    const open = false
    const { container } = render(
      <AppShellRev7 shellId="harness-v7" main={<p>Main</p>} navigation={null} banner={false} infobar={null}
        startSidebar={open && <p>Start</p>} endSidebar={null} endPanel={open ? <p>Panel</p> : null} bottomPanel={false} />,
    )
    expect(Array.from(container.querySelectorAll('[data-pane]')).map(node => node.getAttribute('data-pane'))).toEqual(['main'])
    expect(container.querySelector('nav')).toBeNull()
  })
})
