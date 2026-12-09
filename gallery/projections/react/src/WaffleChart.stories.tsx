import { withAction } from './gallery-actions'
import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  HarborlineLocaleProvider,
  WaffleChart,
  WaffleChartCount,
  WaffleChartEmpty,
  WaffleChartField,
  WaffleChartHeader,
  WaffleChartLegend,
  WaffleChartUnitNote,
  type WaffleSegment,
} from '@harborline-software/ui-react'

type ScenarioId = 'waffle-chart.eleven' | 'waffle-chart.thirty' | 'waffle-chart.eighty-one' | 'waffle-chart.unit-scaling' | 'waffle-chart.card-distribution' | 'waffle-chart.empty' | 'waffle-chart.rtl-theme'

// The same scenes as WaffleChartScenario.razor, so both hosts draw the same charts.
const work = (values: number[], labels = ['No work order', 'Open', 'Not started', 'In progress']): WaffleSegment[] => [
  { key: 'no_work_order', label: labels[0], value: values[0], tone: 'danger', pattern: 'dotted' },
  { key: 'open', label: labels[1], value: values[1], tone: 'warning' },
  { key: 'not_started', label: labels[2], value: values[2], tone: 'neutral' },
  { key: 'in_progress', label: labels[3], value: values[3], tone: 'info', pattern: 'hatched' },
]
const condition = (values: number[]): WaffleSegment[] => [
  { key: 'critical', label: 'Critical', value: values[0], tone: 'danger', pattern: 'dotted' },
  { key: 'poor', label: 'Poor', value: values[1], tone: 'warning', pattern: 'hatched' },
  { key: 'fair', label: 'Fair', value: values[2], tone: 'accent' },
  { key: 'not_recorded', label: 'Not recorded', value: values[3], tone: 'neutral' },
  { key: 'good', label: 'Good', value: values[4], tone: 'success' },
]

interface Chart { noun: string; segments: WaffleSegment[] }
const scenes: Record<ScenarioId, { title: string; blurb: string; charts: Chart[] }> = {
  'waffle-chart.eleven': { title: '11 records by work status', blurb: 'One cell per record in rows of 20 (10 when narrow); the legend pills select a status.', charts: [{ noun: 'records by work status', segments: work([3, 1, 5, 2]) }] },
  'waffle-chart.thirty': { title: '30 records by work status', blurb: 'Ten columns divide 30 evenly, so the grid is three full rows.', charts: [{ noun: 'records by work status', segments: work([8, 1, 18, 3]) }] },
  'waffle-chart.eighty-one': { title: '81 records by work status', blurb: 'Rows of 20 with a partial last row; patterns mark the statuses as well as colour.', charts: [{ noun: 'records by work status', segments: work([20, 9, 40, 12]) }] },
  'waffle-chart.unit-scaling': { title: '1,000 records, unit scaled', blurb: 'Above 200 cells the unit rises to 5 records per cell; largest-remainder rounding keeps 200 cells.', charts: [{ noun: 'records by work status', segments: work([137, 64, 712, 87]) }] },
  'waffle-chart.card-distribution': { title: 'Card distribution counts', blurb: 'The Card examples: 1,212 records by condition at 10 per cell, and 200 at one per cell.', charts: [{ noun: 'records by condition band', segments: condition([42, 154, 323, 200, 493]) }, { noun: 'records by condition band', segments: condition([12, 40, 60, 30, 58]) }] },
  'waffle-chart.empty': { title: 'No records', blurb: 'A zero total renders the empty part instead of an empty grid.', charts: [{ noun: 'records by work status', segments: work([0, 0, 0, 0]) }] },
  'waffle-chart.rtl-theme': { title: 'Right to left, dark theme', blurb: 'Cells fill from the inline start and the arrow keys mirror; the tones come from the dark theme tokens.', charts: [{ noun: 'سجلات حسب حالة العمل', segments: work([8, 1, 18, 3], ['بلا أمر عمل', 'مفتوح', 'لم يبدأ', 'قيد التنفيذ']) }] },
}

function One({ chart, rtl }: { chart: Chart; rtl: boolean }) {
  const [selected, setSelected] = useState<string | null>(null)
  const total = chart.segments.reduce((sum, segment) => sum + segment.value, 0)
  return <WaffleChart segments={chart.segments} label={`${total.toLocaleString('en-US')} ${chart.noun}`} selectedKey={selected} onSegmentSelect={withAction('WaffleChart.onSegmentSelect', setSelected)}>
    <WaffleChartHeader><WaffleChartCount /> {chart.noun}</WaffleChartHeader>
    <WaffleChartUnitNote>{unit => rtl ? `خلية واحدة = ${unit} سجلات` : `1 cell = ${unit} records`}</WaffleChartUnitNote>
    <WaffleChartLegend label={rtl ? 'اختر حالة' : 'Select a work status'} />
    <WaffleChartField />
    <WaffleChartEmpty>No records match these filters.</WaffleChartEmpty>
  </WaffleChart>
}

function WaffleChartScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const scene = scenes[scenarioId]
  const rtl = scenarioId === 'waffle-chart.rtl-theme'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{scene.title}</h2><p>{scene.blurb}</p></header>
    {/* The same provider as WaffleChartScenario.razor, so both hosts format numbers for the same locale. */}
    <HarborlineLocaleProvider locale={rtl ? 'ar-SA' : 'en-US'}>
      <div className="hl-gallery-stage hl-gallery-stack">{scene.charts.map((chart, index) => <One key={index} chart={chart} rtl={rtl} />)}</div>
    </HarborlineLocaleProvider>
  </section>
}

const meta = { title: 'Platform/Waffle Chart', component: WaffleChartScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof WaffleChartScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Eleven: Story = { name: '11 records', args: { scenarioId: 'waffle-chart.eleven' } }
export const Thirty: Story = { name: '30 records', args: { scenarioId: 'waffle-chart.thirty' } }
export const EightyOne: Story = { name: '81 records', args: { scenarioId: 'waffle-chart.eighty-one' } }
export const UnitScaling: Story = { name: '1,000 records, unit scaled', args: { scenarioId: 'waffle-chart.unit-scaling' } }
export const CardDistribution: Story = { name: 'Card distribution counts', args: { scenarioId: 'waffle-chart.card-distribution' } }
export const Empty: Story = { name: 'Empty', args: { scenarioId: 'waffle-chart.empty' } }
export const RtlAndTheme: Story = { name: 'RTL and dark theme', args: { scenarioId: 'waffle-chart.rtl-theme' } }
