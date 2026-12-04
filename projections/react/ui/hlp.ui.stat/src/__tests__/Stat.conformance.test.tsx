import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Stat, StatCaption, StatLabel, StatTrend, StatValue, type StatDirection, type StatSize, type StatTone } from '../Stat'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.stat/fixtures.yaml), which the
// component never reads; the sizes there are the DES-0008 prototype's KPI strip and card figures.
const css = () => readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css().match(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`))?.[1] ?? ''
}
const s = (value: unknown) => String(value)

describe('Stat shared fixtures', () => {
  it('consumes every frozen neutral case', () => {
    expect(sharedCases.map(value => value.id)).toEqual([
      'stat.parts', 'stat.sizes', 'stat.caption-direction', 'stat.caption-tone', 'stat.direction-independent-of-tone',
      'stat.tabular-figures', 'stat.accessible-text', 'stat.trend-slot', 'stat.host-attributes', 'stat.projection-equivalence',
    ])
  })

  it('stat.parts', () => {
    const { input, expected } = fixture(sharedCases, 'stat.parts')
    const { container } = render(<Stat><StatValue>{s(input.value)}</StatValue><StatLabel>{s(input.label)}</StatLabel><StatCaption>{s(input.caption)}</StatCaption><StatTrend>{s(input.trend)}</StatTrend></Stat>)
    const root = container.firstElementChild!
    expect(root.className).toBe(expected.rootClass)
    expect(root.getAttribute('role')).toBe(expected.rootRole)
    expect([...root.children].map(child => child.className)).toEqual(expected.partClasses)
    expect([...root.children].every(child => child.tagName === expected.partTag)).toBe(true)
  })

  it('stat.sizes', () => {
    const { input, expected } = fixture(sharedCases, 'stat.sizes')
    const { container, unmount } = render(<Stat><StatValue>1</StatValue></Stat>)
    expect(container.firstElementChild).toHaveAttribute('data-size', expected.default)
    unmount()
    for (const size of input.sizes as StatSize[]) {
      const { container: sized, unmount: done } = render(<Stat size={size}><StatValue>1</StatValue></Stat>)
      expect(sized.firstElementChild).toHaveAttribute('data-size', size)
      done()
      expect(rule(`.hl-stat[data-size='${size}']`)).toContain(`--hl-stat-value-size: ${(expected.valueSize as Record<string, string>)[size]};`)
    }
  })

  it('stat.caption-direction', () => {
    const { input, expected } = fixture(sharedCases, 'stat.caption-direction')
    for (const [index, direction] of (input.directions as Array<StatDirection | null>).entries()) {
      const { container, unmount } = render(<StatCaption direction={direction ?? undefined}>3 in 4 weeks</StatCaption>)
      const caption = container.firstElementChild!
      expect(caption.getAttribute('data-direction')).toBe((expected.dataDirection as Array<string | null>)[index])
      const icons = caption.querySelectorAll('svg.hl-stat__icon')
      expect(icons).toHaveLength((expected.icons as number[])[index])
      if (direction) {
        expect(icons[0].getAttribute('aria-hidden')).toBe(expected.iconHidden)
        expect(icons[0].querySelector('path')!.getAttribute('d')).toBe((expected.paths as Record<string, string>)[direction])
      }
      expect(caption).toHaveTextContent('3 in 4 weeks')
      unmount()
    }
  })

  it('stat.caption-tone', () => {
    const { input, expected } = fixture(sharedCases, 'stat.caption-tone')
    for (const [index, tone] of (input.tones as StatTone[]).entries()) {
      const { container, unmount } = render(<StatCaption tone={tone}>decisions waiting</StatCaption>)
      expect(container.firstElementChild!.getAttribute('data-tone')).toBe((expected.dataTone as Array<string | null>)[index])
      unmount()
    }
    for (const [tone, colour] of Object.entries(expected.colours as Record<string, string>)) {
      expect(rule(`.hl-stat__caption[data-tone='${tone}']`)).toContain(`--hl-stat-tone: ${colour};`)
    }
  })

  it('stat.direction-independent-of-tone', () => {
    const { input, expected } = fixture(sharedCases, 'stat.direction-independent-of-tone')
    const rendered = (input.pairs as Array<[StatDirection, StatTone]>).map(([direction, tone]) => {
      const { container, unmount } = render(<StatCaption direction={direction} tone={tone}>change</StatCaption>)
      const caption = container.firstElementChild!
      const pair = [caption.getAttribute('data-direction'), caption.getAttribute('data-tone')]
      unmount()
      return pair
    })
    expect(rendered).toEqual(expected.rendered)
  })

  it('stat.tabular-figures', () => {
    const { input, expected } = fixture(sharedCases, 'stat.tabular-figures')
    for (const selector of input.selectors as string[]) expect(rule(selector)).toContain(s(expected.declaration))
  })

  it('stat.accessible-text', () => {
    const { input, expected } = fixture(sharedCases, 'stat.accessible-text')
    const { container } = render(<Stat><StatValue>{s(input.value)}</StatValue><StatLabel>{s(input.label)}</StatLabel>
      <StatCaption direction={input.direction as StatDirection} tone={input.tone as StatTone}>{s(input.caption)}</StatCaption></Stat>)
    const root = container.firstElementChild!
    expect([...root.children].map(child => child.textContent)).toEqual(expected.blocks)
    expect([...root.children].map(child => child.textContent).join(' ')).toBe(expected.text)
    expect(root.getAttribute('aria-label')).toBe(expected.rootLabel)
  })

  it('stat.trend-slot', () => {
    const { input, expected } = fixture(sharedCases, 'stat.trend-slot')
    const { container } = render(<Stat><StatValue>1</StatValue><StatTrend><span data-placeholder="">{s(input.trend)}</span></StatTrend></Stat>)
    expect(container.querySelector('.hl-stat__trend > span[data-placeholder]')).toHaveTextContent(s(expected.trendText))
    expect(rule(s(expected.layoutSelector))).toContain("grid-template-areas: 'value value' 'trend caption' 'label label';")
  })

  it('stat.host-attributes', () => {
    const { input, expected } = fixture(sharedCases, 'stat.host-attributes')
    const host = { className: s(input.className), [s(input.attribute)]: s(input.value) }
    const { container } = render(<Stat {...host}><StatValue {...host}>1</StatValue><StatLabel {...host}>l</StatLabel><StatCaption {...host}>c</StatCaption><StatTrend {...host}>t</StatTrend></Stat>)
    const root = container.firstElementChild!
    expect([...root.classList]).toEqual(expected.rootClasses)
    const all = [root, ...root.children]
    expect(all.every(element => element.classList.contains(s(input.className)) && element.getAttribute(s(input.attribute)) === s(input.value))).toBe(expected.partsKeepClassAndAttribute)
  })

  it('stat.projection-equivalence', () => {
    fixture(sharedCases, 'stat.projection-equivalence')
    const { container } = render(<Stat size="lg"><StatValue>12</StatValue><StatLabel>overdue</StatLabel><StatCaption direction="up" tone="danger">up 3</StatCaption></Stat>)
    expect(container.innerHTML).toBe('<div class="hl-stat" data-size="lg"><div class="hl-stat__value">12</div><div class="hl-stat__label">overdue</div><div class="hl-stat__caption" data-direction="up" data-tone="danger"><svg class="hl-stat__icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 13V3M4 7l4-4 4 4"></path></svg>up 3</div></div>')
  })
})
