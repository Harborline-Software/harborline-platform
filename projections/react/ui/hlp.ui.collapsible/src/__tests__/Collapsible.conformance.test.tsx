import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { Collapsible } from '../Collapsible'
import { canonicalMarkup } from './canonical'
import { fixture, sharedCases } from './fixtures'

describe('Collapsible shared fixtures', () => {
  it('collapsible.initial-closed', () => {
    fixture(sharedCases, 'collapsible.initial-closed')
    render(<Collapsible title="Settings">Content</Collapsible>)
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('region')).toBeNull()
    expect(screen.getByText('Content')).not.toBeVisible()
  })

  it('collapsible.default-open', () => {
    fixture(sharedCases, 'collapsible.default-open')
    render(<Collapsible defaultOpen title="Settings">Content</Collapsible>)
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('region', { name: 'Settings' })).toBeVisible()
  })

  it('collapsible.controlled-change', async () => {
    fixture(sharedCases, 'collapsible.controlled-change')
    const onOpenChange = vi.fn()
    render(<Collapsible onOpenChange={onOpenChange} open={false} title="Settings">Content</Collapsible>)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    await userEvent.setup().click(trigger)
    expect(onOpenChange).toHaveBeenCalledOnce()
    expect(onOpenChange).toHaveBeenCalledWith(true)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })

  it('collapsible.disabled-noop', async () => {
    fixture(sharedCases, 'collapsible.disabled-noop')
    const onOpenChange = vi.fn()
    render(<Collapsible disabled onOpenChange={onOpenChange} title="Settings">Content</Collapsible>)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    await userEvent.setup().click(trigger)
    expect(trigger).toBeDisabled()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('collapsible.relationships', () => {
    fixture(sharedCases, 'collapsible.relationships')
    render(<Collapsible open title="Settings">Content</Collapsible>)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    const content = document.getElementById(trigger.getAttribute('aria-controls')!)
    expect(trigger).toHaveAttribute('type', 'button')
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(content).toHaveAttribute('role', 'region')
    expect(content).toHaveAttribute('aria-labelledby')
  })

  it('collapsible.header-action-isolation', async () => {
    fixture(sharedCases, 'collapsible.header-action-isolation')
    const onAction = vi.fn()
    const onOpenChange = vi.fn()
    render(
      <Collapsible
        headerActions={<button onClick={onAction} type="button">Pin</button>}
        onOpenChange={onOpenChange}
        title="Settings"
      >
        Content
      </Collapsible>,
    )
    await userEvent.setup().click(screen.getByRole('button', { name: 'Pin' }))
    expect(onAction).toHaveBeenCalledOnce()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('collapsible.subtitle', () => {
    fixture(sharedCases, 'collapsible.subtitle')
    render(<Collapsible subtitle="Optional configuration" title="Settings">Content</Collapsible>)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    expect(trigger).toHaveAccessibleDescription('Optional configuration')
    expect(trigger).toContainElement(screen.getByText('Optional configuration'))
  })

  it('collapsible.host-attributes', () => {
    fixture(sharedCases, 'collapsible.host-attributes')
    const { container } = render(
      <Collapsible className="consumer" data-test="x" dir="rtl" id="settings" lang="ar" title="Settings" />,
    )
    const root = container.querySelector('.hl-collapsible')
    expect(root).toHaveClass('consumer')
    expect(root).toHaveAttribute('data-test', 'x')
    expect(root).toHaveAttribute('dir', 'rtl')
    expect(root).toHaveAttribute('id', 'settings')
    expect(root).toHaveAttribute('lang', 'ar')
  })

  it('collapsible.title-required', () => {
    fixture(sharedCases, 'collapsible.title-required')
    expect(() => render(<Collapsible title="   " />)).toThrow('title-required')
  })

  it('collapsible.projection-equivalence', () => {
    fixture(sharedCases, 'collapsible.projection-equivalence')
    render(<Collapsible defaultOpen title="Settings">Content</Collapsible>)
    const trigger = screen.getByRole('button', { name: 'Settings' })
    const region = screen.getByRole('region', { name: 'Settings' })
    expect(trigger).toHaveAttribute('aria-controls', region.id)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(region).toHaveTextContent('Content')
  })

  it('collapsible.title-content', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.title-content') as unknown as {
      input: { titleText: string, elementText: string }, expected: { titleChildTag: string, titleText: string, regionNamedByTitle: boolean }
    }
    render(<Collapsible defaultOpen title={<>{input.titleText}<strong>{input.elementText}</strong></>}>Content</Collapsible>)
    const title = document.querySelector('.hl-collapsible__title')!
    expect(title.querySelector('*')!.tagName).toBe(expected.titleChildTag)
    expect(title.textContent).toBe(expected.titleText)
    expect(document.querySelector('[role=region]')!.getAttribute('aria-labelledby') === title.id).toBe(expected.regionNamedByTitle)
    expect(document.querySelector('button')!.getAttribute('aria-labelledby')).toBe(title.id)
  })

  it('collapsible.heading-level', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.heading-level') as unknown as {
      input: { title: string, headingLevel: 3, levels: (2 | 6)[] }
      expected: { headingTag: string, headingClass: string, triggerParentTag: string, actionsInsideHeading: boolean, otherTags: string[], withoutLevelHeadings: number }
    }
    const { unmount } = render(<Collapsible headerActions={<button type="button">Act</button>} headingLevel={input.headingLevel} title={input.title}>Content</Collapsible>)
    const heading = document.querySelector('.hl-collapsible__heading')!
    expect(heading.tagName).toBe(expected.headingTag)
    expect(heading).toHaveClass(expected.headingClass)
    expect(screen.getByRole('button', { name: input.title }).parentElement!.tagName).toBe(expected.triggerParentTag)
    expect(heading.querySelector('.hl-collapsible__actions') !== null).toBe(expected.actionsInsideHeading)
    unmount()
    expect(input.levels.map(level => {
      const view = render(<Collapsible headingLevel={level} title={input.title}>Content</Collapsible>)
      const tag = document.querySelector('.hl-collapsible__heading')!.tagName
      view.unmount()
      return tag
    })).toEqual(expected.otherTags)
    render(<Collapsible title={input.title}>Content</Collapsible>)
    expect(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).toHaveLength(expected.withoutLevelHeadings)
  })

  it('collapsible.heading-level-invalid', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.heading-level-invalid') as unknown as { input: { headingLevels: number[] }, expected: { error: string } }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const level of input.headingLevels) {
      expect(() => render(<Collapsible headingLevel={level as 2} title="Settings">Content</Collapsible>)).toThrow(expected.error)
    }
    spy.mockRestore()
  })

  it('collapsible.markup', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.markup') as unknown as { input: { title: string, headingLevel: 3, content: string }, expected: { canonical: string } }
    const { container } = render(<Collapsible headingLevel={input.headingLevel} title={input.title}>{input.content}</Collapsible>)
    expect(canonicalMarkup(container.firstElementChild!)).toBe(expected.canonical)
  })

  it('collapsible.blank-subtitle', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.blank-subtitle') as unknown as { input: { title: string, subtitles: string[] }, expected: { subtitleSpans: number[], describedBy: boolean[] } }
    const seen = input.subtitles.map(subtitle => {
      const view = render(<Collapsible subtitle={subtitle} title={input.title}>Content</Collapsible>)
      const result = [document.querySelectorAll('.hl-collapsible__subtitle').length, document.querySelector('button')!.hasAttribute('aria-describedby')] as const
      view.unmount()
      return result
    })
    expect(seen.map(([spans]) => spans)).toEqual(expected.subtitleSpans)
    expect(seen.map(([, described]) => described)).toEqual(expected.describedBy)
  })

  it('collapsible.boolean-title', () => {
    const { input, expected } = fixture(sharedCases, 'collapsible.boolean-title') as unknown as { input: { titles: boolean[], validRichTitle: number }, expected: { error: string, zeroTitleText: string } }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const title of input.titles) expect(() => render(<Collapsible title={title}>Content</Collapsible>)).toThrow(expected.error)
    spy.mockRestore()
    render(<Collapsible title={input.validRichTitle}>Content</Collapsible>)
    expect(document.querySelector('.hl-collapsible__title')!.textContent).toBe(expected.zeroTitleText)
  })
})
