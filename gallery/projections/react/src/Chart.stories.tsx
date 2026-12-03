import { useMemo, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  Chart,
  HarborlineLocaleProvider,
  type BarChartDefinition,
  type ChartDefinition,
  type LineChartDefinition,
} from '@harborline-software/ui-react'

type ScenarioId =
  | 'chart.line-series'
  | 'chart.donut-missing'
  | 'chart.empty'
  | 'chart.validation'
  | 'chart.replacement'
  | 'chart.accessible-data'
  | 'chart.large-data'
  | 'chart.locale-en'
  | 'chart.locale-pseudo'
  | 'chart.locale-ar'
  | 'chart.theme-light'
  | 'chart.theme-dark'
  | 'chart.bar-campus'
  | 'chart.bar-years'
  | 'chart.segmented'
  | 'chart.compact'
  | 'chart.waffle'

const copy: Record<ScenarioId, [string, string]> = {
  'chart.line-series': ['Line series and missing values', 'Ordered categories and series retain missing values without substituting zero.'],
  'chart.donut-missing': ['Donut and missing slices', 'Missing slices stay in the accessible data while the visual omits them.'],
  'chart.empty': ['Empty series and slices', 'A definition with nothing to plot says so instead of drawing axes over no data.'],
  'chart.validation': ['Validation and provider boundary', 'Stable errors protect the neutral definition from renderer-specific options.'],
  'chart.replacement': ['Replacement and visibility intent', 'Complete updates remove stale data while legend and tooltip intent remain explicit.'],
  'chart.accessible-data': ['Accessible data path', 'The named figure includes a keyboard-reachable ordered data table.'],
  'chart.large-data': ['Bounded large data', 'A dense definition preserves all semantic data while point decoration remains bounded.'],
  'chart.locale-en': ['English locale and number formatting', 'Labels stay caller-owned and values use the active locale scope.'],
  'chart.locale-pseudo': ['Pseudo-expanded labels', 'Expanded copy probes title, legend, summary, and table reflow.'],
  'chart.locale-ar': ['Arabic RTL chart', 'Direction changes logically without reversing caller data order.'],
  'chart.theme-light': ['Light theme', 'Semantic chart tokens preserve visible series and non-color distinctions.'],
  'chart.theme-dark': ['Dark theme and reduced motion', 'The same definition remains readable with dark tokens and motion disabled.'],
  'chart.bar-campus': ['Horizontal bars by campus', 'Long category labels sit beside horizontal bars on one zero-based scale.'],
  'chart.bar-years': ['Year columns with a budget line', 'Columns by year against an annual budget line; a year with nothing scheduled is marked, not left blank, and compact small multiples share one maximum.'],
  'chart.segmented': ['Segmented distribution', 'One whole split into parts in caller order, with a legend that pairs each swatch and name with its count.'],
  'chart.waffle': ['Waffle of category shares', 'A 10 by 10 grid where each cell is one percent: categories fill whole cells in order from the top-start corner, so a share is read by counting rows.'],
  'chart.compact': ['Compact sparklines and donut', 'Compact charts fit a KPI strip or a card: no visible data disclosure, sized by their container, still named and tabled for assistive technology.'],
}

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

const emptyOccupancy: LineChartDefinition = {
  kind: 'line',
  accessibleName: 'Monthly occupancy trend',
  title: 'Monthly occupancy',
  categories: [],
  series: [],
}

const replacement: LineChartDefinition = {
  kind: 'line',
  accessibleName: 'Quarterly inspection completion',
  title: 'Inspection completion',
  legend: 'hidden',
  tooltip: 'disabled',
  categories: ['Q3'],
  series: [{ name: 'Completed', values: [97] }],
}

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

const campusBars: BarChartDefinition = {
  kind: 'bar',
  orientation: 'horizontal',
  accessibleName: 'Records by campus',
  title: 'Records by campus',
  legend: 'hidden',
  categories: ['Riverside Residential Campus', 'Elmwood Training Campus', 'Kestrel Learning Campus', 'Southgate Campus', 'Lakeside Campus', 'Northfield Campus'],
  series: [{ name: 'Records', values: [309, 288, 214, 161, 121, 103] }],
}

const years = Array.from({ length: 11 }, (_, index) => String(2026 + index))

const renewalYears: BarChartDefinition = {
  kind: 'bar',
  accessibleName: 'Renewal cost by year, thousand USD',
  title: 'Renewal cost by year (thousand USD)',
  legend: 'hidden',
  categories: years,
  series: [{ name: 'Renewal cost', values: [412, 0, 186, 95, 0, 640, 228, 0, 310, 145, 72] }],
  reference: { label: 'Annual budget', value: 300 },
}

