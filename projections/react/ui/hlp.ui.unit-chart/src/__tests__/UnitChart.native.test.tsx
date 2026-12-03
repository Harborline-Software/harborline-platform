import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { render, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { UnitChart, UnitChartCell, UnitChartField, UnitChartLegend, UnitChartLegendItem, type UnitChartRecord } from '../UnitChart'
import { qualityCases } from './fixtures'

const records: UnitChartRecord[] = [
  { id: 'W-1', label: 'W-1 · Replace boiler valve', category: 'Overdue', tone: 'critical' },
  { id: 'W-2', label: 'W-2 · Clear roof drain', category: 'Open', tone: 'fair' },
  { id: 'W-3', label: 'W-3 · Service lift', category: 'Done', tone: 'good' },
]

describe('UnitChart React projection', () => {
  it('opens a cell from the keyboard with Enter and Space', async () => {
    const onOpen = vi.fn()
    render(<UnitChart records={records}><UnitChartField label="3 work orders by status" onOpen={onOpen} /></UnitChart>)
    await userEvent.tab()
    expect(screen.getByRole('button', { name: 'W-1 · Replace boiler valve — Overdue' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await userEvent.tab()
    await userEvent.keyboard(' ')
    expect(onOpen.mock.calls.map(call => call[0].id)).toEqual(['W-1', 'W-2'])
  })

  it('lets the consumer compose legend items and cells', () => {
    const { container } = render(<UnitChart records={records}>
      <UnitChartLegend label="Status">{category => <UnitChartLegendItem key={category.name} category={category}>{category.name.toUpperCase()}</UnitChartLegendItem>}</UnitChartLegend>
      <UnitChartField label="Work orders">{record => <UnitChartCell key={record.id} record={record} data-kind="custom" />}</UnitChartField>
    </UnitChart>)
    expect([...container.querySelectorAll('.hl-unit-chart__legend-item')].map(item => item.textContent)).toEqual(['1 OVERDUE', '1 OPEN', '1 DONE'])
    expect(container.querySelectorAll('[data-kind="custom"]')).toHaveLength(3)
  })

  it('emits the same markup as the Blazor projection', () => {
    // The same literal as UnitChartTests.ThePartsAndTheReactProjectionEmitTheSameMarkup in the Blazor host.
    const expected = '<div class="hl-unit-chart" data-mode="toned">'
      + '<div aria-label="Status" class="hl-unit-chart__legend" role="group"><button class="hl-unit-chart__legend-item" data-slot="critical" aria-pressed="false" type="button"><span aria-hidden="true" class="hl-unit-chart__swatch"></span><span class="hl-unit-chart__legend-text"><span class="hl-unit-chart__legend-count">1</span> Overdue</span></button></div>'
      + '<ul aria-label="Work orders" class="hl-unit-chart__field" data-density="l" role="list"><li class="hl-unit-chart__cell" data-slot="critical" style="--hl-unit-chart-i:0"><button class="hl-unit-chart__mark" title="W-1 · Replace boiler valve — Overdue" type="button"><span class="hl-unit-chart__text">W-1 · Replace boiler valve — Overdue</span></button></li></ul>'
      + '</div>'
    expect(renderToStaticMarkup(<UnitChart records={records.slice(0, 1)}>
      <UnitChartLegend label="Status" onValueChange={() => {}} />
      <UnitChartField label="Work orders" onOpen={() => {}} />
    </UnitChart>)).toBe(expected)
  })

  it('keeps the field narrow-safe with a container query and hatches the alternate shade', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    expect(css).toContain('container-type: inline-size;')
    expect(css).toContain("[data-alternate='true']")
    expect(css).toContain('repeating-linear-gradient(135deg')
    expect(css).toContain('@media (forced-colors: active)')
  })

  it('consumes every frozen quality case', () => {
    expect([...new Set(qualityCases.map(value => value.id))]).toEqual([
      'unit-chart.quality.names',
      'unit-chart.quality.keyboard',
      'unit-chart.quality.focus',
      'unit-chart.quality.not-colour-only',
      'unit-chart.quality.forced-colors',
      'unit-chart.quality.reflow',
      'unit-chart.quality.rtl',
      'unit-chart.quality.number-format',
      'unit-chart.quality.light-dark',
      'unit-chart.quality.tokens',
      'unit-chart.quality.reduced-motion',
      'unit-chart.quality.visual-parity',
    ])
  })
})
