import * as React from 'react'

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'

import {
  ConversationList,
  ConversationListCollapsibleGroup,
  ConversationListGroup,
  ConversationListIcon,
  ConversationListItem,
  ConversationListPinned,
  ConversationListPreview,
  ConversationListStatus,
  ConversationListTime,
  ConversationListTitle,
  ConversationListUnread,
  type ConversationState,
} from '../ConversationList'
import { canonicalMarkup } from './canonical'
import { fixture, sharedCases } from './fixtures'

type Row = { id: string, current?: boolean, state?: ConversationState, unread?: { count: number, label: string }, actions?: boolean }

function Rows({ rows, onSelect = () => {} }: { rows: Row[], onSelect?: (id: string) => void }) {
  return (
    <>
      {rows.map(row => (
        <ConversationListItem
          actions={row.actions ? <button aria-label={`More for ${row.id}`} type="button">⋯</button> : undefined}
          current={row.current}
          key={row.id}
          onSelect={() => onSelect(row.id)}
          state={row.state}
        >
          <ConversationListTitle>{row.id}</ConversationListTitle>
          {row.unread ? <ConversationListUnread count={row.unread.count}>{row.unread.label}</ConversationListUnread> : null}
        </ConversationListItem>
      ))}
    </>
  )
}

function single(rows: Row[], onSelect?: (id: string) => void) {
  return render(
    <ConversationList>
      <ConversationListGroup heading="Threads"><Rows onSelect={onSelect} rows={rows} /></ConversationListGroup>
    </ConversationList>,
  )
}

