import { fireEvent, render, screen } from '@testing-library/react'
import type * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Tabs } from '../Tabs'
import { qualityCases } from './fixtures'

const items = [{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }]

describe('Tabs React projection', () => {
  it('withholds the browser default only for the keys it handles, and stops no propagation', () => {
    const outer = vi.fn((event: React.KeyboardEvent) => event.defaultPrevented)
    render(<div onKeyDown={outer}><Tabs items={items} label="Open tabs">Body</Tabs></div>)
    for (const key of ['Escape', 'Tab', 'a', 'ArrowRight']) fireEvent.keyDown(document.activeElement === document.body ? screen.getByRole('tab', { name: 'Tasks' }) : document.activeElement!, { key })
    expect(outer.mock.results.map(result => result.value)).toEqual([false, false, false, true])
  })

  it('names the close button with the caller closeLabel', () => {
    render(<Tabs closeLabel={label => `Fermer ${label}`} defaultValue="pilot" items={items} label="Onglets">Body</Tabs>)
    expect(screen.getByRole('button', { name: 'Fermer Pilot' })).toHaveClass('hl-tabs__close-selected')
  })

  it('renders the item icon hidden from assistive technology', () => {
    render(<Tabs items={[{ id: 'a', label: 'A', icon: <svg data-testid="icon" /> }]} label="Open tabs">Body</Tabs>)
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('tab', { name: 'A' })).toBeInTheDocument()
  })

  it('renders no slot wrapper for an absent, null or boolean slot', () => {
    const { container } = render(<Tabs items={items} label="Open tabs" leading={false} trailing={null}>Body</Tabs>)
    expect(container.querySelectorAll('.hl-tabs__leading, .hl-tabs__trailing')).toHaveLength(0)
  })

  it('withholds the default of Delete and Backspace only on a closable tab', () => {
    const outer = vi.fn((event: React.KeyboardEvent) => event.defaultPrevented)
    render(<div onKeyDown={outer}><Tabs defaultValue="tasks" items={[{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }]} label="Open tabs" onClose={() => undefined}>Body</Tabs></div>)
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Tasks' }), { key: 'Backspace' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Tasks' }), { key: 'Delete' })
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Pilot' }), { key: 'Backspace' })
    expect(outer.mock.results.map(result => result.value)).toEqual([false, false, true])
    expect(screen.getAllByRole('tab').map(tab => tab.getAttribute('data-handled-keys'))).toEqual(['ArrowLeft ArrowRight Home End', 'ArrowLeft ArrowRight Home End Delete Backspace'])
  })

  it('refuses duplicate ids', () => {
    const silence = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => render(<Tabs items={[{ id: 'a', label: 'A' }, { id: 'a', label: 'B' }]} label="Open tabs">Body</Tabs>)).toThrow('duplicate-tab-id')
    silence.mockRestore()
  })

  it('consumes every frozen quality case', () => {
    expect([...new Set(qualityCases.map(value => value.id))]).toEqual([
      'tabs.quality.relationships',
      'tabs.quality.keyboard',
      'tabs.quality.focus',
      'tabs.quality.reflow',
      'tabs.quality.caller-copy',
      'tabs.quality.rtl',
      'tabs.quality.light-dark',
      'tabs.quality.tokens',
      'tabs.quality.forced-colors',
      'tabs.quality.visual-parity',
    ])
  })
})
