import * as React from 'react'

import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'

import type {
  ChartBarOrientation,
  ChartDefinition,
  ChartLineSeries,
  ChartMotionIntent,
  ChartPattern,
  ChartProps,
  ChartSize,
  ChartTone,
  ChartValue,
  DonutChartSlice,
  LineChartDefinition,
} from './Chart.types'
import { prepareChartDefinition, type PreparedBarChart, type PreparedChart } from './chart-model'

const WIDTH = 640
const HEIGHT = 320
const INSET = 28
const SERIES_COLORS = 6

function classNames(base: string, extra?: string): string {
  return extra ? `${base} ${extra}` : base
}

function firstNonblank(...values: readonly (string | undefined)[]): string | undefined {
  return values.find(value => value !== undefined && value.trim().length > 0)?.trim()
}

function effectiveMotion(definition: ChartDefinition): ChartMotionIntent {
  return definition.motion ?? 'host'
}

function seriesStyle(index: number): React.CSSProperties {
  return { '--hl-chart-series': `var(--hl-chart-series-${index % SERIES_COLORS + 1})` } as React.CSSProperties
}

const TONES: ReadonlySet<string> = new Set<ChartTone>(['danger', 'warning', 'neutral', 'info', 'success', 'accent'])
const PATTERNS: ReadonlySet<string> = new Set<ChartPattern>(['solid', 'hatched', 'dotted'])

// A slice's tone or pattern when it names a known one; anything else keeps the positional colour and a solid fill.
function toneOf(slice: { readonly tone?: ChartTone } | undefined): ChartTone | undefined {
  return slice?.tone !== undefined && TONES.has(slice.tone) ? slice.tone : undefined
}

function patternOf(slice: { readonly pattern?: ChartPattern } | undefined): ChartPattern | undefined {
  return slice?.pattern !== undefined && PATTERNS.has(slice.pattern) ? slice.pattern : undefined
}

// A toned slice takes its tone's colour from the platform tone tokens; an untoned slice keeps the categorical colour
// of its position, so toning one slice never repaints the others.
function sliceStyle(tone: ChartTone | undefined, index: number): React.CSSProperties {
  return tone ? { '--hl-chart-series': `var(--hl-chart-tone-${tone})` } as React.CSSProperties : seriesStyle(index)
}

// Lengths along a zero-based scale, as text with at most three decimals; Blazor writes the same text.
function decimal(value: number): string {
  return String(Number(value.toFixed(3)))
}

// Divide first: value * 100 overflows to Infinity for values near the largest double, value / maximum never exceeds 1.
function percent(value: number, maximum: number): string {
  return `${decimal(value / maximum * 100)}%`
}

function lineCoordinates(definition: LineChartDefinition): {
  readonly minimum: number
  readonly maximum: number
  readonly x: (index: number) => number
  readonly y: (value: number) => number
} {
  const finite = definition.series.flatMap(series => series.values.filter((value): value is number => value !== null))
  const minimum = finite.length === 0 ? 0 : Math.min(...finite)
  const maximum = finite.length === 0 ? 1 : Math.max(...finite)
  const span = maximum - minimum || 1
  const plotWidth = WIDTH - INSET * 2
  const plotHeight = HEIGHT - INSET * 2
  return {
    minimum,
    maximum,
    x: index => definition.categories.length <= 1
      ? WIDTH / 2
      : INSET + index * plotWidth / (definition.categories.length - 1),
    y: value => HEIGHT - INSET - (value - minimum) * plotHeight / span,
  }
}

// markIsolated draws a value with no neighbour to join as a zero-length segment, which the round line cap shows as a dot;
// compact needs it because it has no point markers, and regular keeps its markers and its paths unchanged.
function linePath(series: ChartLineSeries, x: (index: number) => number, y: (value: number) => number, markIsolated = false): string {
  let drawing = false
  const commands: string[] = []
  series.values.forEach((value, index) => {
    if (value === null) {
      drawing = false
      return
    }
    const isolated = markIsolated && !drawing && (series.values[index + 1] ?? null) === null
    commands.push(isolated ? `M ${x(index)} ${y(value)} l 0 0` : `${drawing ? 'L' : 'M'} ${x(index)} ${y(value)}`)
    drawing = true
  })
  return commands.join(' ')
}

