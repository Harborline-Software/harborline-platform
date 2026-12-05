import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Chart } from '../Chart'
import type { DonutChartSlice } from '../Chart.types'
import { fixture, sharedCases } from './fixtures'

const workStatus: DonutChartSlice[] = [
  { label: 'No work order', value: 8, tone: 'danger', pattern: 'hatched' },
  { label: 'Not started', value: 18, tone: 'warning', pattern: 'dotted' },
  { label: 'In progress', value: 3, tone: 'info' },
  { label: 'Done', value: 11, tone: 'success', pattern: 'solid' },
  { label: 'On hold', value: 2, tone: 'neutral' },
  { label: 'Flagged', value: 1, tone: 'accent' },
]

const series = (element: Element | null) => (element as HTMLElement | null)?.style.getPropertyValue('--hl-chart-series')

describe('Chart slice tone and pattern', () => {
  it('chart.slice-tone gives toned segments and their legend keys the tone colour, and carries each pattern to both', () => {
    fixture(sharedCases, 'chart.slice-tone')
    render(<Chart definition={{ kind: 'segmented', accessibleName: 'Work status', slices: workStatus }} />)
    const segments = [...document.querySelectorAll('.hl-chart__segment')]
    expect(segments.map(segment => segment.getAttribute('data-tone'))).toEqual(['danger', 'warning', 'info', 'success', 'neutral', 'accent'])
    expect(segments.map(series)).toEqual([
      'var(--hl-chart-tone-danger)', 'var(--hl-chart-tone-warning)', 'var(--hl-chart-tone-info)',
      'var(--hl-chart-tone-success)', 'var(--hl-chart-tone-neutral)', 'var(--hl-chart-tone-accent)',
    ])
    expect(segments.map(segment => segment.getAttribute('data-fill'))).toEqual(['hatched', 'dotted', null, 'solid', null, null])
    const keys = [...document.querySelectorAll('.hl-chart__legend-key')]
    expect(keys.map(key => key.getAttribute('data-tone'))).toEqual(['danger', 'warning', 'info', 'success', 'neutral', 'accent'])
    expect(keys.map(key => key.getAttribute('data-fill'))).toEqual(['hatched', 'dotted', null, 'solid', null, null])
    expect(series(keys[0])).toBe('var(--hl-chart-tone-danger)')
  })

  it('keeps the positional colour for an untoned slice beside a toned one', () => {
    render(<Chart definition={{ kind: 'segmented', accessibleName: 'Mixed', slices: [{ label: 'Late', value: 2, tone: 'danger' }, { label: 'Other', value: 5 }] }} />)
    const segments = document.querySelectorAll('.hl-chart__segment')
    expect(segments[1]).not.toHaveAttribute('data-tone')
    expect(series(segments[1])).toBe('var(--hl-chart-series-2)')
  })

  it('gives a toned donut slice its tone colour', () => {
    render(<Chart definition={{ kind: 'donut', accessibleName: 'Status', slices: [{ label: 'Late', value: 2, tone: 'danger' }, { label: 'On time', value: 8 }] }} />)
    const slices = document.querySelectorAll('.hl-chart__slice')
    expect(slices[0]).toHaveAttribute('data-tone', 'danger')
    expect(series(slices[0])).toBe('var(--hl-chart-tone-danger)')
    expect(slices[1]).not.toHaveAttribute('data-tone')
    expect(series(slices[1])).toBe('var(--hl-chart-series-2)')
  })

  it('leaves untoned definitions exactly as before', () => {
    render(<Chart definition={{ kind: 'segmented', accessibleName: 'Plain', slices: [{ label: 'A', value: 1 }, { label: 'B', value: 2 }] }} />)
    expect(document.querySelectorAll('[data-tone], [data-fill]')).toHaveLength(0)
    expect([...document.querySelectorAll('.hl-chart__segment')].map(series)).toEqual(['var(--hl-chart-series-1)', 'var(--hl-chart-series-2)'])
  })
})
