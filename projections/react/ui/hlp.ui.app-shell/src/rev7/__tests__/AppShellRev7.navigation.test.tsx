import { fireEvent, render, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AppShellRev7 } from '../AppShellRev7'

it('mounts only supplied navigation zones in the canonical order', () => {
  const select = vi.fn()
  const { container, rerender } = render(<AppShellRev7 shellId="zones" />)
  expect(container.querySelector('[data-pane="navigation"]')).toBeNull()
  rerender(<AppShellRev7 shellId="zones" onSelectWorkspace={select} navigationZones={{
    workspaces: [{ id: 'work', label: 'Work' }, { id: 'people', label: 'People' }], activeWorkspaceId: 'work',
    suggested: <button type="button">Suggestion</button>, recent: <button type="button">Recent record</button>,
    modeSwitch: <button type="button">Mode</button>, createGuidance: <span>Not available in past view</span>,
  }} />)
  const nav = within(container).getByRole('navigation')
  expect([...nav.querySelectorAll('[data-navigation-zone]')].map(node => node.getAttribute('data-navigation-zone')))
    .toEqual(['mode-switch', 'create', 'workspaces', 'recent', 'suggested'])
  expect(within(nav).queryByRole('button', { name: 'Create' })).toBeNull()
  expect(within(nav).getByText('Not available in past view')).toBeTruthy()
  expect(within(nav).getByRole('button', { name: 'Work' }).getAttribute('aria-current')).toBe('page')
  fireEvent.click(within(nav).getByRole('button', { name: 'People' }))
  expect(select).toHaveBeenCalledExactlyOnceWith('people')
  rerender(<AppShellRev7 shellId="zones" navigationZones={{ workspaces: [{ id: 'work', label: 'Work' }] }} />)
  expect(container.querySelector('[data-pane="navigation"]')).toBeNull()
})