const multiples: [string, number[]][] = [
  ['Riverside Residential Campus', [4, 0, 1, 0, 0, 2, 0, 0, 1, 0, 0]], ['Elmwood Training Campus', [1, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0]],
  ['Kestrel Learning Campus', [2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 2]], ['Southgate Campus', [4, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]],
  ['Lakeside Campus', [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]], ['Northfield Campus', [1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0]],
]

const distribution: ChartDefinition = {
  kind: 'segmented',
  accessibleName: '1,212 records by building system',
  title: '1,212 records by building system',
  slices: [
    { label: 'Mechanical', value: 412 },
    { label: 'Envelope', value: 318 },
    { label: 'Electrical', value: 236 },
    { label: 'Plumbing', value: 154 },
    { label: 'Site', value: 92 },
  ],
}

const weeks = ['4 weeks ago', '3 weeks ago', '2 weeks ago', 'Last week', 'This week']
const kpis: [string, string, number[]][] = [
  ['Buildings replacement value', '$416.4M', [416.4, 416.4, 416.4, 416.4, 416.4]],
  ['Equipment and infrastructure value', '$19.0M', [18.974, 18.974, 18.974, 18.98, 19]],
  ['Open work orders', '52', [61, 58, 64, 57, 52]],
  ['Installed date recorded', '200', [188, 191, 196, 198, 200]],
]

const conditionWaffle: ChartDefinition = {
  kind: 'waffle',
  accessibleName: '1,212 records by condition band',
  title: '1,212 records by condition band',
  slices: [
    { label: 'Critical', value: 42 },
    { label: 'Poor', value: 154 },
    { label: 'Fair', value: 323 },
    { label: 'Not recorded', value: 200 },
    { label: 'Good', value: 493 },
  ],
}

const funding: ChartDefinition = {
  kind: 'waffle',
  accessibleName: 'Renewal programme funding',
  title: 'Renewal programme funding',
  slices: [{ label: 'Funded', value: 72 }, { label: 'Unfunded', value: 28 }],
}

// The same 72% proportion at both sizes: a regular chart with its legend, and a compact grid beside a headline figure.
function Waffles() {
  return <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(18rem, 1fr))' }}>
    <Chart definition={conditionWaffle} />
    <Chart definition={funding} />
    <div style={{ alignItems: 'center', border: '1px solid var(--hl-border, #64748b)', borderRadius: 12, display: 'flex', gap: 12, padding: 12 }}>
      <div style={{ flex: 'none', inlineSize: 64 }}>
        <Chart size="compact" definition={{ ...funding, title: undefined, legend: 'hidden' }} />
      </div>
      <span><b style={{ fontSize: 22 }}>72%</b> of the renewal programme is funded</span>
    </div>
  </div>
}

// Small multiples are separate compact charts given the same maximum, so every campus reads on one scale.
function YearColumns() {
  return <div style={{ display: 'grid', gap: 16 }}>
    <Chart definition={renewalYears} />
    <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(14rem, 1fr))' }}>
      {multiples.map(([campus, values]) => <Chart key={campus} size="compact" definition={{
        kind: 'bar',
        title: `${campus} · ${values.reduce((total, value) => total + value, 0)}`,
        legend: 'hidden',
        maximum: 4,
        categories: years,
        series: [{ name: 'Records', values }],
      }} />)}
    </div>
  </div>
}

// The container sets each compact chart's size: a 72 by 24 sparkline, a 48 by 48 donut.
function CompactCharts() {
  return <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(12rem, 1fr))' }}>
    {kpis.map(([name, value, values]) => <div key={name} style={{ border: '1px solid var(--hl-border, #64748b)', borderRadius: 12, display: 'grid', gap: 4, padding: 12 }}>
      <span style={{ fontSize: 13 }}>{name}</span>
      <div style={{ alignItems: 'center', display: 'flex', gap: 12, justifyContent: 'space-between' }}>
        <b style={{ fontSize: 22 }}>{value}</b>
        <div style={{ blockSize: 24, inlineSize: 72 }}>
          <Chart size="compact" definition={{ kind: 'line', accessibleName: `${name}, last 5 weeks`, legend: 'hidden', tooltip: 'disabled', categories: weeks, series: [{ name, values }] }} />
        </div>
      </div>
    </div>)}
    <div style={{ alignItems: 'center', border: '1px solid var(--hl-border, #64748b)', borderRadius: 12, display: 'flex', gap: 12, padding: 12 }}>
      <div style={{ blockSize: 48, flex: 'none', inlineSize: 48 }}>
        <Chart size="compact" definition={{ kind: 'donut', accessibleName: 'Assessment coverage: 5%', legend: 'hidden', tooltip: 'disabled', slices: [{ label: 'Assessed', value: 5 }, { label: 'Not assessed', value: 95 }] }} />
      </div>
      <span><b style={{ fontSize: 22 }}>5%</b> assessment coverage</span>
    </div>
  </div>
}