// Compact stretches the same coordinate space over its container (a sparkline) and drops the axes and point markers.
function LineGraphic({
  definition,
  tooltip,
  compact,
  formatNumber,
}: {
  definition: LineChartDefinition
  tooltip: boolean
  compact: boolean
  formatNumber: (value: number) => string
}) {
  const coordinates = lineCoordinates(definition)
  const showPoints = !compact && definition.categories.length * definition.series.length <= 1_000

  return (
    <svg aria-hidden="true" className="hl-chart__graphic" focusable="false" preserveAspectRatio={compact ? 'none' : undefined} viewBox={`0 0 ${WIDTH} ${HEIGHT}`}>
      {compact ? null : <line className="hl-chart__axis" x1={INSET} x2={WIDTH - INSET} y1={HEIGHT - INSET} y2={HEIGHT - INSET} />}
      {compact ? null : <line className="hl-chart__axis" x1={INSET} x2={INSET} y1={INSET} y2={HEIGHT - INSET} />}
      {definition.series.map((series, seriesIndex) => (
        <g className="hl-chart__series" data-series-name={series.name} key={series.name} style={seriesStyle(seriesIndex)}>
          <path
            className="hl-chart__line"
            d={linePath(series, coordinates.x, coordinates.y, compact)}
            pathLength="1"
            strokeDasharray={seriesIndex % 3 === 0 ? undefined : seriesIndex % 3 === 1 ? '0.04 0.02' : '0.01 0.015'}
          />
          {showPoints ? series.values.map((value, pointIndex) => (
            <g
              data-category={definition.categories[pointIndex]}
              data-point-state={value === null ? 'missing' : 'present'}
              key={`${series.name}-${pointIndex}`}
            >
              {value === null ? null : (
                <circle className="hl-chart__point" cx={coordinates.x(pointIndex)} cy={coordinates.y(value)} r={seriesIndex % 2 === 0 ? 4 : 3}>
                  {tooltip ? <title>{`${series.name} · ${definition.categories[pointIndex]} · ${formatNumber(value)}`}</title> : null}
                </circle>
              )}
            </g>
          )) : null}
        </g>
      ))}
    </svg>
  )
}

function pointOnCircle(angle: number, radius: number): readonly [number, number] {
  return [WIDTH / 2 + Math.cos(angle) * radius, HEIGHT / 2 + Math.sin(angle) * radius]
}

function donutPath(start: number, end: number): string {
  const outer = 118
  const inner = 68
  if (end - start >= Math.PI * 2 - Number.EPSILON) {
    const [outerStartX, outerStartY] = pointOnCircle(-Math.PI / 2, outer)
    const [innerStartX, innerStartY] = pointOnCircle(-Math.PI / 2, inner)
    return [
      `M ${outerStartX} ${outerStartY}`,
      `A ${outer} ${outer} 0 1 1 ${WIDTH / 2 - 0.001} ${HEIGHT / 2 - outer}`,
      `A ${outer} ${outer} 0 1 1 ${outerStartX} ${outerStartY}`,
      `L ${innerStartX} ${innerStartY}`,
      `A ${inner} ${inner} 0 1 0 ${WIDTH / 2 - 0.001} ${HEIGHT / 2 - inner}`,
      `A ${inner} ${inner} 0 1 0 ${innerStartX} ${innerStartY}`,
      'Z',
    ].join(' ')
  }
  const [outerStartX, outerStartY] = pointOnCircle(start, outer)
  const [outerEndX, outerEndY] = pointOnCircle(end, outer)
  const [innerEndX, innerEndY] = pointOnCircle(end, inner)
  const [innerStartX, innerStartY] = pointOnCircle(start, inner)
  const largeArc = end - start > Math.PI ? 1 : 0
  return [
    `M ${outerStartX} ${outerStartY}`,
    `A ${outer} ${outer} 0 ${largeArc} 1 ${outerEndX} ${outerEndY}`,
    `L ${innerEndX} ${innerEndY}`,
    `A ${inner} ${inner} 0 ${largeArc} 0 ${innerStartX} ${innerStartY}`,
    'Z',
  ].join(' ')
}

