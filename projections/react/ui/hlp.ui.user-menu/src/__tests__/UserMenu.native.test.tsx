import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { UserMenu, userInitials, type UserMenuItem } from '../UserMenu'

const identity = { name: 'Ada Byron Lovelace', email: 'ada@example.test', role: 'Analyst' }

describe('UserMenu React projection', () => {
  it('renders the initial roving stop before effects run', () => {
    const html = renderToStaticMarkup(<UserMenu identity={identity} defaultOpen items={[{ id: 'disabled', kind: 'action', label: 'Disabled', disabled: true, onActivate: vi.fn() }, { id: 'unsafe', kind: 'link', label: 'Unsafe', destination: 'javascript:void(0)' }, { id: 'safe', kind: 'link', label: 'Safe', destination: '/safe' }]} />)
    const root = document.createElement('div')
    root.innerHTML = html
    expect(root.querySelector('[data-hl-item="safe"]')).toHaveAttribute('tabindex', '0')
  })
  it('starts an initially open menu at the first enabled safe item', async () => {
    render(<UserMenu identity={identity} defaultOpen items={[{ id: 'disabled', kind: 'action', label: 'Disabled', disabled: true, onActivate: vi.fn() }, { id: 'unsafe', kind: 'link', label: 'Unsafe', destination: 'javascript:void(0)' }, { id: 'safe', kind: 'link', label: 'Safe', destination: '/safe' }]} />)
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Safe' })).toHaveAttribute('tabindex', '0'))
    expect(screen.getByRole('menuitem', { name: 'Disabled' })).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('menuitem', { name: 'Unsafe' })).toHaveAttribute('tabindex', '-1')
  })
  it('uses native tab order and shared attributes in custom menus', () => {
    render(<UserMenu identity={identity} defaultOpen items={[{ id: 'custom', kind: 'custom', content: 'Custom' }, { id: 'action', kind: 'action', label: 'Action', onActivate: vi.fn() }, { id: 'disabled', kind: 'action', label: 'Disabled', disabled: true, onActivate: vi.fn() }]} />)
    expect(screen.getByText('Custom')).toHaveAttribute('data-hl-item', 'custom')
    expect(screen.getByRole('button', { name: 'Action' })).not.toHaveAttribute('tabindex')
    expect(screen.getByRole('button', { name: 'Disabled' })).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByRole('button', { name: 'Disabled' })).toHaveAttribute('data-hl-item', 'disabled')
  })
  it.each(['javascript:void(0)', '//example.invalid/', 'data:text/html,x', 'vbscript:msgbox(1)', ' /safe', '/\\evil', '/bad\npath', 'https://'])('disables unsafe menu destination %s', destination => {
    render(<UserMenu identity={identity} defaultOpen items={[{ id: 'unsafe', kind: 'link', label: 'Unsafe', destination }]} />)
    const item = screen.getByRole('menuitem', { name: 'Unsafe' })
    expect(item.tagName).toBe('A')
    expect(item).not.toHaveAttribute('href')
    expect(item).toHaveAttribute('aria-disabled', 'true')
    expect(item).toHaveAttribute('tabindex', '-1')
  })
  it.each(['/path', './path', '../path', '?q=1', '#section', 'http://example.invalid/a', 'https://example.invalid/a'])('keeps allowed menu destination %s', destination => {
    render(<UserMenu identity={identity} defaultOpen items={[{ id: 'safe', kind: 'link', label: 'Safe', destination }]} />)
    expect(screen.getByRole('menuitem', { name: 'Safe' })).toHaveAttribute('href', destination)
  })
  it('renders stable identity, grapheme initials, and complete simple-menu keyboard behavior', async () => {
    const profile = vi.fn()
    const items: UserMenuItem[] = [
      { id: 'profile', kind: 'action', label: 'Profile', onActivate: profile },
      { id: 'billing', kind: 'action', label: 'Billing', disabled: true, onActivate: vi.fn() },
      { id: 'settings', kind: 'link', label: 'Settings', destination: '/settings' },
    ]
    render(<UserMenu identity={identity} items={items} canShowRail={false}/>)
    expect(userInitials(identity.name)).toBe('AL')
    const trigger = screen.getByRole('button', { name: 'Account menu for Ada Byron Lovelace' })
    expect(trigger).toHaveAttribute('data-hl-touch', 'true')
    fireEvent.click(trigger)
    const menu = screen.getByRole('menu', { name: 'Account menu' })
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus())
    fireEvent.keyDown(menu, { key: 'End' })
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveFocus()
    fireEvent.keyDown(menu, { key: 'p' })
    expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Profile' }))
    expect(profile).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it('uses dialog semantics for custom native content and keeps it open on activation', () => {
    render(<UserMenu identity={identity} items={[{ id: 'theme', kind: 'custom', closeOnSelect: false, content: <label>Theme <select><option>Dark</option></select></label> }]}/>)
    fireEvent.click(screen.getByRole('button', { name: /Account menu for/ }))
    expect(screen.getByRole('dialog', { name: 'Account menu' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Theme' })).toBeInTheDocument()
    expect(screen.queryByRole('menu')).toBeNull()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'Dark' } })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('supports keep-open actions, sign out ordering, and Escape focus restoration', async () => {
    const pin = vi.fn()
    const signOut = vi.fn()
    render(<UserMenu identity={identity} items={[{ id: 'pin', kind: 'action', label: 'Pin', closeOnSelect: false, onActivate: pin }]} onSignOut={signOut}/>)
    const trigger = screen.getByRole('button', { name: /Account menu for/ })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pin' }))
    expect(pin).toHaveBeenCalledOnce()
    expect(screen.getByRole('menu')).toBeInTheDocument()
    expect(screen.getAllByRole('menuitem').at(-1)).toHaveTextContent('Sign out')
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  // A control inside custom content owns its Escape first; the surface closes only on an Escape
  // nothing inside it handled (WAI-ARIA APG dialog pattern).
  it('lets a control inside custom content handle Escape before the surface closes', () => {
    const onOpenChange = vi.fn()
    render(<UserMenu identity={identity} defaultOpen onOpenChange={onOpenChange} items={[{ id: 'theme', kind: 'custom', content: <input aria-label="Theme search" onKeyDown={event => { if (event.key === 'Escape') event.preventDefault() }}/> }]}/>)
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Theme search' }), { key: 'Escape' })
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
  })

  // Tab out of a nonmodal menu closes it (WAI-ARIA APG menu button). Focus moves to the trigger first
  // so the browser's Tab continues from there instead of from a removed item; Shift+Tab lands on it.
  it('closes the menu when Tab or Shift+Tab leaves it', async () => {
    const onOpenChange = vi.fn()
    const items: UserMenuItem[] = [
      { id: 'profile', kind: 'action', label: 'Profile', onActivate: vi.fn() },
      { id: 'settings', kind: 'link', label: 'Settings', destination: '/settings' },
    ]
    render(<UserMenu identity={identity} items={items} onOpenChange={onOpenChange}/>)
    const trigger = screen.getByRole('button', { name: 'Account menu for Ada Byron Lovelace' })
    for (const shiftKey of [false, true]) {
      fireEvent.click(trigger)
      await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Profile' })).toHaveFocus())
      const tab = fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Profile' }), { key: 'Tab', shiftKey })
      expect(screen.queryByRole('menu')).toBeNull()
      expect(onOpenChange).toHaveBeenLastCalledWith(false)
      expect(trigger).toHaveFocus()
      expect(tab).toBe(!shiftKey)
    }
  })

  // The trigger announces what it opens (WAI-ARIA APG menu button), as the Blazor trigger does.
  it('announces the popup kind on the trigger', () => {
    const view = render(<UserMenu identity={identity} items={[{ id: 'profile', kind: 'action', label: 'Profile', onActivate: vi.fn() }]}/>)
    expect(screen.getByRole('button', { name: /^Account menu for/ })).toHaveAttribute('aria-haspopup', 'menu')
    view.rerender(<UserMenu identity={identity} items={[{ id: 'theme', kind: 'custom', content: <span>Theme</span> }]}/>)
    expect(screen.getByRole('button', { name: /^Account menu for/ })).toHaveAttribute('aria-haspopup', 'dialog')
  })

  it('places the open surface again when its size changes, until it closes', () => {
    const observers: Array<{ callback: () => void, observed: Element[], connected: boolean }> = []
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      entry: { callback: () => void, observed: Element[], connected: boolean }
      constructor(callback: () => void) { this.entry = { callback, observed: [], connected: true }; observers.push(this.entry) }
      observe(element: Element) { this.entry.observed.push(element) }
      unobserve() {}
      disconnect() { this.entry.connected = false }
    } as unknown as typeof ResizeObserver
    try {
      const view = render(<UserMenu identity={identity} defaultOpen items={[{ id: 'profile', kind: 'action', label: 'Profile', onActivate: vi.fn() }]} canShowRail={false}/>)
      const surface = view.container.querySelector<HTMLElement>('.hl-user-menu__surface')!
      const observer = observers.find(entry => entry.observed.includes(surface))
      expect(observer).toBeDefined()
      surface.style.top = ''
      observer!.callback()
      expect(surface.style.top).toMatch(/px$/)
      view.unmount()
      expect(observer!.connected).toBe(false)
    } finally { globalThis.ResizeObserver = original }
  })
})
