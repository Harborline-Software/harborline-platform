import { useMemo, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  UnitChart,
  UnitChartCount,
  UnitChartField,
  UnitChartHeader,
  UnitChartLegend,
  type UnitChartRecord,
  type UnitChartTone,
} from '@harborline-software/ui-react'

type ScenarioId = 'unit-chart.large' | 'unit-chart.medium' | 'unit-chart.small' | 'unit-chart.segmented' | 'unit-chart.rtl-theme'

interface Scene { title: string; blurb: string; prefix: string; noun: string; field: string; groups: [string, number, UnitChartTone?][] }

// The same groups and record names as UnitChartScenario.razor, so both hosts draw the same field.
const names = ['Ashby Hall', 'Wren Hall', 'Linden Hall', 'Energy Centre', 'Estates Store', 'Grounds Depot', 'Kestrel Library', 'Elmwood Lab']
const scenes: Record<ScenarioId, Scene> = {
  'unit-chart.large': { title: 'Large cells: buildings by condition', blurb: 'Up to 40 records: large cells in rows of ten, severest condition first. Each cell opens its building.', prefix: 'B', noun: 'buildings', field: 'condition', groups: [['Good', 14, 'good'], ['Fair', 10, 'fair'], ['Poor', 6, 'poor'], ['Critical', 3, 'critical'], ['Not recorded', 3, 'none']] },
  'unit-chart.medium': { title: 'Medium cells: work orders by status', blurb: 'Up to 140 records in rows of twenty. Two statuses share a tone, so the second is hatched. The legend filters.', prefix: 'WO', noun: 'work orders', field: 'status', groups: [['Overdue', 9, 'critical'], ['Open', 34, 'fair'], ['Waiting for parts', 12, 'fair'], ['Scheduled', 25, 'good'], ['Done', 40, 'good']] },
  'unit-chart.small': { title: 'Small cells: equipment by system', blurb: 'Up to 360 records in rows of thirty. Plain categories take the four series colours by size; the rest stay neutral.', prefix: 'EQ', noun: 'equipment records', field: 'system', groups: [['HVAC', 92], ['Plumbing', 71], ['Electrical', 64], ['Roofing', 41], ['Fire safety', 20], ['Not recorded', 12, 'none']] },
  'unit-chart.segmented': { title: 'Segmented bar: records by condition', blurb: 'Above 360 records the field becomes one segmented bar; the legend still names every count.', prefix: 'R', noun: 'records', field: 'condition', groups: [['Critical', 42, 'critical'], ['Poor', 154, 'poor'], ['Fair', 323, 'fair'], ['Not recorded', 200, 'none'], ['Good', 493, 'good']] },
  'unit-chart.rtl-theme': { title: 'Right to left, dark theme', blurb: 'The field and legend run from the inline start in Arabic; the dark theme selects its own slot colours.', prefix: 'م', noun: 'مبانٍ', field: 'الحالة', groups: [['جيد', 9, 'good'], ['مقبول', 7, 'fair'], ['ضعيف', 5, 'poor'], ['حرج', 3, 'critical']] },
}

function records(scene: Scene): UnitChartRecord[] {
  let n = 0
  return scene.groups.flatMap(([category, count, tone]) => Array.from({ length: count }, () => {
    n += 1
    const id = `${scene.prefix}-${String(n).padStart(4, '0')}`
    return { id, label: `${id} · ${names[n % names.length]}`, category, ...(tone ? { tone } : {}), ...(n % 7 === 0 ? { openable: false } : {}) }
  }))
}

function UnitChartScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const scene = scenes[scenarioId]
  const all = useMemo(() => records(scene), [scene])
  const [filter, setFilter] = useState<string | null>(null)
  const [opened, setOpened] = useState('')
  const shown = filter ? all.filter(record => record.category === filter) : all
  const rtl = scenarioId === 'unit-chart.rtl-theme'
  const by = rtl ? `${scene.noun} حسب ${scene.field}` : `${scene.noun} by ${scene.field}`
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{scene.title}</h2><p>{scene.blurb}</p></header>
    <div className="hl-gallery-stage">
      <UnitChart records={shown}>
        <UnitChartHeader><UnitChartCount /> {by}</UnitChartHeader>
        <UnitChartLegend label={rtl ? `تصفية ${by}` : `Filter ${by}`} value={filter} onValueChange={setFilter} />
        <UnitChartField label={`${shown.length} ${by}`} onOpen={record => setOpened(record.label)} />
      </UnitChart>
      <p className="hl-gallery-label" aria-live="polite">{opened ? `Opened ${opened}` : 'Select a cell to open its record.'}</p>
    </div>
  </section>
}

const meta = { title: 'Platform/Unit Chart', component: UnitChartScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof UnitChartScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Large: Story = { name: 'Large cells', args: { scenarioId: 'unit-chart.large' } }
export const Medium: Story = { name: 'Medium cells and filter', args: { scenarioId: 'unit-chart.medium' } }
export const Small: Story = { name: 'Small cells, plain categories', args: { scenarioId: 'unit-chart.small' } }
export const Segmented: Story = { name: 'Segmented bar', args: { scenarioId: 'unit-chart.segmented' } }
export const RtlAndTheme: Story = { name: 'RTL and dark theme', args: { scenarioId: 'unit-chart.rtl-theme' } }
