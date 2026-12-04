import * as React from 'react'
import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'

import { computeWaffle, type WaffleLayout, type WaffleSegment } from './compute-waffle'

export { computeWaffle } from './compute-waffle'
export type { WaffleLayout, WaffleOptions, WafflePattern, WaffleSegment, WaffleTone } from './compute-waffle'

interface Model {
  segments: readonly WaffleSegment[]
  label: string
  wide: WaffleLayout
  narrow: WaffleLayout
  sum: number
  headline: number
  selectedKey?: string | null
  select?: (key: string) => void
  format: (count: number) => string
}

const Context = React.createContext<Model | null>(null)

function useChart(part: string) {
  const model = React.useContext(Context)
  if (!model) throw new Error(`waffle-chart-part-outside-chart: ${part}`)
  return model
}

const classes = (base: string, extra?: string) => extra ? `${base} ${extra}` : base
// Every number is formatted for the locale provider's locale with Western digits (CLDR latn), which the Blazor host's
// .NET formatting always uses; native digits would differ between the hosts for locales such as ar-SA.
const latn: Intl.NumberFormatOptions = { numberingSystem: 'latn', maximumFractionDigits: 0 }
// Whole percent, half up, in integers so both hosts round alike.
const share = (format: (count: number) => string, value: number, sum: number) => `${format(value)} (${format(Math.floor((200 * value + sum) / (2 * sum)))}%)`
const patternOf = (segment: WaffleSegment) => segment.pattern && segment.pattern !== 'solid' ? segment.pattern : undefined

export interface WaffleChartProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onSelect'> {
  /** Order is fill order and legend order. */
  segments: readonly WaffleSegment[]
  /** The figure's accessible name and table caption, such as "30 records by work status". */
  label: string
  /** Records per cell; default 1. */
  unit?: number
  /** A fixed column count, or auto (default). */
  columns?: number | 'auto'
  /** Default 200; above it the unit rises. */
  maxCells?: number
  /** Overrides the headline count only; defaults to the sum of the values. */
  total?: number
  /** The selected segment; the others dim. */
  selectedKey?: string | null
  /** Selecting a pill or a cell requests its key; selecting the selected segment requests null. */
  onSegmentSelect?: (key: string | null) => void
}

/** A waffle chart: counts by category as a grid of cells. Compose Header, UnitNote, Legend, Field and Empty inside it. */
export function WaffleChart({ segments, label, unit, columns, maxCells, total, selectedKey, onSegmentSelect, className, children, ...attributes }: WaffleChartProps) {
  if (!label.trim()) throw new Error('waffle-chart-label-required')
  const { formatNumber } = useHarborlineStrings()
  const model = React.useMemo<Model>(() => {
    const options = { unit, columns, maxCells }
    const sum = segments.reduce((value, segment) => value + segment.value, 0)
    return {
      segments, label, sum, headline: total ?? sum, selectedKey,
      wide: computeWaffle(segments, options),
      narrow: computeWaffle(segments, { ...options, containerWidth: 360 }),
      select: onSegmentSelect && (key => onSegmentSelect(key === selectedKey ? null : key)),
      format: count => formatNumber(count, latn),
    }
  }, [segments, label, unit, columns, maxCells, total, selectedKey, onSegmentSelect, formatNumber])
  const selection = segments.some(segment => segment.key === selectedKey)
  return <Context.Provider value={model}>
    <div {...attributes} className={classes('hl-waffle-chart', className)} data-selection={selection ? 'true' : undefined}>{children}</div>
  </Context.Provider>
}

export type WaffleChartHeaderProps = React.HTMLAttributes<HTMLDivElement>

/** The headline line: put WaffleChartCount and the consumer's own words ("records by work status") in it. */
export function WaffleChartHeader({ className, ...attributes }: WaffleChartHeaderProps) {
  return <div {...attributes} className={classes('hl-waffle-chart__header', className)} />
}

export type WaffleChartCountProps = Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'>

/** The headline total (the total prop, else the sum), in the current locale. */
export function WaffleChartCount({ className, ...attributes }: WaffleChartCountProps) {
  const model = useChart('WaffleChartCount')
  return <span {...attributes} className={classes('hl-waffle-chart__count', className)}>{model.format(model.headline)}</span>
}

export interface WaffleChartUnitNoteProps extends Omit<React.HTMLAttributes<HTMLParagraphElement>, 'children'> {
  /** The consumer's words for the unit, such as n => `1 cell = ${n} records`. */
  children: (unit: number) => React.ReactNode
}

/** Renders only when one cell stands for more than one record. */
export function WaffleChartUnitNote({ children, className, ...attributes }: WaffleChartUnitNoteProps) {
  const model = useChart('WaffleChartUnitNote')
  if (model.wide.unit === 1 || model.sum === 0) return null
  return <p {...attributes} className={classes('hl-waffle-chart__unit-note', className)}>{children(model.wide.unit)}</p>
}

export interface WaffleChartLegendProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The group's accessible name, such as "Select a work status". */
  label: string
  /** Renders each segment; defaults to a WaffleChartLegendItem. */
  children?: (segment: WaffleSegment) => React.ReactNode
}

const LegendContext = React.createContext<{ active: string | undefined; move: (from: HTMLElement, key: string, under?: string | null) => void }>({ active: undefined, move: () => {} })

