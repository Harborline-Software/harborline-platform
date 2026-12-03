import type { Meta, StoryObj } from '@storybook/react-vite'
import { Chart, HarborlineLocaleProvider, type ChartDefinition, type LineChartDefinition } from '@harborline-software/ui-react'
import { Blueprint, type BlueprintSpecimens, type PlateId } from './Blueprint'

// T-1317: the Chart Blueprint, one story per plate. The specimen ids match
// specs/modules/ui/hlp.ui.chart/blueprint.json; the definitions are the Chart scenario stories' own.
const occupancy: LineChartDefinition = {
  kind: 'line',
  accessibleName: 'Monthly occupancy trend',
  title: 'Monthly occupancy',
  categories: ['January', 'February', 'March', 'April', 'May', 'June'],
  series: [
    { name: 'North Pier', values: [91, 92, null, 94, 95, 96] },
    { name: 'South Pier', values: [84, 86, 88, 87, 90, 92] },
  ],
}
const emptyOccupancy: LineChartDefinition = { kind: 'line', accessibleName: 'Monthly occupancy trend', title: 'Monthly occupancy', categories: [], series: [] }
const donut: ChartDefinition = {
  kind: 'donut',
  accessibleName: 'Inspection findings by status',
  title: 'Findings by status',
  slices: [
    { label: 'Verified', value: 34 },
    { label: 'Needs review', value: 11 },
    { label: 'Awaiting measurement', value: null },
    { label: 'Blocked', value: 4 },
  ],
}
const completion: LineChartDefinition = {
  kind: 'line',
  accessibleName: 'Inspection completion trend',
  title: 'Inspection completion',
  categories: ['January', 'February', 'March'],
  series: [{ name: 'Completed', values: [81.5, 88.25, 94.75] }],
}
const arabic: LineChartDefinition = {
  kind: 'line',
  accessibleName: 'اتجاه اكتمال الفحص',
  title: 'اكتمال الفحص الشهري',
  categories: ['يناير', 'فبراير', 'مارس'],
  series: [{ name: 'مكتمل', values: [81.5, 88.25, 94.75] }],
}
const arabicCatalog = { 'charts.chart': 'مخطط', 'charts.value': 'القيمة', 'charts.series': 'السلسلة', 'charts.item': 'العنصر' }

const line = <Chart definition={{ ...occupancy, motion: 'host' }} />
const specimens: BlueprintSpecimens = {
  anatomy: line,
  states: [
    ['default', line],
    ['donut', <Chart definition={donut} dataSummaryLabel="Ordered findings data" />],
    ['empty', <Chart definition={emptyOccupancy} empty="No occupancy has been recorded for this period yet." />],
    ['legend-hidden', <Chart definition={{ ...occupancy, legend: 'hidden', tooltip: 'disabled' }} dataSummaryLabel="Ordered monthly occupancy data" />],
    ['rtl', <div dir="rtl"><HarborlineLocaleProvider catalog={arabicCatalog} locale="ar-SA"><Chart definition={arabic} /></HarborlineLocaleProvider></div>],
    ['dark', <div className="hl-gallery-scene bp-scene" data-theme="dark"><Chart definition={{ ...occupancy, motion: 'disabled' }} /></div>],
  ],
  variants: [
    ['line', line],
    ['donut', <Chart definition={donut} dataSummaryLabel="Ordered findings data" />],
    ['single-series', <Chart definition={completion} />],
  ],
  containers: [['sm', line], ['md', line], ['lg', line]],
}

function ChartBlueprint({ plate }: { plate: PlateId }) {
  return <HarborlineLocaleProvider locale="en-US"><Blueprint moduleId="hlp.ui.chart" plate={plate} specimens={specimens} /></HarborlineLocaleProvider>
}
const meta = { title: 'Platform/Chart/Blueprint', component: ChartBlueprint, parameters: { layout: 'fullscreen', controls: { disable: true } } } satisfies Meta<typeof ChartBlueprint>
export default meta
type Story = StoryObj<typeof meta>
// The export names give the story ids (platform-chart-blueprint--a1-anatomy), the same ids Blazing Story derives from the names.
export const A1_Anatomy: Story = { name: 'A1 Anatomy', args: { plate: 'A1' } }
export const A2_API: Story = { name: 'A2 API', args: { plate: 'A2' } }
export const A3_States: Story = { name: 'A3 States', args: { plate: 'A3' } }
export const A4_Density_and_variants: Story = { name: 'A4 Density and variants', args: { plate: 'A4' } }
export const A5_Screen_sizes: Story = { name: 'A5 Screen sizes', args: { plate: 'A5' } }
export const B1_Usage: Story = { name: 'B1 Usage', args: { plate: 'B1' } }
export const B2_Contract: Story = { name: 'B2 Contract', args: { plate: 'B2' } }
export const B3_Behaviour: Story = { name: 'B3 Behaviour', args: { plate: 'B3' } }
export const C1_Acceptance: Story = { name: 'C1 Acceptance', args: { plate: 'C1' } }
