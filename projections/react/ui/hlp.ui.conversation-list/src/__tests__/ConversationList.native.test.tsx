import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import {
  ConversationList,
  ConversationListGroup,
  ConversationListItem,
  ConversationListTime,
  ConversationListTitle,
} from '../ConversationList'
import { qualityCases } from './fixtures'

describe('Conversation List React projection', () => {
  it('consumes every frozen quality case', () => {
    expect(qualityCases.map(value => value.id)).toEqual([
      'conversation-list.quality.pattern',
      'conversation-list.quality.keyboard',
      'conversation-list.quality.focus',
      'conversation-list.quality.forced-colors',
      'conversation-list.quality.reflow',
      'conversation-list.quality.locales',
      'conversation-list.quality.rtl',
      'conversation-list.quality.pseudo',
      'conversation-list.quality.formatting-boundary',
      'conversation-list.quality.themes',
      'conversation-list.quality.tokens',
      'conversation-list.quality.contrast',
      'conversation-list.quality.reduced-motion',
      'conversation-list.quality.visual-parity',
    ])
  })

  it('preserves caller time text without introducing machine formatting', () => {
    render(
      <ConversationList>
        <ConversationListGroup heading="Active">
          <ConversationListItem onSelect={() => {}}>
            <ConversationListTitle>Pump 4</ConversationListTitle>
            <ConversationListTime>Yesterday</ConversationListTime>
          </ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    expect(screen.getByText('Yesterday')).toHaveClass('hl-conversation-list__time')
    expect(document.querySelector('time')).toBeNull()
  })

  it('activates select from the keyboard through the native button', async () => {
    const onSelect = vi.fn()
    render(
      <ConversationList>
        <ConversationListGroup heading="Active">
          <ConversationListItem onSelect={onSelect}><ConversationListTitle>Pump 4</ConversationListTitle></ConversationListItem>
        </ConversationListGroup>
      </ConversationList>,
    )
    const user = userEvent.setup()
    await user.tab()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onSelect).toHaveBeenCalledTimes(2)
  })

  it('passes host attributes and class names through the root', () => {
    render(<ConversationList aria-label="Threads" className="extra" data-testid="root"><span /></ConversationList>)
    const root = screen.getByTestId('root')
    expect([...root.classList]).toEqual(['hl-conversation-list', 'extra'])
    expect(root).toHaveAttribute('aria-label', 'Threads')
  })

  it('publishes the v7 row layout, states, tokens, themes, forced colours, and motion', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    for (const selector of [
      '.hl-conversation-list__group',
      '.hl-conversation-list__heading',
      '.hl-conversation-list__select',
      '.hl-conversation-list__icon',
      '.hl-conversation-list__title',
      '.hl-conversation-list__time',
      '.hl-conversation-list__preview',
      '.hl-conversation-list__status',
      '.hl-conversation-list__unread',
      '.hl-conversation-list__pinned',
      '.hl-conversation-list__group--collapsible',
      '.hl-conversation-list__group--collapsible .hl-collapsible__content',
      '.hl-conversation-list__actions',
      '.hl-conversation-list__item--active',
      '.hl-conversation-list__item--waiting',
      '.hl-conversation-list__item--settled',
      '.hl-conversation-list__item:has(.hl-conversation-list__unread) .hl-conversation-list__title',
    ]) expect(css).toContain(selector)
    expect(css).toContain('-webkit-line-clamp: 2')
    expect(css).toContain('text-overflow: ellipsis')
    expect(css).toContain('inset-inline-end')
    expect(css).toContain(':focus-within')
    expect(css).toContain(':focus-visible')
    expect(css).toContain("[data-theme='dark'] .hl-conversation-list")
    expect(css).toContain('@media (forced-colors: active)')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).not.toContain('__rename')
    expect(css).not.toContain('__confirm')
  })
})

describe('Conversation List row actions styles', () => {
  // Each rule as [selectors, declarations], so a test can ask which rule sets what.
  const rules = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(match => [match[1]!.split(',').map(selector => selector.trim()).filter(Boolean), match[2]!] as const)

  it('reveals row actions on hover and focus-within, and hides only the time', () => {
    const css = rules(readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8'))
    for (const reveal of ['.hl-conversation-list__item:hover .hl-conversation-list__actions', '.hl-conversation-list__item:focus-within .hl-conversation-list__actions']) {
      expect(css.some(([selectors, body]) => selectors.includes(reveal) && /opacity:\s*1\b/.test(body)), reveal).toBe(true)
    }
    for (const [selectors, body] of css) {
      if (/visibility:\s*hidden/.test(body)) expect(selectors.filter(selector => selector.endsWith('__actions'))).toEqual([])
    }
  })
})
