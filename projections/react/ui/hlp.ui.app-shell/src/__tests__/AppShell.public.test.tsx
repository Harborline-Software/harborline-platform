import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AppShell } from '../index'

// ADR-0200 and T-1306 promotion: the unversioned frame owns Main and the eight named panes.
describe('canonical AppShell', () => {
  it('renders the V7 frame with one Main landmark', () => {
    const { container } = render(<AppShell shellId="public-shell" navigation={<span>Navigation</span>}
      banner={<span>Banner</span>} infobar={<span>Infobar</span>} startSidebar={<span>Start sidebar</span>}
      main={<article>Work orders</article>} endSidebar={<span>End sidebar</span>} endPanel={<span>End panel</span>}
      bottomPanel={<span>Bottom panel</span>} />)
    expect(container.querySelector('[data-shell-id="public-shell"]')).toHaveAttribute('data-revision', '7')
    expect(screen.getAllByRole('main')).toHaveLength(1)
    expect(screen.getByRole('main')).toHaveTextContent('Work orders')
    expect(Array.from(container.querySelectorAll('[data-pane]')).map(node => node.getAttribute('data-pane')))
      .toEqual(['navigation', 'banner', 'infobar', 'start-sidebar', 'main', 'end-sidebar', 'end-panel', 'bottom-panel'])
  })

  it('forwards one selected workspace and one closed panel through the public entry', () => {
    const select = vi.fn(), close = vi.fn()
    render(<AppShell shellId="public-actions" navigationZones={{ workspaces: [{ id: 'planning', label: 'Planning' }] }}
      onSelectWorkspace={select} openEndPanels={[{ id: 'notes', title: 'Notes', minHeight: 110, body: <p>Notes body</p> }]}
      onCloseEndPanel={close} />)
    fireEvent.click(screen.getByRole('button', { name: 'Planning', exact: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Close Notes', exact: true }))
    expect(select.mock.calls).toEqual([['planning']])
    expect(close.mock.calls).toEqual([['notes']])
  })
})