function ValidationBoundary() {
  const errors = [
    ['category-value-count-mismatch', 'Each line series has one value per category.'],
    ['duplicate-series-name', 'Line series names are unique.'],
    ['label-required', 'Series and slice labels are nonblank.'],
    ['non-finite-value', 'Values are finite numbers or null.'],
  ]
  return <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 1.4fr) minmax(15rem, 1fr)' }}>
    <Chart definition={occupancy} />
    <aside aria-label="Chart validation boundary" style={{ border: '1px solid var(--hl-border, #64748b)', borderRadius: 12, padding: 16 }}>
      <h3 style={{ marginBlockStart: 0 }}>Neutral validation</h3>
      <dl>{errors.map(([code, meaning]) => <div key={code} style={{ marginBlockEnd: 12 }}><dt><code>{code}</code></dt><dd style={{ marginInlineStart: 0 }}>{meaning}</dd></div>)}</dl>
      <p style={{ marginBlockEnd: 0 }}>Renderer options and provider identities remain private to each projection.</p>
    </aside>
  </div>
}

function ReplacementChart() {
  const [updated, setUpdated] = useState(false)
  return <div style={{ display: 'grid', gap: 12 }}>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" onClick={() => setUpdated(false)}>Original definition</button>
      <button type="button" onClick={() => setUpdated(true)}>Replace definition</button>
    </div>
    <Chart definition={updated ? replacement : occupancy} />
  </div>
}

function LargeDataChart() {
  const definition = useMemo<LineChartDefinition>(() => ({
    kind: 'line',
    accessibleName: 'Hourly structural sensor history',
    title: 'Structural sensor history · 256 samples',
    categories: Array.from({ length: 256 }, (_, index) => `Sample ${index + 1}`),
    series: [
      { name: 'Displacement', values: Array.from({ length: 256 }, (_, index) => 18 + Math.sin(index / 9) * 4) },
      { name: 'Vibration', values: Array.from({ length: 256 }, (_, index) => index % 41 === 0 ? null : 8 + Math.cos(index / 7) * 2) },
      { name: 'Temperature', values: Array.from({ length: 256 }, (_, index) => 68 + Math.sin(index / 19) * 3) },
      { name: 'Humidity', values: Array.from({ length: 256 }, (_, index) => 45 + Math.cos(index / 23) * 5) },
    ],
  }), [])
  return <Chart definition={definition} />
}

function localizedDefinition(scenarioId: ScenarioId): LineChartDefinition {
  if (scenarioId === 'chart.locale-ar') return {
    kind: 'line',
    accessibleName: 'اتجاه اكتمال الفحص',
    title: 'اكتمال الفحص الشهري',
    categories: ['يناير', 'فبراير', 'مارس'],
    series: [{ name: 'مكتمل', values: [81.5, 88.25, 94.75] }],
  }
  if (scenarioId === 'chart.locale-pseudo') return {
    kind: 'line',
    accessibleName: '⟦ Monthly structure inspection trend ········ ⟧',
    title: '⟦ Monthly structure inspection completion by operational region ············ ⟧',
    categories: ['⟦ January ··· ⟧', '⟦ February ···· ⟧', '⟦ March ··· ⟧'],
    series: [{ name: '⟦ Completed inspections ······ ⟧', values: [81.5, 88.25, 94.75] }],
  }
  return {
    kind: 'line',
    accessibleName: 'Inspection completion trend',
    title: 'Inspection completion',
    categories: ['January', 'February', 'March'],
    series: [{ name: 'Completed', values: [81.5, 88.25, 94.75] }],
  }
}

function ChartScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const [title, description] = copy[scenarioId]
  const arabic = scenarioId === 'chart.locale-ar'
  const pseudo = scenarioId === 'chart.locale-pseudo'
  const theme = scenarioId === 'chart.theme-light' ? 'light' : scenarioId === 'chart.theme-dark' ? 'dark' : undefined
  const locale = arabic ? 'ar-SA' : pseudo ? 'en-XA' : 'en-US'
  const catalog = pseudo ? {
    'charts.chart': '⟦ Çĥåřţ ··· ⟧',
    'charts.value': '⟦ Ṽåļûë ··· ⟧',
    'charts.series': '⟦ Šëřîëš ··· ⟧',
    'charts.item': '⟦ Îţëm ·· ⟧',
  } : arabic ? {
    'charts.chart': 'مخطط',
    'charts.value': 'القيمة',
    'charts.series': 'السلسلة',
    'charts.item': 'العنصر',
  } : undefined

  let content
  if (scenarioId === 'chart.donut-missing') content = <Chart definition={donut} dataSummaryLabel="Ordered findings data" />
  else if (scenarioId === 'chart.empty') content = <Chart definition={emptyOccupancy} empty="No occupancy has been recorded for this period yet." />
  else if (scenarioId === 'chart.validation') content = <ValidationBoundary />
  else if (scenarioId === 'chart.replacement') content = <ReplacementChart />
  else if (scenarioId === 'chart.accessible-data') content = <Chart definition={{ ...occupancy, legend: 'hidden', tooltip: 'disabled' }} dataSummaryLabel="Ordered monthly occupancy data" />
  else if (scenarioId === 'chart.large-data') content = <LargeDataChart />
  else if (scenarioId === 'chart.bar-campus') content = <Chart definition={campusBars} />
  else if (scenarioId === 'chart.bar-years') content = <YearColumns />
  else if (scenarioId === 'chart.segmented') content = <Chart definition={distribution} />
  else if (scenarioId === 'chart.compact') content = <CompactCharts />
  else if (scenarioId === 'chart.waffle') content = <Waffles />
  else if (scenarioId.startsWith('chart.locale-')) content = <Chart definition={localizedDefinition(scenarioId)} />
  else content = <Chart definition={{ ...occupancy, motion: scenarioId === 'chart.theme-dark' ? 'disabled' : 'host' }} />

  return <section
    className="hl-gallery-scene"
    data-gallery-probe
    data-gallery-scenario={scenarioId}
    data-theme={theme}
    dir={arabic ? 'rtl' : 'ltr'}
  >
    <header className="hl-gallery-heading"><h2>{title}</h2><p>{description}</p></header>
    <div className="hl-gallery-stage" style={{ inlineSize: 'min(100%, 900px)', minInlineSize: 0 }}>
      <HarborlineLocaleProvider catalog={catalog} locale={locale}>{content}</HarborlineLocaleProvider>
    </div>
  </section>
}

const meta = {
  title: 'Platform/Chart',
  component: ChartScenario,
  tags: ['autodocs'],
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof ChartScenario>

export default meta
type Story = StoryObj<typeof meta>

export const LineSeries: Story = { name: 'Line series and missing values', args: { scenarioId: 'chart.line-series' } }
export const DonutMissing: Story = { name: 'Donut and missing slices', args: { scenarioId: 'chart.donut-missing' } }
export const Empty: Story = { name: 'Empty series and slices', args: { scenarioId: 'chart.empty' } }
export const Validation: Story = { name: 'Validation and provider boundary', args: { scenarioId: 'chart.validation' } }
export const Replacement: Story = { name: 'Replacement and visibility intent', args: { scenarioId: 'chart.replacement' } }
export const AccessibleData: Story = { name: 'Accessible data path', args: { scenarioId: 'chart.accessible-data' } }
export const LargeData: Story = { name: 'Bounded large data', args: { scenarioId: 'chart.large-data' } }
export const EnglishLocale: Story = { name: 'English locale and number formatting', args: { scenarioId: 'chart.locale-en' } }
export const PseudoLocale: Story = { name: 'Pseudo-expanded labels', args: { scenarioId: 'chart.locale-pseudo' } }
export const ArabicLocale: Story = { name: 'Arabic RTL chart', args: { scenarioId: 'chart.locale-ar' } }
export const LightTheme: Story = { name: 'Light theme', args: { scenarioId: 'chart.theme-light' } }
export const DarkTheme: Story = { name: 'Dark theme and reduced motion', args: { scenarioId: 'chart.theme-dark' } }
export const BarCampus: Story = { name: 'Horizontal bars by campus', args: { scenarioId: 'chart.bar-campus' } }
export const BarYears: Story = { name: 'Year columns with a budget line', args: { scenarioId: 'chart.bar-years' } }
export const Segmented: Story = { name: 'Segmented distribution', args: { scenarioId: 'chart.segmented' } }
export const Compact: Story = { name: 'Compact sparklines and donut', args: { scenarioId: 'chart.compact' } }
export const Waffle: Story = { name: 'Waffle of category shares', args: { scenarioId: 'chart.waffle' } }
