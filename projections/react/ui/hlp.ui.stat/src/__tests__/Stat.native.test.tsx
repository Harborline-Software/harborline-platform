import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Stat, StatLabel, StatValue } from '../Stat'
import { qualityCases } from './fixtures'

const css = () => readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')

describe('Stat React projection', () => {
  it('keeps the caller order as the reading order and adds no text of its own', () => {
    const { container } = render(<Stat><StatLabel>overdue</StatLabel><StatValue>12</StatValue></Stat>)
    expect(container.textContent).toBe('overdue12')
  })

  it('places parts by grid area so the DOM order never moves them visually', () => {
    expect(css()).toContain("grid-template-areas: 'value caption' 'label label';")
    for (const part of ['value', 'label', 'caption', 'trend']) expect(css()).toMatch(new RegExp(`\\.hl-stat__${part} \\{[^}]*grid-area: ${part};`))
  })

  it('draws the caption in CanvasText under forced colours', () => {
    expect(css()).toMatch(/@media \(forced-colors: active\) \{\s*\.hl-stat__caption \{ color: CanvasText; \}/)
  })

  it('consumes every frozen quality case', () => {
    expect([...new Set(qualityCases.map(value => value.id))]).toEqual([
      'stat.quality.reading-order',
      'stat.quality.not-colour-alone',
      'stat.quality.reflow',
      'stat.quality.caller-content',
      'stat.quality.rtl',
      'stat.quality.light-dark',
      'stat.quality.tokens',
      'stat.quality.forced-colors',
      'stat.quality.visual-parity',
    ])
  })
})
