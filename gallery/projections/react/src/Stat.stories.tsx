import type { Meta, StoryObj } from '@storybook/react-vite'
import { Card, CardContent, Stat, StatCaption, StatLabel, StatTrend, StatValue, type StatDirection, type StatTone } from '@harborline-software/ui-react'

// StatScenario.razor renders the same markup from the same data.
type ScenarioId = 'stat.metric-tiles' | 'stat.area-summaries' | 'stat.kpi-strip' | 'stat.rtl-theme'
type Row = { value: string; label: string; caption?: string; direction?: StatDirection; tone?: StatTone; trend?: boolean; missing?: string }

const titles: Record<ScenarioId, string> = {
  'stat.metric-tiles': 'Metric tiles',
  'stat.area-summaries': 'Area summaries',
  'stat.kpi-strip': 'KPI strip',
  'stat.rtl-theme': 'RTL and theme',
}
const rows: Record<ScenarioId, Row[]> = {
  'stat.metric-tiles': [
    { value: '25 and 175', label: 'Buildings and component sections', caption: 'no change in 4 weeks', direction: 'flat', trend: true },
    { value: '$416.4M', label: 'Buildings replacement value', caption: 'no change in 4 weeks', direction: 'flat', trend: true },
    { value: '$19.0M', label: 'Equipment and infrastructure value', caption: 'up $26k in 4 weeks', direction: 'up', trend: true },
    { value: '200 of 1,212', label: 'Installed date recorded', caption: 'no change in 4 weeks', direction: 'flat', trend: true, missing: 'show the missing' },
  ],
  'stat.area-summaries': [
    { value: '3', label: 'Fund', caption: 'decisions waiting', tone: 'danger' },
    { value: '2', label: 'Sequence', caption: 'decisions waiting', tone: 'danger' },
    { value: '5%', label: 'Explain', caption: 'assessment coverage' },
  ],
  'stat.kpi-strip': [
    { value: '148', label: 'Open work orders', caption: 'up 12 in 4 weeks', direction: 'up', tone: 'warning', trend: true },
    { value: '12', label: 'Overdue', caption: 'up 3 in 4 weeks', direction: 'up', tone: 'danger', trend: true },
    { value: '86', label: 'Closed this month', caption: 'up 9 in 4 weeks', direction: 'up', tone: 'success', trend: true },
    { value: '$1.2M', label: 'Backlog value', caption: 'down $40k in 4 weeks', direction: 'down', tone: 'success', trend: true },
    { value: '6.5', label: 'Median days to close', caption: 'no change in 4 weeks', direction: 'flat', trend: true },
  ],
  'stat.rtl-theme': [
    { value: '12', label: 'أعمال متأخرة', caption: 'ارتفاع 3 في 4 أسابيع', direction: 'up', tone: 'danger', trend: true },
    { value: '86', label: 'أُغلقت هذا الشهر', caption: 'انخفاض 5 في 4 أسابيع', direction: 'down', tone: 'warning', trend: true },
  ],
}

function StatScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'stat.rtl-theme'
  const large = scenarioId === 'stat.metric-tiles' || scenarioId === 'stat.area-summaries'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{titles[scenarioId]}</h2></header>
    <div className="hl-gallery-stage hl-gallery-stat-grid" data-size={large ? 'lg' : undefined}>{rows[scenarioId].map(row => <Card key={row.label} padding={large ? 'md' : 'sm'}><CardContent>
      <Stat size={large ? 'lg' : 'md'}>
        <StatValue>{row.value}</StatValue>
        <StatLabel>{row.label}{row.missing && <> <a href="#installed-missing">{row.missing}</a></>}</StatLabel>
        {row.caption && <StatCaption direction={row.direction} tone={row.tone}>{row.caption}</StatCaption>}
        {/* ponytail: placeholder until Chart's compact sparkline lands; StatTrend takes any child. */}
        {row.trend && <StatTrend><span className="hl-gallery-stat-trend" aria-hidden="true" /></StatTrend>}
      </Stat>
    </CardContent></Card>)}</div>
  </section>
}

const meta = { title: 'Platform/Stat', component: StatScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof StatScenario>
export default meta
type Story = StoryObj<typeof meta>
export const MetricTiles: Story = { name: 'Metric tiles', args: { scenarioId: 'stat.metric-tiles' } }
export const AreaSummaries: Story = { name: 'Area summaries', args: { scenarioId: 'stat.area-summaries' } }
export const KpiStrip: Story = { name: 'KPI strip', args: { scenarioId: 'stat.kpi-strip' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'stat.rtl-theme' } }