describe('Conversation List shared fixtures', () => {
  it('conversation-list.groups', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.groups') as unknown as {
      input: { groups: { heading: string, items: string[] }[] }
      expected: { headingTag: string, listNames: string[], listItems: number[], listTag: string }
    }
    render(
      <ConversationList>
        {input.groups.map(group => (
          <ConversationListGroup heading={group.heading} key={group.heading}>
            <Rows rows={group.items.map(id => ({ id }))} />
          </ConversationListGroup>
        ))}
      </ConversationList>,
    )
    expected.listNames.forEach((name, index) => {
      const list = screen.getByRole('list', { name })
      expect(list.tagName).toBe(expected.listTag)
      expect(within(list).getAllByRole('listitem')).toHaveLength(expected.listItems[index]!)
      expect(screen.getByRole('heading', { name }).tagName).toBe(expected.headingTag)
    })
  })

  it('conversation-list.current', () => {
    const { expected } = fixture(sharedCases, 'conversation-list.current')
    single([{ id: 'c1' }, { id: 'c2', current: true }])
    expect(screen.getByRole('button', { name: 'c1' }).getAttribute('aria-current')).toBe(expected.c1AriaCurrent)
    expect(screen.getByRole('button', { name: 'c2' }).getAttribute('aria-current')).toBe(expected.c2AriaCurrent)
    expect(screen.getByRole('button', { name: 'c2' }).closest('li')).toHaveClass(expected.activeClass as string)
    expect(screen.getByRole('button', { name: 'c1' }).closest('li')).not.toHaveClass(expected.activeClass as string)
  })

  it('conversation-list.select', async () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.select')
    const onSelect = vi.fn()
    single([{ id: 'c1' }, { id: 'c2' }], onSelect)
    await userEvent.setup().click(screen.getByRole('button', { name: input.activate as string }))
    expect(onSelect).toHaveBeenCalledTimes(expected.count as number)
    expect(onSelect.mock.calls.map(call => call[0])).toEqual(expected.selectedIds)
  })

  it('conversation-list.parts', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.parts') as unknown as {
      input: Record<'icon' | 'title' | 'time' | 'preview', string>
      expected: { order: string[], iconAriaHidden: string, text: string[] }
    }
    render(
      <ConversationList>
        <ConversationListGroup heading="Threads">
          <ConversationListItem onSelect={() => {}}>
            <ConversationListIcon>{input.icon}</ConversationListIcon>
            <ConversationListTitle>{input.title}</ConversationListTitle>
            <ConversationListTime>{input.time}</ConversationListTime>
            <ConversationListPreview>{input.preview}</ConversationListPreview>
          </ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    const parts = [...document.querySelector('.hl-conversation-list__select')!.children]
    expect(parts.map(part => part.className)).toEqual(expected.order)
    expect(parts.map(part => part.textContent)).toEqual(expected.text)
    expect(parts[0]!.getAttribute('aria-hidden')).toBe(expected.iconAriaHidden)
  })

  it('conversation-list.state', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.state') as unknown as {
      input: { states: (ConversationState | null)[] }, expected: { itemClasses: string[][] }
    }
    single(input.states.map((state, index) => ({ id: `c${index}`, state: state ?? undefined })))
    expect([...document.querySelectorAll('li')].map(item => [...item.classList])).toEqual(expected.itemClasses)
  })

  it('conversation-list.status', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.status')
    render(
      <ConversationList>
        <ConversationListGroup heading="Earlier">
          <ConversationListItem onSelect={() => {}} state="settled">
            <ConversationListTitle>c1</ConversationListTitle>
            <ConversationListPreview>
              <ConversationListStatus>{input.status as string}</ConversationListStatus>
              {input.preview as string}
            </ConversationListPreview>
          </ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    const status = screen.getByText(input.status as string)
    expect(status).toHaveClass(expected.statusClass as string)
    expect(status.parentElement).toHaveClass(expected.parentClass as string)
    expect(status.parentElement!.textContent).toBe(expected.previewText)
  })

  it('conversation-list.unread', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.unread') as unknown as {
      input: { unread: ({ count: number, label: string } | null)[] }
      expected: { badges: number[], visibleCount: string, countAriaHidden: string, label: string, partClass: string, partParentClass: string, badgeClasses: string[] }
    }
    single(input.unread.map((unread, index) => ({ id: 'c' + index, unread: unread ?? undefined })))
    const items = [...document.querySelectorAll('li')]
    expect(items.map(item => item.querySelectorAll('.hl-badge').length)).toEqual(expected.badges)
    const badge = items[1]!.querySelector('.hl-badge')!
    expect(badge.parentElement).toHaveClass(expected.partClass)
    expect(badge.parentElement!.parentElement).toHaveClass(expected.partParentClass)
    expect([...badge.classList]).toEqual(expected.badgeClasses)
    const count = badge.querySelector('[aria-hidden]')!
    expect(count.textContent).toBe(expected.visibleCount)
    expect(count.getAttribute('aria-hidden')).toBe(expected.countAriaHidden)
    expect(badge.querySelector('.hl-sr-only')!.textContent).toBe(expected.label)
  })

  it('conversation-list.actions', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.actions') as unknown as {
      input: { actions: boolean[], actionLabel: string }
      expected: { actionsClass: string, actionsParent: string, nestedInteractive: boolean, actionsCount: number }
    }
    single(input.actions.map((actions, index) => ({ id: index === 0 ? 'AHU-03' : `c${index}`, actions })))
    const groups = document.querySelectorAll(`.${expected.actionsClass}`)
    expect(groups).toHaveLength(expected.actionsCount)
    expect(groups[0]!.parentElement!.tagName).toBe(expected.actionsParent)
    const action = screen.getByRole('button', { name: input.actionLabel })
    expect(action.parentElement).toBe(groups[0])
    expect(document.querySelector('.hl-conversation-list__select button') !== null).toBe(expected.nestedInteractive)
  })

  it('conversation-list.keyboard-order', async () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.keyboard-order') as unknown as {
      input: { items: string[] }, expected: { tabOrder: string[] }
    }
    single(input.items.map(id => ({ id, actions: true })))
    const user = userEvent.setup()
    const seen: string[] = []
    for (let index = 0; index < expected.tabOrder.length; index += 1) {
      await user.tab()
      const active = document.activeElement as HTMLElement
      const id = active.closest('li')!.querySelector('.hl-conversation-list__title')!.textContent
      seen.push(`${active.classList.contains('hl-conversation-list__select') ? 'select' : 'action'}:${id}`)
    }
    expect(seen).toEqual(expected.tabOrder)
  })

  it('conversation-list.localization-rtl', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.localization-rtl') as unknown as {
      input: { locale: string, heading: string, title: string, unread: { count: number, label: string } }
      expected: { dir: string, heading: string, title: string, label: string }
    }
    render(
      <HarborlineLocaleProvider locale={input.locale}>
        <ConversationList>
          <ConversationListGroup heading={input.heading}><Rows rows={[{ id: input.title, unread: input.unread }]} /></ConversationListGroup>
        </ConversationList>
      </HarborlineLocaleProvider>,
    )
    expect(document.querySelector('.hl-conversation-list')).toHaveAttribute('dir', expected.dir)
    expect(screen.getByRole('list', { name: expected.heading })).toBeInTheDocument()
    expect(document.querySelector('.hl-conversation-list__title')!.textContent).toBe(expected.title)
    expect(document.querySelector('.hl-badge .hl-sr-only')!.textContent).toBe(expected.label)
  })

  it('conversation-list.invalid-input', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.invalid-input') as unknown as {
      input: { unreadCounts: number[] }, expected: { errors: string[] }
    }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const errors: string[] = []
    for (const count of input.unreadCounts) {
      try { single([{ id: 'c1', unread: { count, label: 'unread' } }]) } catch (error) { errors.push((error as Error).message) }
    }
    try {
      render(<ConversationList><ConversationListGroup heading={null}><Rows rows={[{ id: 'c1' }]} /></ConversationListGroup></ConversationList>)
    } catch (error) { errors.push((error as Error).message) }
    spy.mockRestore()
    expect(errors).toEqual(expected.errors)
  })

  it('conversation-list.row-classes', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.row-classes') as unknown as {
      input: { current: boolean, state: ConversationState }
      expected: { itemClasses: string[], selectClasses: string[], actionsClasses: string[] }
    }
    single([{ id: 'c1', ...input, actions: true }])
    expect([...document.querySelector('li')!.classList]).toEqual(expected.itemClasses)
    expect([...document.querySelector('li > button')!.classList]).toEqual(expected.selectClasses)
    expect([...document.querySelector('li > div')!.classList]).toEqual(expected.actionsClasses)
  })

  it('conversation-list.markup', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.markup') as unknown as {
      input: { heading: string, current: boolean, state: ConversationState, unread: { count: number, label: string }, icon: string, title: string, time: string, status: string, preview: string, actionLabel: string, actionText: string }
      expected: { canonical: string }
    }
    const { container } = render(
      <ConversationList>
        <ConversationListGroup heading={input.heading}>
          <ConversationListItem
            actions={<button aria-label={input.actionLabel} type="button">{input.actionText}</button>}
            current={input.current}
            onSelect={() => {}}
            state={input.state}
          >
            <ConversationListIcon>{input.icon}</ConversationListIcon>
            <ConversationListTitle>{input.title}</ConversationListTitle>
            <ConversationListTime>{input.time}</ConversationListTime>
            <ConversationListPreview><ConversationListStatus>{input.status}</ConversationListStatus>{input.preview}</ConversationListPreview>
            <ConversationListUnread count={input.unread.count}>{input.unread.label}</ConversationListUnread>
          </ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    expect(canonicalMarkup(container.firstElementChild!)).toBe(expected.canonical)
  })

  it('conversation-list.pinned', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.pinned') as unknown as {
      input: { title: string, label: string }
      expected: { partClass: string, parentClass: string, iconClass: string, iconAriaHidden: string, label: string, selectText: string }
    }
    render(
      <ConversationList>
        <ConversationListGroup heading="Pinned">
          <ConversationListItem onSelect={() => {}}>
            <ConversationListTitle>{input.title}</ConversationListTitle>
            <ConversationListPinned>{input.label}</ConversationListPinned>
          </ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    const part = document.querySelector(`.${expected.partClass}`)!
    expect(part.parentElement).toHaveClass(expected.parentClass)
    const icon = part.querySelector(`.${expected.iconClass}`)!
    expect(icon.getAttribute('aria-hidden')).toBe(expected.iconAriaHidden)
    expect(part.querySelector('.hl-sr-only')!.textContent).toBe(expected.label)
    expect(part.parentElement!.textContent).toBe(expected.selectText)
  })

  it('conversation-list.collapsible-group', async () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.collapsible-group') as unknown as {
      input: { heading: string, items: string[], defaultOpen: boolean }
      expected: { headingTag: string, toggleTag: string, composes: string, controlsRole: string, controlsHoldsList: boolean, regionNamedByHeading: boolean, before: { expanded: string, hidden: boolean }, after: { expanded: string, hidden: boolean }, listItems: number, openChanges: boolean[] }
    }
    const changes: boolean[] = []
    render(
      <ConversationList>
        <ConversationListCollapsibleGroup defaultOpen={input.defaultOpen} heading={input.heading} onOpenChange={open => changes.push(open)}>
          <Rows rows={input.items.map(id => ({ id }))} />
        </ConversationListCollapsibleGroup>
      </ConversationList>,
    )
    expect(document.querySelector('.hl-conversation-list__group--collapsible')).toHaveClass(expected.composes)
    const toggle = document.querySelector('h3 > button')!
    expect(toggle.parentElement!.tagName).toBe(expected.headingTag)
    expect(toggle.tagName).toBe(expected.toggleTag)
    const region = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(region.getAttribute('role')).toBe(expected.controlsRole)
    expect(region.querySelector('ul.hl-conversation-list__list') !== null).toBe(expected.controlsHoldsList)
    expect(document.getElementById(region.getAttribute('aria-labelledby')!)!.textContent === input.heading).toBe(expected.regionNamedByHeading)
    expect(toggle.getAttribute('aria-expanded')).toBe(expected.before.expanded)
    expect(region.hidden).toBe(expected.before.hidden)
    await userEvent.setup().click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe(expected.after.expanded)
    expect(region.hidden).toBe(expected.after.hidden)
    expect(region.querySelectorAll('li')).toHaveLength(expected.listItems)
    expect(changes).toEqual(expected.openChanges)
  })

  it('conversation-list.collapsible-controlled', async () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.collapsible-controlled') as unknown as {
      input: { heading: string, open: boolean }, expected: { openChanges: boolean[], expandedAfterClick: string, hiddenAfterClick: boolean }
    }
    const changes: boolean[] = []
    render(
      <ConversationList>
        <ConversationListCollapsibleGroup heading={input.heading} onOpenChange={open => changes.push(open)} open={input.open}>
          <Rows rows={[{ id: 'c1' }]} />
        </ConversationListCollapsibleGroup>
      </ConversationList>,
    )
    const toggle = document.querySelector('h3 > button')!
    await userEvent.setup().click(toggle)
    expect(changes).toEqual(expected.openChanges)
    expect(toggle.getAttribute('aria-expanded')).toBe(expected.expandedAfterClick)
    expect((document.querySelector('[role=region]') as HTMLElement).hidden).toBe(expected.hiddenAfterClick)
  })

  it('conversation-list.collapsible-markup', () => {
    const { input, expected } = fixture(sharedCases, 'conversation-list.collapsible-markup') as unknown as {
      input: { heading: string, defaultOpen: boolean, state: ConversationState, title: string, pinnedLabel: string }, expected: { canonical: string }
    }
    const { container } = render(
      <ConversationList>
        <ConversationListCollapsibleGroup defaultOpen={input.defaultOpen} heading={input.heading}>
          <ConversationListItem onSelect={() => {}} state={input.state}>
            <ConversationListTitle>{input.title}</ConversationListTitle>
            <ConversationListPinned>{input.pinnedLabel}</ConversationListPinned>
          </ConversationListItem>
        </ConversationListCollapsibleGroup>
      </ConversationList>,
    )
    expect(canonicalMarkup(container.firstElementChild!)).toBe(expected.canonical)
  })
})