/** One pill per segment. With a select handler the pills are toggle buttons with one tab stop and arrow-key movement. */
export function WaffleChartLegend({ label, children, className, ...attributes }: WaffleChartLegendProps) {
  const model = useChart('WaffleChartLegend')
  // The moved or pressed tab stop holds under the selection it expects; once the selection differs, the selected pill (else the first) is the tab stop.
  const [focused, setFocused] = React.useState<{ key: string; under: string | null }>()
  const keys = model.segments.map(segment => segment.key)
  const selected = keys.includes(model.selectedKey ?? '') ? model.selectedKey! : undefined
  const active = focused && focused.under === (model.selectedKey ?? null) && keys.includes(focused.key) ? focused.key : selected ?? keys[0]
  const group = React.useRef<HTMLDivElement>(null)
  const move = React.useCallback((from: HTMLElement, key: string, under = model.selectedKey ?? null) => {
    setFocused({ key, under })
    const target = [...(group.current?.querySelectorAll<HTMLElement>('.hl-waffle-chart__legend-item') ?? [])][keys.indexOf(key)]
    if (target && target !== from) target.focus()
  }, [keys, model.selectedKey])
  return <LegendContext.Provider value={{ active, move }}>
    <div {...attributes} aria-label={label} className={classes('hl-waffle-chart__legend', className)} ref={group} role="group">
      {model.segments.map(segment => children ? children(segment) : <WaffleChartLegendItem key={segment.key} segment={segment} />)}
    </div>
  </LegendContext.Provider>
}

export interface WaffleChartLegendItemProps extends Omit<React.HTMLAttributes<HTMLElement>, 'onClick'> {
  segment: WaffleSegment
  /** The segment's display text; defaults to its label. */
  children?: React.ReactNode
}

export function WaffleChartLegendItem({ segment, children, className, ...attributes }: WaffleChartLegendItemProps) {
  const model = useChart('WaffleChartLegendItem')
  const { active, move } = React.useContext(LegendContext)
  const content = <>
    <span aria-hidden="true" className="hl-waffle-chart__swatch" />
    <span className="hl-waffle-chart__legend-text"><span className="hl-waffle-chart__legend-count">{model.format(segment.value)}</span>{' '}{children ?? segment.label}</span>
  </>
  const common = { ...attributes, className: classes('hl-waffle-chart__legend-item', className), 'data-pattern': patternOf(segment), 'data-selected': model.selectedKey === segment.key ? 'true' : undefined, 'data-tone': segment.tone }
  if (!model.select) return <span {...common}>{content}</span>
  const select = model.select
  const onKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const keys = model.segments.map(item => item.key)
    const index = keys.indexOf(segment.key)
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const next = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[event.key]
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : next === undefined ? -1 : (index + next + keys.length) % keys.length
    if (to < 0) return
    event.preventDefault()
    move(event.currentTarget, keys[to])
  }
  return <button
    {...common}
    aria-pressed={model.selectedKey === segment.key}
    onClick={event => { move(event.currentTarget, segment.key, model.selectedKey === segment.key ? null : segment.key); select(segment.key) }}
    onKeyDown={onKeyDown}
    tabIndex={active === segment.key ? 0 : -1}
    type="button"
  >{content}</button>
}

export type WaffleChartFieldProps = React.HTMLAttributes<HTMLDivElement>

/** The grid of cells (an image named by the label and the counts) and a visually hidden data table. Nothing when the sum is zero. */
export function WaffleChartField({ className, style, ...attributes }: WaffleChartFieldProps) {
  const model = useChart('WaffleChartField')
  if (model.sum === 0) return null
  const live = model.segments.filter(segment => segment.value > 0)
  const byKey = new Map(model.segments.map(segment => [segment.key, segment]))
  const name = `${model.label}: ${live.map(segment => `${model.format(segment.value)} ${segment.label}`).join(', ')}`
  return <div
    {...attributes}
    className={classes('hl-waffle-chart__field', className)}
    style={{ '--hl-waffle-chart-columns': model.wide.columns, '--hl-waffle-chart-narrow-columns': model.narrow.columns, ...style } as React.CSSProperties}
  >
    <div aria-label={name} className="hl-waffle-chart__grid" role="img">
      {model.wide.cells.map((key, index) => {
        const segment = byKey.get(key)!
        return <span
          key={index}
          className="hl-waffle-chart__cell"
          data-pattern={patternOf(segment)}
          data-selected={model.selectedKey === key ? 'true' : undefined}
          data-tone={segment.tone}
          onClick={model.select && (() => model.select!(key))}
          title={`${segment.label}: ${share(model.format, segment.value, model.sum)}`}
        />
      })}
    </div>
    <table className="hl-waffle-chart__table">
      <caption>{model.label}</caption>
      <tbody>{live.map(segment => <tr key={segment.key}><th scope="row">{segment.label}</th><td>{share(model.format, segment.value, model.sum)}</td></tr>)}</tbody>
    </table>
  </div>
}

export type WaffleChartEmptyProps = React.HTMLAttributes<HTMLDivElement>

/** The consumer's empty state, rendered instead of the grid when the sum is zero; nothing otherwise. */
export function WaffleChartEmpty({ className, ...attributes }: WaffleChartEmptyProps) {
  const model = useChart('WaffleChartEmpty')
  if (model.sum !== 0) return null
  return <div {...attributes} className={classes('hl-waffle-chart__empty', className)} />
}
