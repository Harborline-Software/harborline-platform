import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'

import { Chart } from '../Chart'
import type { DonutChartSlice } from '../Chart.types'
import { fixture, sharedCases } from './fixtures'

const bands: DonutChartSlice[] = [
  { label: 'Critical', value: 42 },
  { label: 'Poor', value: 154 },
  { label: 'Fair', value: 323 },
  { label: 'Not recorded', value: 200 },
  { label: 'Good', value: 493 },
]

function cellsBySlice(): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const cell of document.querySelectorAll('.hl-chart__cell')) {
    const label = cell.getAttribute('data-slice') as string
    counts[label] = (counts[label] ?? 0) + 1
  }
  return counts
}

describe('Chart waffle', () => {
  it('chart.waffle gives a 10 by 10 grid to the slices by largest remainder, so the cells total exactly 100', () => {
    fixture(sharedCases, 'chart.waffle')
    render(<Chart definition={{ kind: 'waffle', accessibleName: 'Records by condition band', slices: bands }} />)
    expect(screen.getByRole('figure')).toHaveAttribute('data-chart-kind', 'waffle')
    // 42/1212 = 3.47, 154/1212 = 12.71, 323/1212 = 26.65, 200/1212 = 16.50, 493/1212 = 40.68: floors 3+12+26+16+40 = 97,
    // and the three largest remainders (.71 Poor, .68 Good, .65 Fair) take the last three cells.
    expect(cellsBySlice()).toEqual({ Critical: 3, Poor: 13, Fair: 27, 'Not recorded': 16, Good: 41 })
    expect(document.querySelectorAll('.hl-chart__cell')).toHaveLength(100)
    const grid = screen.getByRole('img')
    expect(grid).toHaveAttribute('aria-label', '3.5% Critical, 12.7% Poor, 26.7% Fair, 16.5% Not recorded, 40.7% Good')
    expect([...document.querySelectorAll('.hl-chart__cell')].every(cell => cell.getAttribute('aria-hidden') === 'true')).toBe(true)
    expect(within(screen.getByRole('table')).getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['Critical', 'Poor', 'Fair', 'Not recorded', 'Good'])
  })

  it('fills cells in slice order from the first cell, a contiguous block per slice, coloured by slice position', () => {
    render(<Chart definition={{ kind: 'waffle', accessibleName: 'Funding', slices: [{ label: 'Funded', value: 72 }, { label: 'Unfunded', value: 28 }] }} />)
    const cells = [...document.querySelectorAll<HTMLElement>('.hl-chart__cell')]
    expect(cells.slice(0, 72).every(cell => cell.getAttribute('data-slice') === 'Funded')).toBe(true)
    expect(cells.slice(72).every(cell => cell.getAttribute('data-slice') === 'Unfunded')).toBe(true)
    expect(cells[0].style.getPropertyValue('--hl-chart-series')).toBe('var(--hl-chart-series-1)')
    expect(cells[99].style.getPropertyValue('--hl-chart-series')).toBe('var(--hl-chart-series-2)')
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', '72% Funded, 28% Unfunded')
    expect([...document.querySelectorAll('.hl-chart__legend-item')].map(item => item.textContent)).toEqual(['72 Funded 72%', '28 Unfunded 28%'])
  })

  it('keeps the same cell order in RTL, so the grid fills from the top-start', () => {
    render(<HarborlineLocaleProvider locale="ar-SA" direction="rtl">
      <Chart definition={{ kind: 'waffle', accessibleName: 'التمويل', slices: [{ label: 'ممول', value: 72 }, { label: 'غير ممول', value: 28 }] }} />
    </HarborlineLocaleProvider>)
    expect(screen.getByRole('figure')).toHaveAttribute('dir', 'rtl')
    const cells = [...document.querySelectorAll('.hl-chart__cell')]
    expect(cells[0]).toHaveAttribute('data-slice', 'ممول')
    expect(cells[71]).toHaveAttribute('data-slice', 'ممول')
    expect(cells[72]).toHaveAttribute('data-slice', 'غير ممول')
  })

  it('draws nothing for zero and missing slices, keeps them in the legend and table, and keeps later colours', () => {
    render(<Chart definition={{ kind: 'waffle', accessibleName: 'Mix', slices: [{ label: 'A', value: 0 }, { label: 'B', value: null }, { label: 'C', value: 3 }, { label: 'D', value: 1 }] }} />)
    expect(cellsBySlice()).toEqual({ C: 75, D: 25 })
    expect(document.querySelector<HTMLElement>('[data-slice="C"]')?.style.getPropertyValue('--hl-chart-series')).toBe('var(--hl-chart-series-3)')
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', '75% C, 25% D')
    expect([...document.querySelectorAll('.hl-chart__legend-item')].map(item => item.textContent)).toEqual(['0 A 0%', 'B', '3 C 75%', '1 D 25%'])
    expect(within(screen.getByRole('table')).getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['A', 'B', 'C', 'D'])
  })

  it('states a share too small for one cell in the name and legend instead of inventing a cell', () => {
    render(<Chart definition={{ kind: 'waffle', accessibleName: 'Tiny', slices: [{ label: 'Rare', value: 3 }, { label: 'Common', value: 997 }] }} />)
    expect(cellsBySlice()).toEqual({ Common: 100 })
    expect(screen.getByRole('img')).toHaveAttribute('aria-label', '0.3% Rare, 99.7% Common')
    expect(document.querySelector('.hl-chart__legend-item')).toHaveTextContent('3 Rare 0.3%')
  })

  it('draws the empty state with nothing above zero and rejects negative values', () => {
    render(<Chart definition={{ kind: 'waffle', slices: [{ label: 'A', value: 0 }] }} />)
    expect(document.querySelector('.hl-chart__visual')).toHaveAttribute('data-chart-state', 'empty')
    expect(() => render(<Chart definition={{ kind: 'waffle', slices: [{ label: 'A', value: -1 }] }} />)).toThrow('negative-value')
  })

  it('works at compact size with the table out of sight', () => {
    render(<Chart size="compact" definition={{ kind: 'waffle', accessibleName: 'Funding', legend: 'hidden', slices: [{ label: 'Funded', value: 72 }, { label: 'Unfunded', value: 28 }] }} />)
    expect(screen.getByRole('figure')).toHaveAttribute('data-size', 'compact')
    expect(document.querySelectorAll('.hl-chart__cell')).toHaveLength(100)
    expect(document.querySelector('.hl-chart__data')).toHaveAttribute('data-chart-data', 'hidden')
  })
})