// The ring's outer radius is 118 around the canvas centre; compact crops the view box to that square.
const COMPACT_DONUT_VIEW_BOX = `${WIDTH / 2 - 118} ${HEIGHT / 2 - 118} 236 236`

function DonutGraphic({
  slices,
  tooltip,
  compact,
  formatNumber,
}: {
  slices: readonly DonutChartSlice[]
  tooltip: boolean
  compact: boolean
  formatNumber: (value: number) => string
}) {
  const total = slices.reduce((sum, slice) => sum + Math.abs(slice.value ?? 0), 0)
  let angle = -Math.PI / 2
  return (
    <svg aria-hidden="true" className="hl-chart__graphic" focusable="false" viewBox={compact ? COMPACT_DONUT_VIEW_BOX : `0 0 ${WIDTH} ${HEIGHT}`}>
      {slices.map((slice, index) => {
        const sweep = total === 0 ? 0 : Math.abs(slice.value ?? 0) / total * Math.PI * 2
        const start = angle
        const end = angle + sweep
        angle = end
        return (
          <path
            className="hl-chart__slice"
            d={donutPath(start, end)}
            data-slice={slice.label}
            data-tone={toneOf(slice)}
            key={`${slice.label}-${index}`}
            style={sliceStyle(toneOf(slice), index)}
          >
            {tooltip ? <title>{`${slice.label} · ${formatNumber(slice.value ?? 0)}`}</title> : null}
          </path>
        )
      })}
    </svg>
  )
}

function barStyle(seriesIndex: number, value: ChartValue, maximum: number): React.CSSProperties {
  return value === null
    ? seriesStyle(seriesIndex)
    : { ...seriesStyle(seriesIndex), '--hl-chart-size': percent(value, maximum) } as React.CSSProperties
}

// Bars are HTML boxes sized in percent of the plot, so the container sets the size and the labels stay text. A zero
// keeps an empty box the stylesheet marks on the baseline; a null keeps a box with no size, which draws nothing.
function BarGraphic({
  prepared,
  tooltip,
  formatNumber,
}: {
  prepared: PreparedBarChart
  tooltip: boolean
  formatNumber: (value: number) => string
}) {
  const { definition, maximum } = prepared
  const orientation: ChartBarOrientation = definition.orientation ?? 'vertical'
  const reference = definition.reference
  return (
    <div aria-hidden="true" className="hl-chart__bars" data-orientation={orientation}>
      <div className="hl-chart__scale">
        {[maximum, maximum / 2, 0].map((tick, index) => <span key={index}>{formatNumber(tick)}</span>)}
      </div>
      <div className="hl-chart__plot">
        {reference ? (
          <div className="hl-chart__reference" style={{ '--hl-chart-at': percent(reference.value, maximum) } as React.CSSProperties}>
            <span>{`${reference.label} ${formatNumber(reference.value)}`}</span>
          </div>
        ) : null}
        {definition.categories.map((category, categoryIndex) => (
          <div className="hl-chart__group" data-category={category} key={`${category}-${categoryIndex}`}>
            {definition.series.map((series, seriesIndex) => {
              const value = series.values[categoryIndex] ?? null
              return (
                <span
                  className="hl-chart__bar"
                  data-series-name={series.name}
                  data-value-state={value === null ? 'missing' : value === 0 ? 'zero' : 'present'}
                  key={series.name}
                  style={barStyle(seriesIndex, value, maximum)}
                  title={tooltip && value !== null ? `${series.name} · ${category} · ${formatNumber(value)}` : undefined}
                />
              )
            })}
          </div>
        ))}
      </div>
      <div className="hl-chart__categories">
        {definition.categories.map((category, index) => <span key={`${category}-${index}`}>{category}</span>)}
      </div>
    </div>
  )
}

