/** The canonical tone list every report and chart shares; each maps to an existing platform token. */
export type WaffleTone = 'danger' | 'warning' | 'neutral' | 'info' | 'success' | 'accent'
/** Non-colour redundancy for status segments. */
export type WafflePattern = 'solid' | 'hatched' | 'dotted'

export interface WaffleSegment {
  /** Stable id, such as "no_work_order". */
  key: string
  /** Legend and table text. */
  label: string
  /** Record count, an integer >= 0. */
  value: number
  tone: WaffleTone
  pattern?: WafflePattern
}

export interface WaffleOptions {
  /** Records per cell; default 1. Raised to the next 1-2-5 step when the cells would exceed maxCells. */
  unit?: number
  /** A fixed column count, or auto (default): 10 at 360px or narrower, 20 above. */
  columns?: number | 'auto'
  /** Default 200. */
  maxCells?: number
  /** The chart's inline size; omitted means wider than 360px. */
  containerWidth?: number
}

export interface WaffleLayout {
  /** Records per cell after scaling. */
  unit: number
  columns: number
  totalCells: number
  /** One segment key per cell, in fill order. */
  cells: string[]
  counts: Record<string, number>
}

const positiveInteger = (value: number) => Number.isInteger(value) && value >= 1

/** 1, 2, 5, 10, 20, 50, ... : the smallest step at or above unit whose cell count fits maxCells. */
function scaleUnit(sum: number, unit: number, maxCells: number) {
  if (Math.ceil(sum / unit) <= maxCells) return unit
  for (let decade = 1; ; decade *= 10) {
    for (const step of [1, 2, 5]) {
      const candidate = step * decade
      if (candidate >= unit && Math.ceil(sum / candidate) <= maxCells) return candidate
    }
  }
}

/** Auto columns: 10 when narrow; above that 20, or 10 when 10 divides the total and 20 does not. */
function chooseColumns(totalCells: number, columns: number | 'auto', containerWidth?: number) {
  if (columns !== 'auto') return columns
  if (containerWidth !== undefined && containerWidth <= 360) return 10
  return totalCells % 20 !== 0 && totalCells % 10 === 0 ? 10 : 20
}

/** The waffle's only layout rule, pure and shared with the Blazor host through conformance/hlp.ui.waffle-chart. */
export function computeWaffle(segments: readonly WaffleSegment[], options: WaffleOptions = {}): WaffleLayout {
  const { unit: requested = 1, columns = 'auto', maxCells = 200, containerWidth } = options
  if (!positiveInteger(requested) || !positiveInteger(maxCells) || (columns !== 'auto' && !positiveInteger(columns))) throw new Error('waffle-chart-invalid-unit')
  const keys = new Set<string>()
  for (const segment of segments) {
    if (keys.has(segment.key)) throw new Error('waffle-chart-duplicate-segment')
    keys.add(segment.key)
    if (!Number.isSafeInteger(segment.value) || segment.value < 0) throw new Error('waffle-chart-invalid-value')
  }
  const sum = segments.reduce((total, segment) => total + segment.value, 0)
  if (!Number.isSafeInteger(sum)) throw new Error('waffle-chart-invalid-value')
  const unit = scaleUnit(sum, requested, maxCells)
  const target = Math.ceil(sum / unit)
  // Largest remainder: floors, then one more cell for the largest remainders, earlier segment first on ties.
  const counts = segments.map(segment => Math.floor(segment.value / unit))
  const remainders = segments.map(segment => segment.value % unit)
  const byRemainder = segments.map((_, index) => index).filter(index => remainders[index] > 0)
    .sort((a, b) => remainders[b] - remainders[a] || a - b)
  let missing = target - counts.reduce((total, count) => total + count, 0)
  for (const index of byRemainder) { if (missing-- <= 0) break; counts[index] += 1 }
  // Only eligible donors are indexed; heap order is count, then remainder, then latest index.
  const donors: number[] = []
  const before = (a: number, b: number) => counts[a] > counts[b] || (counts[a] === counts[b]
    && (remainders[a] < remainders[b] || (remainders[a] === remainders[b] && a > b)))
  counts.forEach((count, index) => {
    if (count < 2) return
    let i = donors.length
    donors.push(index)
    while (i > 0) {
      const parent = (i - 1) >>> 1
      if (!before(donors[i], donors[parent])) break
      ;[donors[i], donors[parent]] = [donors[parent], donors[i]]
      i = parent
    }
  })
  segments.forEach((segment, index) => {
    if (segment.value === 0 || counts[index] > 0) return
    if (donors.length) {
      if (--counts[donors[0]] < 2) {
        const tail = donors.pop()!
        if (donors.length) donors[0] = tail
      }
      // The root can only lose priority; restore heap order down from it.
      for (let i = 0; 2 * i + 1 < donors.length;) {
        const left = 2 * i + 1
        const right = left + 1
        const child = right < donors.length && before(donors[right], donors[left]) ? right : left
        if (!before(donors[child], donors[i])) break
        ;[donors[i], donors[child]] = [donors[child], donors[i]]
        i = child
      }
    }
    counts[index] = 1
  })
  const cells = segments.flatMap((segment, index) => Array<string>(counts[index]).fill(segment.key))
  return {
    unit,
    columns: chooseColumns(cells.length, columns, containerWidth),
    totalCells: cells.length,
    cells,
    counts: Object.fromEntries(segments.map((segment, index) => [segment.key, counts[index]])),
  }
}
