import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'

import { Chart } from '../Chart'

describe('Chart renderer semantic and graphic properties', () => {
  it('uses the first nonblank name and trims names and summaries', () => {
    render(<HarborlineLocaleProvider catalog={{ 'charts.chart': 'Localized chart' }}>
      <Chart dataSummaryLabel="  Details  " definition={{ accessibleName: ' \t ', title: '  Revenue  ', categories: ['A'], series: [{ name: 'S', values: [1] }] }} />
    </HarborlineLocaleProvider>)
    expect(screen.getByRole('figure')).toHaveAttribute('aria-label', 'Revenue')
    expect(screen.getByText('Details').tagName).toBe('SUMMARY')
  })

  it('distinguishes successive line series with repeating patterns', () => {
    render(<Chart definition={{ categories: ['A'], series: [
      { name: 'One', values: [1] }, { name: 'Two', values: [2] },
      { name: 'Three', values: [3] }, { name: 'Four', values: [4] },
    ] }} />)
    const paths = [...document.querySelectorAll('.hl-chart__line')]
    expect(paths.map(path => path.getAttribute('stroke-dasharray'))).toEqual([null, '0.04 0.02', '0.01 0.015', null])
    expect([...document.querySelectorAll('.hl-chart__point')].map(point => point.getAttribute('r'))).toEqual(['4', '3', '4', '3'])
    expect([...document.querySelectorAll('[data-pattern]')].map(key => key.getAttribute('data-pattern'))).toEqual(['0', '1', '2', '0'])
  })

  it('renders quarter, half and quarter donut slices in order around their shared centre', () => {
    render(<Chart definition={{ kind: 'donut', slices: [
      { label: 'Quarter', value: 1 }, { label: 'Half', value: 2 }, { label: 'Last', value: 1 },
    ] }} />)
    const svg = document.querySelector('svg')!
    const [left, top, width, height] = (svg.getAttribute('viewBox') ?? '').split(/\s+/).map(Number)
    const cx = left + width / 2
    const cy = top + height / 2
    const paths = [...svg.querySelectorAll('[data-slice]')]
    expect(paths.map(path => path.getAttribute('data-slice'))).toEqual(['Quarter', 'Half', 'Last'])
    const arcs = paths.map(path => {
      const d = path.getAttribute('d') ?? ''
      const match = /^M\s+([^\s]+)\s+([^\s]+)\s+A\s+([^\s]+)\s+([^\s]+)\s+0\s+([01])\s+1\s+([^\s]+)\s+([^\s]+)/.exec(d)
      expect(match).not.toBeNull()
      return match!.slice(1).map(Number)
    })
    // The caller's 1:2:1 values imply cardinal endpoints and equal outer radii.
    const radius = arcs[0][2]
    expect(radius).toBeGreaterThan(0)
    expect(arcs.map(arc => arc[4])).toEqual([0, 0, 0])
    expect(arcs[0][0]).toBeCloseTo(cx); expect(arcs[0][1]).toBeCloseTo(cy - radius)
    expect(arcs[0][5]).toBeCloseTo(cx + radius); expect(arcs[0][6]).toBeCloseTo(cy)
    expect(arcs[1][5]).toBeCloseTo(cx - radius); expect(arcs[1][6]).toBeCloseTo(cy)
    expect(arcs[2][5]).toBeCloseTo(cx); expect(arcs[2][6]).toBeCloseTo(cy - radius)
  })

  it('draws a full donut as a closed ring with two arcs on each edge', () => {
    render(<Chart definition={{ kind: 'donut', slices: [{ label: 'All', value: 5 }] }} />)
    const d = document.querySelector('[data-slice="All"]')?.getAttribute('d') ?? ''
    expect(d.match(/[MLAZ]/g)).toEqual(['M', 'A', 'A', 'L', 'A', 'A', 'Z'])
    expect(d).not.toMatch(/NaN|Infinity/)
  })
})
