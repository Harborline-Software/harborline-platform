import type {
  BarChartDefinition,
  ChartDefinition,
  ChartLineSeries,
  ChartValue,
  DonutChartDefinition,
  DonutChartSlice,
  LineChartDefinition,
  SegmentedChartDefinition,
  WaffleChartDefinition,
} from './Chart.types'

export interface PreparedLineChart {
  readonly kind: 'line'
  readonly definition: LineChartDefinition
  readonly empty: boolean
  readonly pointCount: number
  readonly validationOperations: number
}

export interface PreparedDonutChart {
  readonly kind: 'donut'
  readonly definition: DonutChartDefinition
  readonly empty: boolean
  readonly renderedSlices: readonly DonutChartSlice[]
  readonly pointCount: number
  readonly validationOperations: number
}

export interface PreparedBarChart {
  readonly kind: 'bar'
  readonly definition: BarChartDefinition
  readonly empty: boolean
  /** The top of the zero-based value scale: the largest of the values, the reference and the caller maximum. */
  readonly maximum: number
  readonly pointCount: number
  readonly validationOperations: number
}

export interface PreparedSegmentedChart {
  readonly kind: 'segmented'
  readonly definition: SegmentedChartDefinition
  readonly empty: boolean
  readonly pointCount: number
  readonly validationOperations: number
}

export interface PreparedWaffleChart {
  readonly kind: 'waffle'
  readonly definition: WaffleChartDefinition
  readonly empty: boolean
  /** Cells per slice, in slice order, totalling WAFFLE_CELLS whenever anything is above zero. */
  readonly cells: readonly number[]
  /** Each slice's share of the total in percent, rounded to one decimal; 0 for a zero or missing slice. */
  readonly shares: readonly number[]
  readonly pointCount: number
  readonly validationOperations: number
}

export type PreparedChart = PreparedLineChart | PreparedDonutChart | PreparedBarChart | PreparedSegmentedChart | PreparedWaffleChart

/** A waffle is a fixed 10 by 10 grid, so one cell is one percent of the total. */
export const WAFFLE_CELLS = 100

// Largest-remainder (Hamilton) rounding: every slice gets the whole cells of its exact share, then the cells left over go
// one each to the largest fractional remainders, earlier slices first on a tie. The cells always total the grid, and a
// share smaller than the rounding gets no cell rather than an invented one that would misstate every other share.
export function allocateWaffleCells(values: readonly (number | null)[]): number[] {
  const total = values.reduce<number>((sum, value) => sum + (value !== null && value > 0 ? value : 0), 0)
  if (total === 0) return values.map(() => 0)
  const exact = values.map(value => value !== null && value > 0 ? value * WAFFLE_CELLS / total : 0)
  const cells = exact.map(share => Math.floor(share + 1e-9))
  const left = WAFFLE_CELLS - cells.reduce((sum, count) => sum + count, 0)
  exact
    .map((share, index) => ({ index, remainder: share - cells[index] }))
    .filter(entry => entry.remainder > 1e-9)
    .sort((first, second) => second.remainder - first.remainder || first.index - second.index)
    .slice(0, left)
    .forEach(entry => { cells[entry.index] += 1 })
  return cells
}

function requireLabel(value: string): void {
  if (value.trim().length === 0) throw new Error('label-required')
}

function requireFiniteOrNull(value: ChartValue): void {
  if (value !== null && !Number.isFinite(value)) throw new Error('non-finite-value')
}

function requireNonNegative(value: ChartValue | undefined): void {
  requireFiniteOrNull(value ?? null)
  if (value != null && value < 0) throw new Error('negative-value')
}

function prepareLine(definition: LineChartDefinition | BarChartDefinition): PreparedLineChart {
  const names = new Set<string>()
  let validationOperations = 0
  let pointCount = 0
  let plotted = 0

  for (const series of definition.series) {
    validationOperations += 1
    requireLabel(series.name)
    if (names.has(series.name)) throw new Error('duplicate-series-name')
    names.add(series.name)
    if (series.values.length !== definition.categories.length) {
      throw new Error('category-value-count-mismatch')
    }
    for (const value of series.values) {
      validationOperations += 1
      pointCount += 1
      if (value !== null) plotted += 1
      requireFiniteOrNull(value)
    }
  }

  return { kind: 'line', definition: definition as LineChartDefinition, empty: plotted === 0, pointCount, validationOperations }
}

// Bars share the line contract and add a zero-based scale, so every value, the reference and the maximum are non-negative.
function prepareBar(definition: BarChartDefinition): PreparedBarChart {
  const line = prepareLine(definition)
  let maximum = 0
  for (const series of definition.series) {
    for (const value of series.values) {
      requireNonNegative(value)
      if (value !== null && value > maximum) maximum = value
    }
  }
  if (definition.reference) {
    requireLabel(definition.reference.label)
    requireNonNegative(definition.reference.value)
    maximum = Math.max(maximum, definition.reference.value)
  }
  requireNonNegative(definition.maximum)
  maximum = Math.max(maximum, definition.maximum ?? 0)
  return {
    kind: 'bar',
    definition,
    empty: line.empty,
    maximum: maximum || 1,
    pointCount: line.pointCount,
    validationOperations: line.validationOperations,
  }
}

function prepareSegmented(definition: SegmentedChartDefinition): PreparedSegmentedChart {
  let drawn = 0
  for (const slice of definition.slices) {
    requireLabel(slice.label)
    requireNonNegative(slice.value)
    if (slice.value !== null && slice.value > 0) drawn += 1
  }
  return {
    kind: 'segmented',
    definition,
    empty: drawn === 0,
    pointCount: definition.slices.length,
    validationOperations: definition.slices.length,
  }
}

function prepareDonut(definition: DonutChartDefinition): PreparedDonutChart {
  const renderedSlices: DonutChartSlice[] = []
  let validationOperations = 0

  for (const slice of definition.slices) {
    validationOperations += 1
    requireLabel(slice.label)
    requireFiniteOrNull(slice.value)
    if (slice.value !== null) renderedSlices.push(slice)
  }

  return {
    kind: 'donut',
    definition,
    empty: renderedSlices.length === 0,
    renderedSlices,
    pointCount: definition.slices.length,
    validationOperations,
  }
}

function prepareWaffle(definition: WaffleChartDefinition): PreparedWaffleChart {
  const segmented = prepareSegmented({ ...definition, kind: 'segmented' })
  const values = definition.slices.map(slice => slice.value)
  const total = values.reduce<number>((sum, value) => sum + (value !== null && value > 0 ? value : 0), 0)
  return {
    kind: 'waffle',
    definition,
    empty: segmented.empty,
    cells: allocateWaffleCells(values),
    shares: values.map(value => total === 0 || value === null ? 0 : Math.round(value * 1000 / total) / 10),
    pointCount: segmented.pointCount,
    validationOperations: segmented.validationOperations,
  }
}

export function prepareChartDefinition(definition: ChartDefinition): PreparedChart {
  switch (definition.kind) {
    case 'donut': return prepareDonut(definition)
    case 'bar': return prepareBar(definition)
    case 'segmented': return prepareSegmented(definition)
    case 'waffle': return prepareWaffle(definition)
    default: return prepareLine(definition)
  }
}

export function chartSeries(definition: LineChartDefinition): readonly ChartLineSeries[] {
  return definition.series
}
