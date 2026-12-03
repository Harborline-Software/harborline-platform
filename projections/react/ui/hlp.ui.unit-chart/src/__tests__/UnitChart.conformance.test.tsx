import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import {
  UnitChart,
  UnitChartCount,
  UnitChartField,
  UnitChartHeader,
  UnitChartLegend,
  type UnitChartRecord,
  type UnitChartTone,
} from '../UnitChart'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.unit-chart/fixtures.yaml),
// which the component never reads; its thresholds and colours are the DES-0008 prototype's.
const css = () => readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
const rule = (selector: string, source = css()) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return source.match(new RegExp(`${escaped} \\{([^}]*)\\}`))?.[1] ?? ''
}

interface Group { category: string; tone?: UnitChartTone; count: number }
const expand = (groups: Group[]): UnitChartRecord[] => groups.flatMap(group => Array.from({ length: group.count }, (_, index) => ({
  id: `${group.category}-${index + 1}`,
  label: `${group.category}-${index + 1}`,
  category: group.category,
  ...(group.tone ? { tone: group.tone } : {}),
})))

function Full({ records, value, onValueChange, onOpen }: {
  records: UnitChartRecord[]
  value?: string | null
  onValueChange?: (value: string | null) => void
  onOpen?: (record: UnitChartRecord) => void
}) {
  return <UnitChart records={records}>
    <UnitChartHeader><UnitChartCount /> records by condition</UnitChartHeader>
    <UnitChartLegend label="Filter records by condition" value={value} onValueChange={onValueChange} />
    <UnitChartField label={`${records.length} records by condition`} onOpen={onOpen} />
  </UnitChart>
}

const legendItems = (root: ParentNode) => [...root.querySelectorAll('.hl-unit-chart__legend-item')]
const legendText = (item: Element) => item.textContent ?? ''

