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

  it('names the close mark with the caller closeLabel', () => {
    render(<Tabs closeLabel={label => `Fermer ${label}`} items={items} label="Onglets">Body</Tabs>)
    expect(document.querySelector('.hl-tabs__close[aria-label="Fermer Pilot"]')).toHaveAttribute('title', 'Fermer Pilot')
  })

  it('renders the item icon hidden from assistive technology', () => {
    render(<Tabs items={[{ id: 'a', label: 'A', icon: <svg data-testid="icon" /> }]} label="Open tabs">Body</Tabs>)
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('tab', { name: 'A' })).toBeInTheDocument()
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
