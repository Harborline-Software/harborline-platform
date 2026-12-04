import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { act, fireEvent, render, screen } from '@testing-library/react'
import type * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Tabs } from '../Tabs'
import { qualityCases } from './fixtures'

const items = [{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }]

describe('Tabs React projection', () => {
  it('repositions close controls when the strip resizes', () => {
    let resize: (target: Element) => void = () => {}
    vi.stubGlobal('ResizeObserver', class {
      targets = new Set<Element>()
      constructor(callback: ResizeObserverCallback) { resize = target => { if (this.targets.has(target)) callback([], this as unknown as ResizeObserver) } }
      observe(target: Element) { this.targets.add(target) }
      disconnect() { this.targets.clear() }
    })
    try {
      const { container } = render(<Tabs items={items} label="Open tabs" leading={<span>Leading</span>} />)
      const strip = container.querySelector<HTMLElement>('.hl-tabs__strip')!
      const list = screen.getByRole('tablist')
      const layer = container.querySelector<HTMLElement>('.hl-tabs__closes')!
      vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0 } as DOMRect)
      vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 30, width: 100, height: 30 } as DOMRect)
      resize(strip)
      expect(layer.style.top).toBe('30px')
    } finally { vi.unstubAllGlobals() }
  })
  it('does not reveal the selected tab when a strip slot changes', async () => {
    const { container } = render(<Tabs items={items} label="Open tabs" leading={<span>Leading</span>} trailing={<span>Trailing</span>} />)
    const list = screen.getByRole('tablist')
    const tab = screen.getByRole('tab', { name: 'Tasks' })
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, top: 0, bottom: 30, width: 100, height: 30 } as DOMRect)
    vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue({ left: -40, right: -10, top: 0, bottom: 30, width: 30, height: 30 } as DOMRect)
    const scroll = vi.fn()
    list.scrollTo = scroll
    await act(async () => {
      container.querySelector('.hl-tabs__leading')!.append(document.createElement('span'))
      container.querySelector('.hl-tabs__trailing')!.append(document.createElement('span'))
    })
    expect(scroll).not.toHaveBeenCalled()
    await act(async () => { tab.append(document.createElement('span')) })
    expect(scroll).toHaveBeenCalledOnce()
  })
  it('puts tabs directly in the tablist and uses one valid panel label reference', () => {
    render(<Tabs items={[{ id: 'a b', label: 'A' }, { id: 'a%20b', label: 'B' }]} label="Open tabs">Body</Tabs>)
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map(tab => tab.parentElement?.getAttribute('role'))).toEqual(['tablist', 'tablist'])
    expect(tabs[0].id).not.toContain(' ')
    expect(tabs[0].id).not.toBe(tabs[1].id)
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[0].id)
  })
  it('renders distinct malformed UTF-16 ids and associates the panel', () => {
    render(<Tabs items={[{ id: '\uD800', label: 'A' }, { id: '\uD801', label: 'B' }]} label="Open tabs">Body</Tabs>)
    const tabs = screen.getAllByRole('tab')
    expect(tabs[0].id).not.toBe(tabs[1].id)
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[0].id)
  })
  it('restores the selected tab stop after focus leaves', () => {
    render(<><Tabs activation="manual" items={items} label="Open tabs">Body</Tabs><button>Outside</button></>)
    const tasks = screen.getByRole('tab', { name: 'Tasks' })
    const pilot = screen.getByRole('tab', { name: 'Pilot' })
    fireEvent.focus(tasks)
    fireEvent.keyDown(tasks, { key: 'ArrowRight' })
    fireEvent.blur(pilot, { relatedTarget: screen.getByRole('button', { name: 'Outside' }) })
    expect([tasks.tabIndex, pilot.tabIndex]).toEqual([0, -1])
  })
  it('selects and focuses the next tab on an arrow key', () => {
    const onValueChange = vi.fn()
    render(<Tabs items={items} label="Open tabs" onValueChange={onValueChange}>Body</Tabs>)
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Tasks' }), { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: 'Pilot' })).toHaveFocus()
    expect(onValueChange).toHaveBeenCalledWith('pilot')
  })
  it('moves the roving tab stop with focus in RTL manual activation', () => {
    render(<Tabs activation="manual" dir="rtl" items={items} label="Open tabs">Body</Tabs>)
    const tasks = screen.getByRole('tab', { name: 'Tasks' })
    const pilot = screen.getByRole('tab', { name: 'Pilot' })
    tasks.focus()
    fireEvent.keyDown(tasks, { key: 'ArrowLeft' })
    expect(pilot).toHaveFocus()
    expect([tasks.tabIndex, pilot.tabIndex]).toEqual([-1, 0])
    expect(tasks).toHaveAttribute('aria-selected', 'true')
  })
  it('offers each close control to keyboard users without activating its tab', () => {
    const onClose = vi.fn()
    const onValueChange = vi.fn()
    render(<Tabs items={items} label="Open tabs" onClose={onClose} onValueChange={onValueChange}>Body</Tabs>)
    const close = screen.getByRole('button', { name: 'Close Pilot' })
    expect(close.tabIndex).toBe(0)
    fireEvent.click(close)
    expect(onClose).toHaveBeenCalledWith('pilot')
    expect(onValueChange).not.toHaveBeenCalled()
  })
  it('has one close control per closable tab when one is selected', () => {
    render(<Tabs items={[{ id: 'pilot', label: 'Pilot', closable: true }, { id: 'meeting', label: 'Meeting', closable: true }]} label="Open tabs">Body</Tabs>)
    expect(screen.getAllByRole('button', { name: 'Close Pilot' })).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Close Meeting' })).toHaveLength(1)
  })

  it('withholds the browser default only for the keys it handles, and stops no propagation', () => {
    const outer = vi.fn((event: React.KeyboardEvent) => event.defaultPrevented)
    render(<div onKeyDown={outer}><Tabs items={items} label="Open tabs">Body</Tabs></div>)
    for (const key of ['Escape', 'Tab', 'a', 'ArrowRight']) fireEvent.keyDown(document.activeElement === document.body ? screen.getByRole('tab', { name: 'Tasks' }) : document.activeElement!, { key })
    expect(outer.mock.results.map(result => result.value)).toEqual([false, false, false, true])
  })

  it('names the close button with the caller closeLabel', () => {
    render(<Tabs closeLabel={label => `Fermer ${label}`} defaultValue="pilot" items={items} label="Onglets">Body</Tabs>)
    expect(screen.getAllByRole('button', { name: 'Fermer Pilot' })).toHaveLength(1)
  })

  it('renders the item icon hidden from assistive technology', () => {
    render(<Tabs items={[{ id: 'a', label: 'A', icon: <svg data-testid="icon" /> }]} label="Open tabs">Body</Tabs>)
    expect(screen.getByTestId('icon').parentElement).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByRole('tab', { name: 'A' })).toBeInTheDocument()
  })

  it('renders no icon wrapper for a boolean icon', () => {
    const { container } = render(<Tabs items={[{ id: 'a', label: 'A', icon: false, trailingIcon: true }]} label="Open tabs">Body</Tabs>)
    expect(container.querySelectorAll('.hl-tabs__icon')).toHaveLength(0)
  })

  it('never lets the hidden close mark take focus, and a mark click moves focus to the tab then selected', () => {
    const three = [{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }, { id: 'meeting', label: 'Meeting', closable: true }]
    const onClose = vi.fn()
    const { container, rerender } = render(<Tabs items={three} label="Open tabs" onClose={onClose} value="pilot">Body</Tabs>)
    const marks = () => [...container.querySelectorAll<HTMLButtonElement>('.hl-tabs__close')]
    // fireEvent returns false when the default (focusing the pressed button) was withheld.
    expect(fireEvent.mouseDown(marks()[0])).toBe(false)
    fireEvent.click(marks()[0])
    expect(onClose).toHaveBeenLastCalledWith('pilot')
    expect(screen.getByRole('tab', { name: 'Meeting' })).toHaveFocus()
    rerender(<Tabs items={[three[0], three[2]]} label="Open tabs" onClose={onClose} value="tasks">Body</Tabs>)
    fireEvent.click(marks()[0])
    expect(onClose).toHaveBeenLastCalledWith('meeting')
    expect(screen.getByRole('tab', { name: 'Tasks' })).toHaveFocus()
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

  it('leaves a key pressed with Alt, Ctrl or Meta to the browser', () => {
    const outer = vi.fn((event: React.KeyboardEvent) => event.defaultPrevented)
    const onValueChange = vi.fn()
    const onClose = vi.fn()
    render(<div onKeyDown={outer}><Tabs defaultValue="pilot" items={items} label="Open tabs" onClose={onClose} onValueChange={onValueChange}>Body</Tabs></div>)
    const pilot = screen.getByRole('tab', { name: 'Pilot' })
    fireEvent.keyDown(pilot, { key: 'ArrowLeft', altKey: true })
    fireEvent.keyDown(pilot, { key: 'ArrowLeft', metaKey: true })
    fireEvent.keyDown(pilot, { key: 'Home', ctrlKey: true })
    fireEvent.keyDown(pilot, { key: 'Backspace', ctrlKey: true })
    expect(outer.mock.results.map(result => result.value)).toEqual([false, false, false, false])
    expect(onValueChange).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByRole('tab', { name: 'Tasks' })).not.toHaveFocus()
  })

  it('keeps the initial uncontrolled selection when the items reorder', () => {
    const tasks = { id: 'tasks', label: 'Tasks' }
    const pilot = { id: 'pilot', label: 'Pilot' }
    const { rerender } = render(<Tabs items={[tasks, pilot]} label="Open tabs">Body</Tabs>)
    rerender(<Tabs items={[pilot, tasks]} label="Open tabs">Body</Tabs>)
    expect(screen.getByRole('tab', { selected: true })).toHaveTextContent('Tasks')
  })

  it('reveals the selected tab when new tabs replace the list', async () => {
    const original = HTMLElement.prototype.scrollTo
    const scrollTo = vi.fn()
    HTMLElement.prototype.scrollTo = scrollTo
    const rects = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'tablist') return { left: 0, right: 400, top: 0, bottom: 40 } as DOMRect
      return (this.textContent === 'Meeting' ? { left: 500, right: 600, top: 0, bottom: 40 } : { left: 0, right: 100, top: 0, bottom: 40 }) as DOMRect
    })
    try {
      const { rerender } = render(<Tabs items={[{ id: 'tasks', label: 'Tasks' }]} label="Open tabs">Body</Tabs>)
      rerender(<Tabs items={[{ id: 'meeting', label: 'Meeting' }]} label="Open tabs">Body</Tabs>)
      await act(() => new Promise(resolve => setTimeout(resolve)))
      expect(scrollTo).toHaveBeenLastCalledWith({ left: 200, behavior: 'auto' })
    } finally {
      rects.mockRestore()
      HTMLElement.prototype.scrollTo = original
    }
  })

  it('hides the scrollbar of an overflowing strip, which still scrolls', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const list = css.match(/\n\.hl-tabs__list \{([^}]*)\}/)?.[1] ?? ''
    expect(list).toContain('overflow-x: auto;')
    expect(list).toContain('scrollbar-width: none;')
    expect(css).toMatch(/\n\.hl-tabs__list::-webkit-scrollbar \{\s*display: none;\s*\}/)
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
