import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { HarborlineLocaleProvider } from '@harborline-platform/hlp.ui.locale-provider'

import { computeWaffle, type WaffleSegment } from '../compute-waffle'
import {
  WaffleChart,
  WaffleChartCount,
  WaffleChartEmpty,
  WaffleChartField,
  WaffleChartHeader,
  WaffleChartLegend,
  WaffleChartUnitNote,
} from '../WaffleChart'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.waffle-chart/fixtures.yaml),
// which the component never reads; the layout rules are the owner's WaffleChart spec.
const css = () => readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')

type Layout = { unit: number; totalCells: number; counts: Record<string, number>; wideColumns?: number; narrowColumns?: number; firstCells?: string[] }
type Input = { segments: WaffleSegment[]; unit?: number; maxCells?: number; label?: string; selectedKey?: string | null }

function checkLayout(id: string) {
  const { input, expected } = fixture(sharedCases, id)
  const { segments, unit, maxCells } = input as Input
  const want = expected as Layout
  const wide = computeWaffle(segments, { unit, maxCells })
  expect(wide.unit).toBe(want.unit)
  expect(wide.totalCells).toBe(want.totalCells)
  expect(wide.cells).toHaveLength(want.totalCells)
  expect(wide.counts).toEqual(want.counts)
  if (want.wideColumns) expect(wide.columns).toBe(want.wideColumns)
  if (want.narrowColumns) expect(computeWaffle(segments, { unit, maxCells, containerWidth: 360 }).columns).toBe(want.narrowColumns)
  if (want.firstCells) expect(wide.cells.slice(0, want.firstCells.length)).toEqual(want.firstCells)
}

function Full({ segments, label = 'Records by work status', selectedKey, onSegmentSelect, unit, maxCells, empty = 'No records match these filters.' }: Input & { onSegmentSelect?: (key: string | null) => void; empty?: string }) {
  return <WaffleChart segments={segments} label={label} selectedKey={selectedKey} onSegmentSelect={onSegmentSelect} unit={unit} maxCells={maxCells}>
    <WaffleChartHeader><WaffleChartCount /> records by work status</WaffleChartHeader>
    <WaffleChartUnitNote>{n => `1 cell = ${n} records`}</WaffleChartUnitNote>
    <WaffleChartLegend label="Select a work status" />
    <WaffleChartField />
    <WaffleChartEmpty>{empty}</WaffleChartEmpty>
  </WaffleChart>
}

const pills = (root: ParentNode) => [...root.querySelectorAll('.hl-waffle-chart__legend-item')] as HTMLElement[]

