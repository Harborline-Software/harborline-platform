export type UnitChartTone = 'good' | 'fair' | 'poor' | 'critical' | 'none'
export type UnitChartDensity = 'l' | 'm' | 's' | 'bar'

/** One record: one cell. The consumer supplies the label (what the cell's title and accessible text name) and the category. */
export interface UnitChartRecord {
  id: string
  label: string
  category: string
  /** A status tone; a category takes the tone of its first record. Leave it out for plain categories. */
  tone?: UnitChartTone
  /** False keeps this record's cell a plain mark when the field has an open handler. */
  openable?: boolean
}

/** A category as the chart orders and colours it. */
export interface UnitChartCategory {
  name: string
  count: number
  /** The colour slot: a tone, or k0 to k3 for plain categories. */
  slot: string
  /** A second category on the same tone takes the hatched alternate shade. */
  alternate: boolean
}

export interface UnitChartModel {
  mode: 'toned' | 'categorical'
  density: UnitChartDensity
  categories: UnitChartCategory[]
  byName: Map<string, UnitChartCategory>
  records: UnitChartRecord[]
  index: Map<string, number>
}

const severity: Record<UnitChartTone, number> = { critical: 0, poor: 1, fair: 2, none: 3, good: 4 }

// The prototype's thresholds (rptUnits): large cells to 40 records, medium to 140, small to 360, a segmented bar above.
export function unitChartDensity(count: number): UnitChartDensity {
  return count <= 40 ? 'l' : count <= 140 ? 'm' : count <= 360 ? 's' : 'bar'
}

export function unitChartModel(records: readonly UnitChartRecord[]): UnitChartModel {
  const ids = new Set<string>()
  const groups = new Map<string, { name: string; count: number; tone?: UnitChartTone; first: number }>()
  for (const record of records) {
    if (ids.has(record.id)) throw new Error('unit-chart-duplicate-record')
    ids.add(record.id)
    if (!record.category?.trim()) throw new Error('unit-chart-category-required')
    const group = groups.get(record.category) ?? { name: record.category, count: 0, tone: record.tone, first: groups.size }
    group.count += 1
    groups.set(record.category, group)
  }
  const sorted = [...groups.values()].sort((a, b) =>
    severity[a.tone ?? 'none'] - severity[b.tone ?? 'none'] || b.count - a.count || a.first - b.first)
  const toned = sorted.some(group => group.tone !== undefined && group.tone !== 'none')
  const used = new Set<string>()
  let plain = 0
  const categories = sorted.map(({ name, count, tone }): UnitChartCategory => {
    if (!toned) return { name, count, slot: tone === undefined && plain < 4 ? `k${plain++}` : 'none', alternate: false }
    const slot = tone ?? 'none'
    const alternate = used.has(slot)
    used.add(slot)
    return { name, count, slot, alternate }
  })
  const byName = new Map(categories.map(category => [category.name, category]))
  const order = new Map(categories.map((category, position) => [category.name, position]))
  // Array.prototype.sort is stable, so records keep the consumer's order within a category.
  const ordered = [...records].sort((a, b) => order.get(a.category)! - order.get(b.category)!)
  return {
    mode: toned ? 'toned' : 'categorical',
    density: unitChartDensity(records.length),
    categories,
    byName,
    records: ordered,
    index: new Map(ordered.map((record, position) => [record.id, position])),
  }
}
