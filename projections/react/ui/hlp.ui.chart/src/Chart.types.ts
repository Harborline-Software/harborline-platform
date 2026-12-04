export type ChartValue = number | null
export type ChartLegendIntent = 'visible' | 'hidden'
export type ChartTooltipIntent = 'enabled' | 'disabled'
export type ChartMotionIntent = 'host' | 'disabled'

export interface ChartDefinitionBase {
  readonly accessibleName?: string
  readonly title?: string
  readonly legend?: ChartLegendIntent
  readonly tooltip?: ChartTooltipIntent
  readonly motion?: ChartMotionIntent
}

export interface ChartLineSeries {
  readonly name: string
  readonly values: readonly ChartValue[]
}

export interface LineChartDefinition extends ChartDefinitionBase {
  readonly kind?: 'line'
  readonly categories: readonly string[]
  readonly series: readonly ChartLineSeries[]
}

/** The platform's canonical tone list; a toned slice takes that tone's colour instead of its positional one. */
export type ChartTone = 'danger' | 'warning' | 'neutral' | 'info' | 'success' | 'accent'

/** A fill that tells a segmented part apart without colour. */
export type ChartPattern = 'solid' | 'hatched' | 'dotted'

export interface DonutChartSlice {
  readonly label: string
  readonly value: ChartValue
  readonly tone?: ChartTone
  /** Drawn by segmented parts and their legend swatches; the donut has no pattern fill. */
  readonly pattern?: ChartPattern
}

export interface DonutChartDefinition extends ChartDefinitionBase {
  readonly kind: 'donut'
  readonly slices: readonly DonutChartSlice[]
}

export type ChartBarOrientation = 'vertical' | 'horizontal'

/** A named value drawn across the bars, such as an annual budget. */
export interface ChartReference {
  readonly label: string
  readonly value: number
}

/** Bars share the line data contract: one non-negative value (or null) per category for each series. */
export interface BarChartDefinition extends ChartDefinitionBase {
  readonly kind: 'bar'
  readonly categories: readonly string[]
  readonly series: readonly ChartLineSeries[]
  readonly orientation?: ChartBarOrientation
  readonly reference?: ChartReference
  /** The top of the value scale; give separate charts the same maximum to compare them on one scale. */
  readonly maximum?: number
}

/** One whole split into parts, in slice order; shares the donut slice contract. */
export interface SegmentedChartDefinition extends ChartDefinitionBase {
  readonly kind: 'segmented'
  readonly slices: readonly DonutChartSlice[]
}

export type ChartDefinition = LineChartDefinition | DonutChartDefinition | BarChartDefinition | SegmentedChartDefinition

/** Regular draws the bordered chart with its data disclosure; compact fits its container, for sparklines and card figures. */
export type ChartSize = 'regular' | 'compact'

export interface ChartProps {
  readonly definition: ChartDefinition
  readonly size?: ChartSize
  readonly className?: string
  readonly dataSummaryLabel?: string
  readonly empty?: string
}
