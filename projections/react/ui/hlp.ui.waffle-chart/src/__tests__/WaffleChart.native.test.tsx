import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'

import { WaffleChart, WaffleChartField, WaffleChartLegend, WaffleChartLegendItem, type WaffleSegment } from '../WaffleChart'
import { qualityCases } from './fixtures'

const segments: WaffleSegment[] = [
  { key: 'no_work_order', label: 'No work order', value: 2, tone: 'danger', pattern: 'dotted' },
  { key: 'open', label: 'Open', value: 1, tone: 'warning' },
]

function Selectable() {
  const [selected, setSelected] = useState<string | null>(null)
  return <WaffleChart segments={segments} label="3 records by work status" selectedKey={selected} onSegmentSelect={setSelected}>
    <WaffleChartLegend label="Select a work status" />
    <WaffleChartField />
  </WaffleChart>
}

describe('WaffleChart React projection', () => {
  it('tabs to one pill only, moves with arrows and toggles with Enter and Space', async () => {
    render(<Selectable />)
    await userEvent.tab()
    expect(screen.getByRole('button', { name: '2 No work order' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: '1 Open' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: '1 Open' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard(' ')
    expect(screen.getByRole('button', { name: '1 Open' })).toHaveAttribute('aria-pressed', 'false')
    await userEvent.tab()
    expect(document.activeElement).toBe(document.body)
  })

  it('lets the consumer relabel legend items', () => {
    const { container } = render(<WaffleChart segments={segments} label="Records">
      <WaffleChartLegend label="Status">{segment => <WaffleChartLegendItem key={segment.key} segment={segment}>{segment.label.toUpperCase()}</WaffleChartLegendItem>}</WaffleChartLegend>
    </WaffleChart>)
    expect([...container.querySelectorAll('.hl-waffle-chart__legend-item')].map(item => item.textContent)).toEqual(['2 NO WORK ORDER', '1 OPEN'])
  })

  it('emits the same markup as the Blazor projection', () => {
    // The same literal as WaffleChartTests.ThePartsAndTheReactProjectionEmitTheSameMarkup in the Blazor host.
    const expected = '<div class="hl-waffle-chart">'
      + '<div aria-label="Status" class="hl-waffle-chart__legend" role="group"><button class="hl-waffle-chart__legend-item" data-pattern="dotted" data-tone="danger" aria-pressed="false" tabindex="0" type="button"><span aria-hidden="true" class="hl-waffle-chart__swatch"></span><span class="hl-waffle-chart__legend-text"><span class="hl-waffle-chart__legend-count">2</span> No work order</span></button><button class="hl-waffle-chart__legend-item" data-tone="warning" aria-pressed="false" tabindex="-1" type="button"><span aria-hidden="true" class="hl-waffle-chart__swatch"></span><span class="hl-waffle-chart__legend-text"><span class="hl-waffle-chart__legend-count">1</span> Open</span></button></div>'
      + '<div class="hl-waffle-chart__field" style="--hl-waffle-chart-columns:20;--hl-waffle-chart-narrow-columns:10"><div aria-label="Records: 2 No work order, 1 Open" class="hl-waffle-chart__grid" role="img"><span class="hl-waffle-chart__cell" data-pattern="dotted" data-tone="danger" title="No work order: 2 (67%)"></span><span class="hl-waffle-chart__cell" data-pattern="dotted" data-tone="danger" title="No work order: 2 (67%)"></span><span class="hl-waffle-chart__cell" data-tone="warning" title="Open: 1 (33%)"></span></div>'
      + '<table class="hl-waffle-chart__table"><caption>Records</caption><tbody><tr><th scope="row">No work order</th><td>2 (67%)</td></tr><tr><th scope="row">Open</th><td>1 (33%)</td></tr></tbody></table></div>'
      + '</div>'
    expect(renderToStaticMarkup(<WaffleChart segments={segments} label="Records" onSegmentSelect={() => {}}>
      <WaffleChartLegend label="Status" />
      <WaffleChartField />
    </WaffleChart>)).toBe(expected)
  })

  it('consumes every frozen quality case', () => {
    expect([...new Set(qualityCases.map(value => value.id))]).toEqual([
      'waffle-chart.quality.names',
      'waffle-chart.quality.keyboard',
      'waffle-chart.quality.focus',
      'waffle-chart.quality.targets',
      'waffle-chart.quality.not-colour-only',
      'waffle-chart.quality.forced-colors',
      'waffle-chart.quality.reflow',
      'waffle-chart.quality.rtl',
      'waffle-chart.quality.number-format',
      'waffle-chart.quality.light-dark',
      'waffle-chart.quality.tokens',
      'waffle-chart.quality.reduced-motion',
      'waffle-chart.quality.visual-parity',
    ])
  })
})