describe('UnitChart shared fixtures', () => {
  it('unit-chart.order', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.order')
    const { container } = render(<Full records={expand(input.groups as Group[])} />)
    expect(container.querySelector('.hl-unit-chart')).toHaveAttribute('data-mode', expected.mode)
    const items = legendItems(container)
    const categories = expected.categories as string[]
    const counts = expected.counts as number[]
    expect(items.map(legendText)).toEqual(categories.map((category, index) => `${counts[index]} ${category}`))
    expect(items.map(item => item.getAttribute('data-slot'))).toEqual(expected.slots)
    expect(items.map(item => item.getAttribute('data-alternate') === 'true')).toEqual(expected.alt)
    const cells = [...container.querySelectorAll('.hl-unit-chart__cell')]
    expect(cells.slice(0, 4).map(cell => cell.querySelector('.hl-unit-chart__text')?.textContent?.split(' — ')[0])).toEqual(expected.firstCells)
    expect(cells.map(cell => cell.getAttribute('data-slot'))).toEqual((expected.slots as string[]).flatMap((slot, index) => Array(counts[index]).fill(slot)))
  })

  it('unit-chart.categorical', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.categorical')
    const { container } = render(<Full records={expand(input.groups as Group[])} />)
    expect(container.querySelector('.hl-unit-chart')).toHaveAttribute('data-mode', expected.mode)
    const items = legendItems(container)
    expect(items.map(item => legendText(item).replace(/^\d+ /, ''))).toEqual(expected.categories)
    expect(items.map(item => item.getAttribute('data-slot'))).toEqual(expected.slots)
    expect(items.map(item => item.getAttribute('data-alternate') === 'true')).toEqual(expected.alt)
  })

  it('unit-chart.colours', () => {
    const { expected } = fixture(sharedCases, 'unit-chart.colours')
    const light = rule('.hl-unit-chart')
    for (const [slot, colour] of Object.entries(expected.tokens as Record<string, string>)) {
      expect(light).toContain(`--hl-unit-chart-${slot}: ${colour};`)
      expect(css()).toContain(`[data-slot='${slot}'] { --hl-unit-chart-hue: var(--hl-unit-chart-${slot});`)
    }
    const dark = rule(".hl-unit-chart[data-theme='dark']")
    for (const [slot, colour] of Object.entries(expected.darkTokens as Record<string, string>)) expect(dark).toContain(`--hl-unit-chart-${slot}: ${colour};`)
  })

  it('unit-chart.density', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.density')
    const densities = (input.counts as number[]).map(count => {
      const { container, unmount } = render(<Full records={expand([{ category: 'Good', tone: 'good', count }])} />)
      const density = container.querySelector('.hl-unit-chart__field')?.getAttribute('data-density')
      unmount()
      return density
    })
    expect(densities).toEqual(expected.density)
    for (const [density, columns] of Object.entries(expected.columns as Record<string, number>)) {
      expect(rule(`.hl-unit-chart__field[data-density='${density}']`)).toContain(`grid-template-columns: repeat(${columns}, minmax(0, 1fr));`)
    }
    const narrow = css().slice(css().indexOf('@container (max-width: 640px)'))
    for (const [density, columns] of Object.entries(expected.narrowColumns as Record<string, number>)) {
      expect(narrow).toContain(`.hl-unit-chart__field[data-density='${density}']`)
      expect(narrow).toContain(`grid-template-columns: repeat(${columns}, minmax(0, 1fr));`)
    }
  })

  it('unit-chart.cells', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.cells')
    const records = input.records as UnitChartRecord[]
    const onOpen = vi.fn()
    const { unmount } = render(<UnitChart records={records}><UnitChartField label={String(input.fieldLabel)} onOpen={onOpen} /></UnitChart>)
    const list = screen.getByRole('list', { name: String(expected.listName) })
    expect(list.querySelectorAll('li')).toHaveLength(Number(expected.items))
    expect(screen.queryAllByRole('button')).toHaveLength(Number(expected.buttons))
    expect([...list.querySelectorAll('.hl-unit-chart__mark')].map(mark => mark.getAttribute('title'))).toEqual(expected.titles)
    expect([...list.querySelectorAll('.hl-unit-chart__mark')].map(mark => mark.textContent)).toEqual(expected.titles)
    fireEvent.click(screen.getByRole('button'))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen.mock.calls[0][0].id).toBe(expected.opened)
    unmount()
    render(<UnitChart records={records}><UnitChartField label={String(input.fieldLabel)} /></UnitChart>)
    expect(screen.queryAllByRole('button')).toHaveLength(Number(expected.buttonsWithoutHandler))
  })

  it('unit-chart.legend', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.legend')
    const records = expand(input.groups as Group[])
    const onValueChange = vi.fn()
    const { unmount } = render(<UnitChart records={records}><UnitChartLegend label={String(input.legendLabel)} value={String(input.value)} onValueChange={onValueChange} /></UnitChart>)
    const group = screen.getByRole('group', { name: String(expected.groupName) })
    const buttons = [...group.querySelectorAll('button')]
    expect(buttons.map(legendText)).toEqual(expected.items)
    expect(buttons.map(button => button.getAttribute('aria-pressed'))).toEqual(expected.pressed)
    fireEvent.click(buttons[1])
    fireEvent.click(buttons[0])
    expect(onValueChange.mock.calls.map(call => call[0])).toEqual([expected.pressGood, expected.pressPoor])
    unmount()
    const { container } = render(<UnitChart records={records}><UnitChartLegend label={String(input.legendLabel)} /></UnitChart>)
    expect(container.querySelectorAll('button')).toHaveLength(Number(expected.buttonsWithoutHandler))
    expect(legendItems(container).map(legendText)).toEqual(expected.items)
  })

  it('unit-chart.segmented', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.segmented')
    const { container } = render(<UnitChart records={expand(input.groups as Group[])}><UnitChartField label={String(input.fieldLabel)} onOpen={() => {}} /></UnitChart>)
    expect(screen.queryByRole('list') !== null).toBe(expected.list)
    const bar = screen.getByRole(String(expected.role), { name: String(expected.name) })
    const segments = [...bar.querySelectorAll('.hl-unit-chart__segment')] as HTMLElement[]
    expect(segments.map(segment => Number(segment.style.flexGrow))).toEqual(expected.grow)
    expect(segments.map(segment => segment.getAttribute('title'))).toEqual(expected.titles)
    expect(container.querySelectorAll('.hl-unit-chart__cell')).toHaveLength(0)
  })

  it('unit-chart.header', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.header')
    const { container } = render(<Full records={expand(input.groups as Group[])} />)
    expect(container.querySelector('.hl-unit-chart__header .hl-unit-chart__count')).toHaveTextContent(String(expected.count))
  })

  it('unit-chart.motion', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.motion')
    const { container } = render(<Full records={expand(input.groups as Group[])} />)
    const cells = [...container.querySelectorAll('.hl-unit-chart__cell')] as HTMLElement[]
    for (const [index, delay] of Object.entries(expected.delays as Record<string, string>)) {
      expect(cells[Number(index)].style.getPropertyValue('--hl-unit-chart-i')).toBe(delay)
    }
    const reduced = css().slice(css().indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced).toContain(String(expected.reducedMotionRule))
  })

  it('unit-chart.invalid-input', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.invalid-input')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<UnitChart records={input.duplicate as UnitChartRecord[]} />)).toThrow(String(expected.duplicate))
    expect(() => render(<UnitChart records={input.blank as UnitChartRecord[]} />)).toThrow(String(expected.blank))
    vi.restoreAllMocks()
  })

  it('unit-chart.projection-equivalence', () => {
    const { input, expected } = fixture(sharedCases, 'unit-chart.projection-equivalence')
    const part = String(expected.partClass)
    const { container } = render(<UnitChart className="consumer" data-test="x" records={expand(input.groups as Group[])}>
      <UnitChartHeader className={part}><UnitChartCount className={part} /> records</UnitChartHeader>
      <UnitChartLegend className={part} label="Filter" />
      <UnitChartField className={part} label="Records" />
    </UnitChart>)
    const root = container.querySelector('.hl-unit-chart')!
    expect([...root.classList]).toEqual(expected.rootClasses)
    expect(root).toHaveAttribute('data-test', expected.dataTest)
    expect([...root.children].map(child => child.classList[0])).toEqual(expected.children)
    for (const child of [...root.children, root.querySelector('.hl-unit-chart__count')!]) expect(child).toHaveClass(part)
  })
})
