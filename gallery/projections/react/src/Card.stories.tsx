import type { Meta, StoryObj } from '@storybook/react-vite'
import { Card, CardContent, CardHeader, CardTitle } from '@harborline-software/ui-react'
import { CardExample, type CardExampleId } from './CardExamples'

type ScenarioId = 'card.defaults' | 'card.horizontal' | 'card.themes' | 'card.content' | CardExampleId
const examples: Record<CardExampleId, [string, string]> = {
  'card.area': ['Area summaries', 'Media leads the header; the body holds a headline figure with a toned caption, toned rows and an overflow line.'],
  'card.catalogue': ['Report catalogue', 'An interactive card stretches its title link across the frame; the thumbnail is media, the icon buttons are header actions, and the description clamps to two lines. Hover a card or tab to an action to see the states.'],
  'card.metrics': ['Metric tiles', 'Plain cards hold a big value, a Chart sparkline with its change, and a definition term with an inline link.'],
  'card.distribution': ['Distribution', 'A figure, Badge legend and segmented bar, and a second card with a waffle.'],
  'card.list': ['Ranked list', 'A titled card holding a list of linked rows; each row shows its hover state.'],
  'card.bar-lists': ['Bar lists and small multiples', 'Bar lists side by side, and small multiples on one scale.'],
  'card.people': ['Person cards', 'Interactive cards with avatar media, a title link, a one-line clamped description, a status Badge in the actions, and one selected card.'],
  'card.teams': ['Team cards', 'Toned cards with a top accent, avatar media, an overline, a title link, an avatar stack, Badge facts and a Collapsible in the footer. Hover for the accent glow.'],
}
function Surface({ variant = 'outlined', horizontal = false }: { variant?: 'flat' | 'raised' | 'outlined' | 'elevated'; horizontal?: boolean }) {
  return <Card variant={variant} orientation={horizontal ? 'horizontal' : 'vertical'} separators={horizontal}>
    <CardHeader><CardTitle as="h3">Inspection summary</CardTitle></CardHeader>
    <CardContent>Three rooms remain ready for review.</CardContent>
  </Card>
}
function CardScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  if (scenarioId in examples) {
    const [title, blurb] = examples[scenarioId as CardExampleId]
    return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme="dark">
      <header className="hl-gallery-heading"><h2>{title}</h2><p>{blurb}</p></header>
      <div className="hl-gallery-stage hl-gallery-card-examples"><CardExample scenarioId={scenarioId as CardExampleId} /></div>
    </section>
  }
  const themes = scenarioId === 'card.themes'
  const content = scenarioId === 'card.content'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={themes ? 'dark' : undefined}>
    <header className="hl-gallery-heading"><h2>{content ? 'Content resilience' : themes ? 'Appearances and theme' : scenarioId === 'card.horizontal' ? 'Horizontal separators' : 'Defaults'}</h2><p>Caller-owned regions retain semantic headings and logical separators.</p></header>
    <div className="hl-gallery-stage">{content ? <Card><CardHeader><CardTitle as="h3">{'Awaiting third-party structural certification review'}</CardTitle></CardHeader><CardContent>{'1,284,905 · Bay 4 <grid C-7> & 8 · Ordnance Survey — Niño Ångström'}</CardContent></Card> : themes ? <div className="hl-gallery-feedback-grid"><Surface variant="flat" /><Surface variant="raised" /><Surface variant="outlined" /><Surface variant="elevated" /></div> : <Surface horizontal={scenarioId === 'card.horizontal'} />}</div>
  </section>
}
const meta = { title: 'Platform/Card', component: CardScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof CardScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Defaults: Story = { args: { scenarioId: 'card.defaults' } }
export const HorizontalSeparators: Story = { name: 'Horizontal separators', args: { scenarioId: 'card.horizontal' } }
export const AppearancesAndTheme: Story = { name: 'Appearances and theme', args: { scenarioId: 'card.themes' } }
export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'card.content' } }
export const AreaSummaries: Story = { name: 'Area summaries', args: { scenarioId: 'card.area' } }
export const ReportCatalogue: Story = { name: 'Report catalogue', args: { scenarioId: 'card.catalogue' } }
export const MetricTiles: Story = { name: 'Metric tiles', args: { scenarioId: 'card.metrics' } }
export const Distribution: Story = { name: 'Distribution', args: { scenarioId: 'card.distribution' } }
export const RankedList: Story = { name: 'Ranked list', args: { scenarioId: 'card.list' } }
export const BarLists: Story = { name: 'Bar lists and small multiples', args: { scenarioId: 'card.bar-lists' } }
export const PersonCards: Story = { name: 'Person cards', args: { scenarioId: 'card.people' } }
export const TeamCards: Story = { name: 'Team cards', args: { scenarioId: 'card.teams' } }
