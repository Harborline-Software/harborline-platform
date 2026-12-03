import * as React from 'react'

import { unitChartModel, type UnitChartCategory, type UnitChartModel, type UnitChartRecord } from './unit-chart-model'

export type { UnitChartCategory, UnitChartDensity, UnitChartRecord, UnitChartTone } from './unit-chart-model'

const ChartContext = React.createContext<UnitChartModel | null>(null)
const LegendContext = React.createContext<{ value?: string | null; onValueChange?: (value: string | null) => void }>({})
const FieldContext = React.createContext<{ onOpen?: (record: UnitChartRecord) => void }>({})

function useChart(part: string) {
  const model = React.useContext(ChartContext)
  if (!model) throw new Error(`unit-chart-part-outside-chart: ${part}`)
  return model
}

const classes = (base: string, extra?: string) => extra ? `${base} ${extra}` : base
// Counts follow the runtime's current locale, as the Blazor host's CurrentCulture does.
const format = (count: number) => count.toLocaleString()

export interface UnitChartProps extends React.HTMLAttributes<HTMLDivElement> {
  /** One cell per record. The chart orders, groups and colours them; the parts read them from the chart. */
  records: readonly UnitChartRecord[]
}

/** A unit chart: one cell per record, grouped by category. Compose UnitChartHeader, UnitChartLegend and UnitChartField inside it. */
export function UnitChart({ records, className, children, ...attributes }: UnitChartProps) {
  const model = React.useMemo(() => unitChartModel(records), [records])
  return <ChartContext.Provider value={model}>
    <div {...attributes} className={classes('hl-unit-chart', className)} data-mode={model.mode}>{children}</div>
  </ChartContext.Provider>
}

export type UnitChartHeaderProps = React.HTMLAttributes<HTMLDivElement>

/** The chart's header line: put UnitChartCount and the consumer's own words ("records by condition") in it. */
export function UnitChartHeader({ className, ...attributes }: UnitChartHeaderProps) {
  return <div {...attributes} className={classes('hl-unit-chart__header', className)} />
}

export type UnitChartCountProps = Omit<React.HTMLAttributes<HTMLSpanElement>, 'children'>

/** The number of records, large, in the current locale. */
export function UnitChartCount({ className, ...attributes }: UnitChartCountProps) {
  const model = useChart('UnitChartCount')
  return <span {...attributes} className={classes('hl-unit-chart__count', className)}>{format(model.records.length)}</span>
}

export interface UnitChartLegendProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The group's accessible name, such as "Filter records by condition". */
  label: string
  /** The category the consumer currently filters by; its item shows pressed. */
  value?: string | null
  /** Makes each item a toggle: pressing requests that category, pressing the pressed one requests null. The consumer applies the filter. */
  onValueChange?: (value: string | null) => void
  /** Renders each category; defaults to a UnitChartLegendItem. */
  children?: (category: UnitChartCategory) => React.ReactNode
}

/** One item per category in chart order: a swatch, the count and the name. */
export function UnitChartLegend({ label, value, onValueChange, children, className, ...attributes }: UnitChartLegendProps) {
  const model = useChart('UnitChartLegend')
  return <LegendContext.Provider value={{ value, onValueChange }}>
    <div {...attributes} aria-label={label} className={classes('hl-unit-chart__legend', className)} role="group">
      {model.categories.map(category => children ? children(category) : <UnitChartLegendItem key={category.name} category={category} />)}
    </div>
  </LegendContext.Provider>
}

export interface UnitChartLegendItemProps extends Omit<React.HTMLAttributes<HTMLElement>, 'onClick'> {
  category: UnitChartCategory
  /** The category's display text; defaults to its name. */
  children?: React.ReactNode
}

export function UnitChartLegendItem({ category, children, className, ...attributes }: UnitChartLegendItemProps) {
  const { value, onValueChange } = React.useContext(LegendContext)
  const content = <>
    <span aria-hidden="true" className="hl-unit-chart__swatch" />
    <span className="hl-unit-chart__legend-text"><span className="hl-unit-chart__legend-count">{format(category.count)}</span>{' '}{children ?? category.name}</span>
  </>
  const common = {
    ...attributes,
    className: classes('hl-unit-chart__legend-item', className),
    'data-alternate': category.alternate ? 'true' : undefined,
    'data-slot': category.slot,
  }
  if (!onValueChange) return <span {...common}>{content}</span>
  const pressed = value === category.name
  return <button {...common} aria-pressed={pressed} onClick={() => onValueChange(pressed ? null : category.name)} type="button">{content}</button>
}

export interface UnitChartFieldProps extends Omit<React.HTMLAttributes<HTMLElement>, 'children'> {
  /** The list's accessible name, such as "120 records by condition". */
  label: string
  /** Makes each openable record's cell a button; the consumer opens the record. */
  onOpen?: (record: UnitChartRecord) => void
  /** Renders each record; defaults to a UnitChartCell. Above 360 records the field is a segmented bar and renders no cells. */
  children?: (record: UnitChartRecord) => React.ReactNode
}

export function UnitChartField({ label, onOpen, children, className, ...attributes }: UnitChartFieldProps) {
  const model = useChart('UnitChartField')
  const name = classes('hl-unit-chart__field', className)
  // ponytail: the segmented bar stays inside the field; compose Chart's segmented bar here once that lane lands.
  if (model.density === 'bar') {
    return <div {...attributes} aria-label={model.categories.map(category => `${format(category.count)} ${category.name}`).join(', ')} className={name} data-density="bar" role="img">
      {model.categories.map(category => <span
        key={category.name}
        className="hl-unit-chart__segment"
        data-alternate={category.alternate ? 'true' : undefined}
        data-slot={category.slot}
        style={{ flexGrow: category.count }}
        title={`${category.name}: ${format(category.count)}`}
      />)}
    </div>
  }
  return <FieldContext.Provider value={{ onOpen }}>
    <ul {...attributes} aria-label={label} className={name} data-density={model.density} role="list">
      {model.records.map(record => children ? children(record) : <UnitChartCell key={record.id} record={record} />)}
    </ul>
  </FieldContext.Provider>
}

export interface UnitChartCellProps extends Omit<React.LiHTMLAttributes<HTMLLIElement>, 'children'> {
  record: UnitChartRecord
}

export function UnitChartCell({ record, className, style, ...attributes }: UnitChartCellProps) {
  const model = useChart('UnitChartCell')
  const { onOpen } = React.useContext(FieldContext)
  const category = model.byName.get(record.category)!
  const text = `${record.label} — ${record.category}`
  const inner = <span className="hl-unit-chart__text">{text}</span>
  return <li
    {...attributes}
    className={classes('hl-unit-chart__cell', className)}
    data-alternate={category.alternate ? 'true' : undefined}
    data-slot={category.slot}
    style={{ '--hl-unit-chart-i': Math.min(model.index.get(record.id) ?? 0, 120), ...style } as React.CSSProperties}
  >
    {onOpen && record.openable !== false
      ? <button className="hl-unit-chart__mark" onClick={() => onOpen(record)} title={text} type="button">{inner}</button>
      : <span className="hl-unit-chart__mark" title={text}>{inner}</span>}
  </li>
}