// One whole split into parts in slice order. A part keeps the colour of its slice position, so a zero or missing part
// that draws nothing never repaints the parts after it. Each part's flex weight is its percent of the drawn total, so the
// weights sum to 100 and the parts fill the whole whatever the scale of the values (flex-grow below 1 leaves space empty).
function SegmentedGraphic({
  slices,
  tooltip,
  formatNumber,
}: {
  slices: readonly DonutChartSlice[]
  tooltip: boolean
  formatNumber: (value: number) => string
}) {
  // Values are divided by the largest before summing, so slices near the largest finite number cannot overflow the total.
  const scale = slices.reduce((max, slice) => Math.max(max, slice.value ?? 0), 0)
  const total = slices.reduce((sum, slice) => sum + (slice.value !== null && slice.value > 0 ? slice.value / scale : 0), 0)
  return (
    <div aria-hidden="true" className="hl-chart__segments">
      {slices.map((slice, index) => slice.value === null || slice.value <= 0 ? null : (
        <span
          className="hl-chart__segment"
          data-fill={patternOf(slice)}
          data-slice={slice.label}
          data-tone={toneOf(slice)}
          key={`${slice.label}-${index}`}
          style={{ ...sliceStyle(toneOf(slice), index), '--hl-chart-share': decimal(slice.value / scale / total * 100) } as React.CSSProperties}
          title={tooltip ? `${slice.label} · ${formatNumber(slice.value)}` : undefined}
        />
      ))}
    </div>
  )
}

function Graphic({ prepared, compact, tooltip, formatNumber }: {
  prepared: PreparedChart
  compact: boolean
  tooltip: boolean
  formatNumber: (value: number) => string
}) {
  switch (prepared.kind) {
    case 'donut': return <DonutGraphic compact={compact} formatNumber={formatNumber} slices={prepared.renderedSlices} tooltip={tooltip} />
    case 'bar': return <BarGraphic formatNumber={formatNumber} prepared={prepared} tooltip={tooltip} />
    case 'segmented': return <SegmentedGraphic formatNumber={formatNumber} slices={prepared.definition.slices} tooltip={tooltip} />
    default: return <LineGraphic compact={compact} definition={prepared.definition} formatNumber={formatNumber} tooltip={tooltip} />
  }
}

// A chart handed nothing to plot draws this instead of a coordinate space. The 0-1 fallback range in
// lineCoordinates put axes and a numeric scale over no data, which a reader cannot tell apart from
// "every value is zero" or "still loading". Both lanes render the same element and text.
function EmptyGraphic({ text }: { text: string }) {
  return <p className="hl-chart__empty" data-chart-empty="true">{text}</p>
}

// A segmented legend pairs each part's swatch and name with its value, since the parts print none.
function Legend({ definition, formatNumber }: { definition: ChartDefinition; formatNumber: (value: number) => string }) {
  const entries: readonly { label: string; value?: ChartValue; tone?: ChartTone; pattern?: ChartPattern }[] = definition.kind === 'segmented'
    ? definition.slices
    : definition.kind === 'donut'
      ? definition.slices.map(slice => ({ label: slice.label, tone: slice.tone }))
      : definition.series.map(series => ({ label: series.name }))
  return (
    <ul className="hl-chart__legend" data-chart-legend="visible">
      {entries.map((entry, index) => (
        <li className="hl-chart__legend-item" key={`${entry.label}-${index}`}>
          <span aria-hidden="true" className="hl-chart__legend-key" data-fill={patternOf(entry)} data-pattern={index % 3} data-tone={toneOf(entry)} style={sliceStyle(toneOf(entry), index)} />
          <span>{entry.value == null ? null : <><b className="hl-chart__legend-value">{formatNumber(entry.value)}</b>{' '}</>}{entry.label}</span>
        </li>
      ))}
    </ul>
  )
}

function valueText(value: ChartValue, formatNumber: (value: number) => string): string {
  return value === null ? 'null' : formatNumber(value)
}