// The shared property generator: mulberry32, the same sequence in the Blazor host.
function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('WaffleChart shared fixtures', () => {
  it('waffle-chart.eleven', () => checkLayout('waffle-chart.eleven'))
  it('waffle-chart.thirty', () => checkLayout('waffle-chart.thirty'))
  it('waffle-chart.eighty-one', () => checkLayout('waffle-chart.eighty-one'))
  it('waffle-chart.unit-scaling', () => checkLayout('waffle-chart.unit-scaling'))
  it('waffle-chart.largest-remainder', () => checkLayout('waffle-chart.largest-remainder'))
  it('waffle-chart.no-vanish', () => checkLayout('waffle-chart.no-vanish'))

  it('waffle-chart.unit-steps', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.unit-steps')
    const units = (input.totals as number[]).map(total => computeWaffle([{ key: 'a', label: 'A', value: total, tone: 'neutral' }], { maxCells: Number(input.maxCells) }).unit)
    expect(units).toEqual(expected.units)
    const large = input.large as { total: number; maxCells: number }
    const want = expected.large as { unit: number; totalCells: number }
    const layout = computeWaffle([{ key: 'a', label: 'A', value: large.total, tone: 'neutral' }], { maxCells: large.maxCells })
    expect([layout.unit, layout.totalCells]).toEqual([want.unit, want.totalCells])
  })

  it('waffle-chart.columns', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.columns')
    const one = (total: number) => [{ key: 'a', label: 'A', value: total, tone: 'neutral' as const }]
    const totals = input.totals as number[]
    expect(totals.map(total => computeWaffle(one(total)).columns)).toEqual(expected.wide)
    expect(totals.map(total => computeWaffle(one(total), { containerWidth: 360 }).columns)).toEqual(expected.narrow)
    expect(computeWaffle(one(totals[0]), { columns: Number(input.explicit), containerWidth: 200 }).columns).toBe(expected.explicit)
  })

  it('waffle-chart.property', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.property')
    const random = mulberry32(Number(input.seed))
    const steps = (from: number) => { const out: number[] = []; for (let decade = 1; out.length < 40; decade *= 10) for (const m of [1, 2, 5]) if (m * decade >= from) out.push(m * decade); return out }
    let holds = true
    for (let iteration = 0; iteration < Number(input.iterations); iteration++) {
      const n = 1 + Math.floor(random() * 6)
      const segments: WaffleSegment[] = Array.from({ length: n }, (_, index) => ({ key: `s${index}`, label: `S${index}`, value: random() < 0.2 ? 0 : Math.floor(random() * 2000), tone: 'neutral' }))
      const unit = 1 + Math.floor(random() * 20)
      const maxCells = 1 + Math.floor(random() * 300)
      const layout = computeWaffle(segments, { unit, maxCells })
      const sum = segments.reduce((total, segment) => total + segment.value, 0)
      const nonZero = segments.filter(segment => segment.value > 0).length
      const sumOfCounts = Object.values(layout.counts).reduce((total, count) => total + count, 0)
      const expectedUnit = Math.ceil(sum / unit) <= maxCells ? unit : steps(unit).find(step => Math.ceil(sum / step) <= maxCells)
      holds &&= sumOfCounts === layout.totalCells
        && layout.cells.length === layout.totalCells
        && layout.unit === expectedUnit
        && layout.totalCells === Math.max(Math.ceil(sum / layout.unit), nonZero)
        && segments.every(segment => (segment.value > 0) === (layout.counts[segment.key] > 0))
    }
    expect(holds).toBe(expected.holds)
    // The next category beyond maxCells still gets one cell after unit scaling.
    const boundary = input.singletonBoundary as { categories: number; maxCells: number }
    const want = expected.singletonBoundary as { unit: number; totalCells: number; cellsPerCategory: number }
    const singletons = Array.from({ length: boundary.categories }, (_, i): WaffleSegment => ({ key: `boundary${i}`, label: 'Category', value: 1, tone: 'neutral' }))
    const layout = computeWaffle(singletons, { maxCells: boundary.maxCells })
    expect(layout.unit).toBe(want.unit)
    expect(layout.totalCells).toBe(want.totalCells)
    expect(layout.cells).toEqual(singletons.flatMap(segment => Array<string>(want.cellsPerCategory).fill(segment.key)))
  })

  it('waffle-chart.empty', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.empty')
    const { container } = render(<Full segments={(input as Input).segments} empty={String(expected.emptyText)} />)
    expect(computeWaffle((input as Input).segments).totalCells).toBe(expected.totalCells)
    expect(container.querySelector('.hl-waffle-chart__grid') !== null).toBe(expected.grid)
    expect(container.querySelector('table') !== null).toBe(expected.table)
    expect(container.querySelector('.hl-waffle-chart__empty')).toHaveTextContent(String(expected.emptyText))
  })

  it('waffle-chart.accessible-name', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.accessible-name')
    const { container } = render(<Full segments={(input as Input).segments} label={String(input.label)} />)
    const figure = screen.getByRole(String(expected.role), { name: String(expected.name) })
    expect(figure.getAttribute('aria-hidden') === 'true').toBe(expected.gridHidden)
    expect(container.querySelector('table caption')).toHaveTextContent(String(expected.caption))
    expect([...container.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent))).toEqual(expected.rows)
    expect(container.querySelector('.hl-waffle-chart__cell')).toHaveAttribute('title', String(expected.firstCellTitle))
    expect(container.querySelector('.hl-waffle-chart__empty')).toBeNull()
  })

  it('waffle-chart.selection', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.selection')
    const onSegmentSelect = vi.fn()
    const { container } = render(<Full segments={(input as Input).segments} selectedKey={String(input.selectedKey)} onSegmentSelect={onSegmentSelect} />)
    expect(pills(container).map(pill => pill.getAttribute('aria-pressed'))).toEqual(expected.pressed)
    expect(container.querySelectorAll(".hl-waffle-chart__cell[data-selected='true']")).toHaveLength(Number(expected.selectedCells))
    fireEvent.click(container.querySelector('.hl-waffle-chart__cell')!)
    fireEvent.click(pills(container)[1])
    expect(onSegmentSelect.mock.calls.map(call => call[0])).toEqual([expected.pressFirstCell, expected.pressSelectedPill])
    const cell = container.querySelector('.hl-waffle-chart__cell')!
    expect(cell.hasAttribute('tabindex') || cell.tagName === 'BUTTON').toBe(expected.cellsFocusable)
    expect(container.querySelectorAll(".hl-waffle-chart__legend-item[data-selected='true']")).toHaveLength(Number(expected.selectedPills))
    const { container: plain } = render(<Full segments={(input as Input).segments} selectedKey={String(input.selectedKey)} />)
    expect(plain.querySelectorAll(".hl-waffle-chart__legend-item[data-selected='true']")).toHaveLength(Number(expected.selectedPills))
  })

  it('waffle-chart.keyboard', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.keyboard')
    const segments = (input as Input).segments
    const { container, rerender } = render(<Full segments={segments} onSegmentSelect={() => {}} />)
    expect(pills(container).map(pill => pill.getAttribute('tabindex'))).toEqual(expected.tabStops)
    const name = () => document.activeElement?.querySelector('.hl-waffle-chart__legend-text')?.textContent?.replace(/^\S+ /, '')
    pills(container)[0].focus()
    fireEvent.keyDown(pills(container)[0], { key: 'ArrowRight' })
    expect(name()).toBe(expected.arrowRight)
    fireEvent.keyDown(document.activeElement!, { key: 'End' })
    expect(name()).toBe(expected.end)
    fireEvent.keyDown(document.activeElement!, { key: 'Home' })
    expect(name()).toBe(expected.home)
    rerender(<Full segments={segments} selectedKey={String(expected.selectedKey)} onSegmentSelect={() => {}} />)
    expect(pills(container).map(pill => pill.getAttribute('tabindex'))).toEqual(expected.selectedTabStops)
    // Pressing the selected pill clears the selection and keeps the tab stop on the pressed pill.
    fireEvent.click(pills(container)[(expected.selectedTabStops as string[]).indexOf('0')])
    rerender(<Full segments={segments} selectedKey={null} onSegmentSelect={() => {}} />)
    expect(pills(container).map(pill => pill.getAttribute('tabindex'))).toEqual(expected.deselectTabStops)
    rerender(<div dir="ltr"><Full segments={segments} onSegmentSelect={() => {}} /></div>)
    // JSDOM does not fully inherit direction, so set the resolved CSS property directly.
    pills(container).forEach(pill => { pill.style.direction = 'rtl' })
    expect(getComputedStyle(pills(container)[0]).direction).toBe('rtl')
    pills(container)[0].focus()
    fireEvent.keyDown(pills(container)[0], { key: 'ArrowLeft' })
    expect(name()).toBe(expected.rtlArrowLeft)
  })

  it('waffle-chart.tones', () => {
    const { expected } = fixture(sharedCases, 'waffle-chart.tones')
    for (const [tone, token] of Object.entries(expected.tokens as Record<string, string>)) {
      expect(css()).toContain(`[data-tone='${tone}'] { --hl-waffle-chart-hue: var(${token}`)
    }
    for (const [pattern, gradient] of Object.entries(expected.patterns as Record<string, string>)) {
      const rule = css().slice(css().indexOf(`[data-pattern='${pattern}']`))
      expect(rule.slice(0, rule.indexOf('}'))).toContain(gradient)
    }
    const bare = css().split('\n').filter(line => /:\s*#[0-9a-f]{3,8}\b/i.test(line))
    expect(bare).toHaveLength(Number(expected.bareHexDeclarations))
  })

  it('waffle-chart.unit-note', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.unit-note')
    const { container, unmount } = render(<Full segments={(input as Input).segments} maxCells={Number(input.maxCells)} />)
    expect(container.querySelector('.hl-waffle-chart__unit-note')).toHaveTextContent(String(expected.note))
    unmount()
    const { container: plain } = render(<Full segments={[{ key: 'a', label: 'A', value: 3, tone: 'neutral' }]} />)
    expect(plain.querySelector('.hl-waffle-chart__unit-note') !== null).toBe(expected.noteAtUnitOne)
  })

  it('waffle-chart.motion', () => {
    const { expected } = fixture(sharedCases, 'waffle-chart.motion')
    expect(css()).toContain(String(expected.animation))
    expect(css().slice(css().indexOf('@media (prefers-reduced-motion: reduce)'))).toContain(String(expected.reducedMotionRule))
    expect(css()).toContain(String(expected.dimmed))
    expect(css().slice(css().indexOf('@media (prefers-reduced-motion: reduce)'))).toContain(String(expected.reducedMotionPill))
    expect(css()).toContain(String(expected.dimmedPill))
    expect(css()).toContain(String(expected.legendText))
    expect(css()).toContain(String(expected.fieldClip))
  })

  it('waffle-chart.number-format', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.number-format')
    type Want = { count: string; legend: string[]; name: string; rows: string[][] }
    for (const locale of input.locales as string[]) {
      const chart = <WaffleChart segments={(input as Input).segments} label={String(input.label)} onSegmentSelect={() => {}}>
        <WaffleChartHeader><WaffleChartCount /></WaffleChartHeader>
        <WaffleChartLegend label="Status" />
        <WaffleChartField />
      </WaffleChart>
      const { container, unmount } = render(locale ? <HarborlineLocaleProvider locale={locale}>{chart}</HarborlineLocaleProvider> : chart)
      const want = (expected as Record<string, Want>)[locale]
      expect(container.querySelector('.hl-waffle-chart__count')?.textContent).toBe(want.count)
      expect(pills(container).map(pill => pill.querySelector('.hl-waffle-chart__legend-count')?.textContent)).toEqual(want.legend)
      expect(container.querySelector('[role="img"]')).toHaveAttribute('aria-label', want.name)
      expect([...container.querySelectorAll('tbody tr')].map(row => [...row.children].map(cell => cell.textContent))).toEqual(want.rows)
      expect(container.querySelector('.hl-waffle-chart__cell')).toHaveAttribute('title', `${want.rows[0][0]}: ${want.rows[0][1]}`)
      unmount()
    }
  })

  it('waffle-chart.invalid-input', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.invalid-input')
    const ok: WaffleSegment[] = [{ key: 'a', label: 'A', value: 1, tone: 'neutral' }]
    expect(() => computeWaffle(input.duplicate as WaffleSegment[])).toThrow(String(expected.duplicate))
    expect(() => computeWaffle(input.negative as WaffleSegment[])).toThrow(String(expected.negative))
    expect(() => computeWaffle(input.fraction as WaffleSegment[])).toThrow(String(expected.fraction))
    expect(() => computeWaffle(ok, { unit: Number(input.unit) })).toThrow(String(expected.unit))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => render(<WaffleChart segments={ok} label={String(input.label)} />)).toThrow(String(expected.label))
    vi.restoreAllMocks()
  })

  it('retains every singleton without repeatedly looking for an absent donor', () => {
    const segments = Array.from({ length: 10_000 }, (_, i): WaffleSegment => ({ key: `s${i}`, label: 'Singleton', value: 1, tone: 'neutral' }))
    const layout = computeWaffle(segments)
    expect(layout.unit).toBe(50)
    expect(layout.cells).toEqual(segments.map(segment => segment.key))
  })

  it('reconsiders the leading donor after every transfer and gives ties to the latest donor', () => {
    const values = [40, 40, 1, 1, 1, 1]
    const layout = computeWaffle(values.map((value, i) => ({ key: String(i), label: 'Row', value, tone: 'neutral' })), { unit: 10 })
    expect(Object.values(layout.counts)).toEqual([3, 2, 1, 1, 1, 1])
  })

  it('rejects counts that cannot be represented as exact integers in React', () => {
    const segment = (key: string, value: number): WaffleSegment => ({ key, label: key, value, tone: 'neutral' })
    expect(() => computeWaffle([segment('a', Number.MAX_SAFE_INTEGER + 1)])).toThrow('waffle-chart-invalid-value')
    expect(() => computeWaffle([segment('a', Number.MAX_SAFE_INTEGER), segment('b', 1)])).toThrow('waffle-chart-invalid-value')
    expect(() => computeWaffle([segment('a', Number.POSITIVE_INFINITY)])).toThrow('waffle-chart-invalid-value')
    expect(computeWaffle([segment('a', 2_100_000_000)], { maxCells: 1 }).unit).toBe(5_000_000_000)
  })

  it('waffle-chart.projection-equivalence', () => {
    const { input, expected } = fixture(sharedCases, 'waffle-chart.projection-equivalence')
    const part = String(expected.partClass)
    const { container } = render(<WaffleChart className="consumer" data-test="x" label="Records" segments={(input as Input).segments}>
      <WaffleChartHeader className={part}><WaffleChartCount className={part} /> records</WaffleChartHeader>
      <WaffleChartLegend className={part} label="Work status" />
      <WaffleChartField className={part} />
    </WaffleChart>)
    const root = container.querySelector('.hl-waffle-chart')!
    expect([...root.classList]).toEqual(expected.rootClasses)
    expect(root).toHaveAttribute('data-test', expected.dataTest)
    expect([...root.children].map(child => child.classList[0])).toEqual(expected.children)
    for (const child of [...root.children, root.querySelector('.hl-waffle-chart__count')!]) expect(child).toHaveClass(part)
  })
})
