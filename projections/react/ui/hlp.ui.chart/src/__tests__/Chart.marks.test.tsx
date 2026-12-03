import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Chart } from '../Chart'
import type { BarChartDefinition, ChartDefinition } from '../Chart.types'
import { fixture, sharedCases } from './fixtures'

const years: BarChartDefinition = {
  kind: 'bar',
  accessibleName: 'Renewal cost by year',
  categories: ['2026', '2027', '2028', '2029'],
  series: [{ name: 'Renewal cost', values: [40, 0, null, 10] }],
}

function sizes(): (string | null)[] {
  return [...document.querySelectorAll<HTMLElement>('.hl-chart__bar')].map(bar => bar.style.getPropertyValue('--hl-chart-size') || null)
}

describe('Chart bar, segmented and compact presentations', () => {
  it('chart.bar draws one bar per series value on a zero-based scale, marks zero and omits missing', () => {
    fixture(sharedCases, 'chart.bar')
    render(<Chart definition={years} />)
    const figure = screen.getByRole('figure', { name: 'Renewal cost by year' })
    expect(figure).toHaveAttribute('data-chart-kind', 'bar')
    expect(document.querySelector('.hl-chart__bars')).toHaveAttribute('data-orientation', 'vertical')
    expect([...document.querySelectorAll('.hl-chart__group')].map(group => group.getAttribute('data-category'))).toEqual(['2026', '2027', '2028', '2029'])
    expect([...document.querySelectorAll('.hl-chart__bar')].map(bar => bar.getAttribute('data-value-state'))).toEqual(['present', 'zero', 'missing', 'present'])
    expect(sizes()).toEqual(['100%', '0%', null, '25%'])
    expect([...document.querySelectorAll('.hl-chart__scale > span')].map(tick => tick.textContent)).toEqual(['40', '20', '0'])
    expect([...document.querySelectorAll('.hl-chart__categories > span')].map(label => label.textContent)).toEqual(['2026', '2027', '2028', '2029'])
    expect(document.querySelector('.hl-chart__bar')).toHaveAttribute('title', 'Renewal cost · 2026 · 40')
    expect(document.querySelectorAll('.hl-chart__bar')[2]).not.toHaveAttribute('title')
    expect(within(screen.getByRole('table')).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['40', '0', 'null', '10'])
  })

  it('chart.bar lays bars horizontally on request without changing the data order', () => {
    render(<Chart definition={{ ...years, orientation: 'horizontal' }} />)
    expect(document.querySelector('.hl-chart__bars')).toHaveAttribute('data-orientation', 'horizontal')
    expect(sizes()).toEqual(['100%', '0%', null, '25%'])
  })

  it('chart.bar-reference extends the scale to the reference and lists it in the accessible data', () => {
    fixture(sharedCases, 'chart.bar-reference')
    render(<Chart definition={{ ...years, reference: { label: 'Annual budget', value: 80 } }} />)
    expect(sizes()).toEqual(['50%', '0%', null, '12.5%'])
    const reference = document.querySelector<HTMLElement>('.hl-chart__reference')
    expect(reference?.style.getPropertyValue('--hl-chart-at')).toBe('100%')
    expect(reference).toHaveTextContent('Annual budget 80')
    const footer = document.querySelector('tfoot')
    expect(within(footer as HTMLElement).getByRole('rowheader')).toHaveTextContent('Annual budget')
    expect(within(footer as HTMLElement).getByRole('cell')).toHaveTextContent('80')
  })

  it('chart.bar-reference takes a caller maximum so small multiples share one scale', () => {
    render(<Chart definition={{ ...years, maximum: 160 }} />)
    expect(sizes()).toEqual(['25%', '0%', null, '6.25%'])
    expect([...document.querySelectorAll('.hl-chart__scale > span')].map(tick => tick.textContent)).toEqual(['160', '80', '0'])
  })

  it('chart.segmented fills the whole at any scale: fractional values become the same shares as whole ones', () => {
    render(<Chart definition={{ kind: 'segmented', accessibleName: 'Small', slices: [{ label: 'A', value: 0.1 }, { label: 'B', value: 0.2 }] }} />)
    expect([...document.querySelectorAll<HTMLElement>('.hl-chart__segment')].map(segment => segment.style.getPropertyValue('--hl-chart-share'))).toEqual(['33.333', '66.667'])
  })

  it('chart.segmented keeps equal parts equal when the values would overflow their sum', () => {
    render(<Chart definition={{ kind: 'segmented', accessibleName: 'Huge', slices: [{ label: 'A', value: 1e308 }, { label: 'B', value: 1e308 }] }} />)
    expect([...document.querySelectorAll<HTMLElement>('.hl-chart__segment')].map(segment => segment.style.getPropertyValue('--hl-chart-share'))).toEqual(['50', '50'])
  })

  it('chart.bar sizes a bar at the top of a huge scale without overflowing', () => {
    render(<Chart definition={{ kind: 'bar', accessibleName: 'Huge', categories: ['A'], series: [{ name: 'S', values: [1e307] }] }} />)
    expect(sizes()).toEqual(['100%'])
  })

  it('chart.compact keeps a visible dot for a value with no neighbour to join', () => {
    render(<Chart size="compact" definition={{ kind: 'line', accessibleName: 'Isolated', legend: 'hidden', categories: ['A', 'B', 'C'], series: [{ name: 'S', values: [null, 5, null] }] }} />)
    expect(document.querySelector('.hl-chart__line')?.getAttribute('d')).toMatch(/^M [\d.]+ [\d.]+ l 0 0$/)
  })

  it('chart.bar-invalid rejects negative bar and segment values and an unnamed reference', () => {
    fixture(sharedCases, 'chart.bar-invalid')
    expect(() => render(<Chart definition={{ ...years, series: [{ name: 'A', values: [-1, 0, 0, 0] }] }} />)).toThrow('negative-value')
    expect(() => render(<Chart definition={{ kind: 'segmented', slices: [{ label: 'A', value: -1 }] }} />)).toThrow('negative-value')
    expect(() => render(<Chart definition={{ ...years, reference: { label: ' ', value: 1 } }} />)).toThrow('label-required')
    expect(() => render(<Chart definition={{ ...years, series: [{ name: 'A', values: [1] }] }} />)).toThrow('category-value-count-mismatch')
  })

  it('chart.segmented splits one whole in caller order, omits zero and missing parts, and keeps entity colours', () => {
    fixture(sharedCases, 'chart.segmented')
    const definition: ChartDefinition = {
      kind: 'segmented',
      accessibleName: 'Records by condition band',
      slices: [
        { label: 'Critical', value: 42 },
        { label: 'Poor', value: 0 },
        { label: 'Fair', value: null },
        { label: 'Good', value: 493 },
      ],
    }
    render(<Chart definition={definition} />)
    const segments = [...document.querySelectorAll<HTMLElement>('.hl-chart__segment')]
    expect(segments.map(segment => segment.getAttribute('data-slice'))).toEqual(['Critical', 'Good'])
    // Shares are normalised to percent of the drawn total (42 + 493 = 535), so the flex weights never sum below one.
    expect(segments.map(segment => segment.style.getPropertyValue('--hl-chart-share'))).toEqual(['7.85', '92.15'])
    expect(segments.map(segment => segment.style.getPropertyValue('--hl-chart-series'))).toEqual(['var(--hl-chart-series-1)', 'var(--hl-chart-series-4)'])
    expect(segments[0]).toHaveAttribute('title', 'Critical · 42')
    const items = [...document.querySelectorAll('.hl-chart__legend-item')]
    expect(items.map(item => item.textContent)).toEqual(['42 Critical', '0 Poor', 'Fair', '493 Good'])
    expect(items.map(item => item.querySelector('.hl-chart__legend-key')?.getAttribute('style'))).toEqual([
      '--hl-chart-series: var(--hl-chart-series-1);', '--hl-chart-series: var(--hl-chart-series-2);',
      '--hl-chart-series: var(--hl-chart-series-3);', '--hl-chart-series: var(--hl-chart-series-4);',
    ])
    expect(within(screen.getByRole('table')).getAllByRole('rowheader').map(cell => cell.textContent)).toEqual(['Critical', 'Poor', 'Fair', 'Good'])
  })

  it('chart.segmented with nothing above zero draws the empty state', () => {
    render(<Chart definition={{ kind: 'segmented', slices: [{ label: 'A', value: 0 }, { label: 'B', value: null }] }} />)
    expect(document.querySelector('.hl-chart__visual')).toHaveAttribute('data-chart-state', 'empty')
  })

  it('chart.compact drops the disclosure and fixed chrome but keeps a named figure and its data table', () => {
    fixture(sharedCases, 'chart.compact')
    render(<Chart size="compact" definition={{ kind: 'line', accessibleName: 'Equipment value, last 5 weeks', legend: 'hidden', categories: ['W1', 'W2', 'W3'], series: [{ name: 'Value', values: [18.9, 18.9, 19] }] }} />)
    const figure = screen.getByRole('figure', { name: 'Equipment value, last 5 weeks' })
    expect(figure).toHaveAttribute('data-size', 'compact')
    expect(figure.querySelector('details, summary')).toBeNull()
    expect(document.querySelector('.hl-chart__data')).toHaveAttribute('data-chart-data', 'hidden')
    expect(within(screen.getByRole('table')).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['18.9', '18.9', '19'])
    const graphic = document.querySelector('.hl-chart__graphic')
    expect(graphic).toHaveAttribute('preserveAspectRatio', 'none')
    expect(document.querySelectorAll('.hl-chart__axis, .hl-chart__point')).toHaveLength(0)
    expect(document.querySelector('.hl-chart__line')).toBeInTheDocument()
  })

  it('chart.compact hides its data table without a scroll container, so it is no invisible tab stop', () => {
    render(<Chart size="compact" definition={{ kind: 'line', accessibleName: 'Hidden data', legend: 'hidden', categories: ['A'], series: [{ name: 'S', values: [1] }] }} />)
    expect(document.querySelector('.hl-chart__data[data-chart-data="hidden"] > table')).toBeInTheDocument()
    expect(document.querySelector('.hl-chart__table-scroll')).toBeNull()
    expect(document.querySelector('[tabindex]')).toBeNull()
  })

  it('a disclosed data table scrolls in a focusable region named by its summary', () => {
    render(<Chart dataSummaryLabel="Chart data" definition={{ kind: 'line', accessibleName: 'Shown data', categories: ['A'], series: [{ name: 'S', values: [1] }] }} />)
    const scroll = document.querySelector('details > .hl-chart__table-scroll')
    expect(scroll).toHaveAttribute('role', 'region')
    expect(scroll).toHaveAttribute('tabindex', '0')
    expect(scroll).toHaveAttribute('aria-label', 'Chart data')
  })

  it('chart.compact crops a donut to its ring so the container sizes it', () => {
    render(<Chart size="compact" definition={{ kind: 'donut', legend: 'hidden', slices: [{ label: 'Assessed', value: 5 }, { label: 'Not assessed', value: 95 }] }} />)
    expect(document.querySelector('.hl-chart__graphic')).toHaveAttribute('viewBox', '202 42 236 236')
  })

  it('keeps the regular presentation for line charts', () => {
    render(<Chart definition={{ categories: ['A'], series: [{ name: 'S', values: [1] }] }} />)
    expect(screen.getByRole('figure')).toHaveAttribute('data-size', 'regular')
    expect(document.querySelector('.hl-chart__graphic')).toHaveAttribute('viewBox', '0 0 640 320')
    expect(document.querySelector('.hl-chart__graphic')).not.toHaveAttribute('preserveAspectRatio')
    expect(document.querySelector('summary')).toBeInTheDocument()
  })
})