// Regular charts disclose the table behind a summary; compact keeps it out of sight but in the accessibility tree.
function AccessibleData({
  definition,
  compact,
  label,
  formatNumber,
  seriesLabel,
  itemLabel,
  valueLabel,
}: {
  definition: ChartDefinition
  compact: boolean
  label: string
  formatNumber: (value: number) => string
  seriesLabel: string
  itemLabel: string
  valueLabel: string
}) {
  const table = (
    <>
      {definition.kind === 'donut' || definition.kind === 'segmented' ? (
        <table>
          <thead><tr><th scope="col">{itemLabel}</th><th scope="col">{valueLabel}</th></tr></thead>
          <tbody>
            {definition.slices.map((slice, index) => (
              <tr data-chart-row={index} key={`${slice.label}-${index}`}>
                <th scope="row">{slice.label}</th>
                <td data-value-state={slice.value === null ? 'missing' : 'present'}>{valueText(slice.value, formatNumber)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table>
          <thead><tr><th scope="col">{seriesLabel}</th>{definition.categories.map((category, index) => <th scope="col" key={`${category}-${index}`}>{category}</th>)}</tr></thead>
          <tbody>
            {definition.series.map((series, seriesIndex) => (
              <tr data-chart-row={seriesIndex} key={series.name}>
                <th scope="row">{series.name}</th>
                {series.values.map((value, valueIndex) => (
                  <td data-value-state={value === null ? 'missing' : 'present'} key={`${series.name}-${valueIndex}`}>{valueText(value, formatNumber)}</td>
                ))}
              </tr>
            ))}
          </tbody>
          {definition.kind === 'bar' && definition.reference ? (
            <tfoot>
              <tr data-chart-row="reference">
                <th scope="row">{definition.reference.label}</th>
                <td colSpan={definition.categories.length}>{formatNumber(definition.reference.value)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      )}
    </>
  )
  // A disclosed table may overflow, so its scroller is a named, focusable region for keyboard scrolling. The hidden table
  // gets no scroller: an invisible scroll container would be an invisible tab stop.
  return compact
    ? <div className="hl-chart__data" data-chart-data="hidden">{table}</div>
    : <details className="hl-chart__data"><summary>{label}</summary><div aria-label={label} className="hl-chart__table-scroll" role="region" tabIndex={0}>{table}</div></details>
}

export function Chart({ definition, size, className, dataSummaryLabel, empty }: ChartProps) {
  const { direction, formatNumber, t } = useHarborlineStrings()
  const prepared = prepareChartDefinition(definition)
  const accessibleName = firstNonblank(definition.accessibleName, definition.title, t('charts.chart')) ?? 'Chart'
  const legend = definition.legend ?? 'visible'
  const tooltip = definition.tooltip ?? 'enabled'
  const motion = effectiveMotion(definition)
  const resolvedSize: ChartSize = size ?? 'regular'
  const compact = resolvedSize === 'compact'
  const summaryLabel = firstNonblank(dataSummaryLabel) ?? `${accessibleName}: ${t('charts.value')}`
  // t() echoes the key when no catalog and no default carries it, so a caller catalog still wins and
  // the English default stands in otherwise. Blazor's ResolveString resolution order is the same.
  const emptyKey = t('charts.empty')
  const emptyText = firstNonblank(empty, emptyKey === 'charts.empty' ? undefined : emptyKey) ?? 'No data to display'

  return (
    <figure
      aria-label={accessibleName}
      className={classNames('hl-chart', className)}
      data-chart-kind={prepared.kind}
      data-legend={legend}
      data-motion={motion}
      data-size={resolvedSize}
      data-tooltip={tooltip}
      dir={direction}
    >
      {definition.title ? <figcaption className="hl-chart__title">{definition.title}</figcaption> : null}
      <div className="hl-chart__visual" data-chart-state={prepared.empty ? 'empty' : 'plotted'}>
        {prepared.empty
          ? <EmptyGraphic text={emptyText} />
          : <Graphic compact={compact} prepared={prepared} formatNumber={formatNumber} tooltip={tooltip === 'enabled'} />}
      </div>
      {legend === 'visible' ? <Legend definition={definition} formatNumber={formatNumber} /> : null}
      <AccessibleData
        compact={compact}
        definition={definition}
        formatNumber={formatNumber}
        itemLabel={t('charts.item')}
        label={summaryLabel}
        seriesLabel={t('charts.series')}
        valueLabel={t('charts.value')}
      />
    </figure>
  )
}
