import type { Meta, StoryObj } from '@storybook/react-vite'
import { Card, CardContent, CardHeader, CardTitle, type CardProps } from '@harborline-software/ui-react'
import { Blueprint as BlueprintPage } from './Blueprint'

type ScenarioId = 'card.defaults' | 'card.horizontal' | 'card.themes' | 'card.content'
function Surface({ variant = 'outlined', horizontal = false }: { variant?: 'flat' | 'raised' | 'outlined' | 'elevated'; horizontal?: boolean }) {
  return <Card variant={variant} orientation={horizontal ? 'horizontal' : 'vertical'} separators={horizontal}>
    <CardHeader><CardTitle as="h3">Inspection summary</CardTitle></CardHeader>
    <CardContent>Three rooms remain ready for review.</CardContent>
  </Card>
}
function CardScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const themes = scenarioId === 'card.themes'
  const content = scenarioId === 'card.content'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={themes ? 'dark' : undefined}>
    <header className="hl-gallery-heading"><h2>{content ? 'Content resilience' : themes ? 'Appearances and theme' : scenarioId === 'card.horizontal' ? 'Horizontal separators' : 'Defaults'}</h2><p>Caller-owned regions retain semantic headings and logical separators.</p></header>
    <div className="hl-gallery-stage">{content ? <Card><CardHeader><CardTitle as="h3">{'Awaiting third-party structural certification review'}</CardTitle></CardHeader><CardContent>{'1,284,905 · Bay 4 <grid C-7> & 8 · Ordnance Survey — Niño Ångström'}</CardContent></Card> : themes ? <div className="hl-gallery-feedback-grid"><Surface variant="flat" /><Surface variant="raised" /><Surface variant="outlined" /><Surface variant="elevated" /></div> : <Surface horizontal={scenarioId === 'card.horizontal'} />}</div>
  </section>
}
// T-1317: the Blueprint page's live specimens; the ids match specs/modules/ui/hlp.ui.card/blueprint.json.
function Summary(props: Omit<CardProps, 'children'>) {
  return <Card {...props}><CardHeader><CardTitle as="h3">Inspection summary</CardTitle></CardHeader><CardContent>Three rooms remain ready for review.</CardContent></Card>
}
function CardBlueprint() {
  return <BlueprintPage
    moduleId="hlp.ui.card"
    anatomy={<Summary />}
    states={[
      ['default', <Summary />],
      ['long-content', <Card><CardHeader><CardTitle as="h3">{'Awaiting third-party structural certification review'}</CardTitle></CardHeader><CardContent>{'1,284,905 · Bay 4 <grid C-7> & 8 · Ordnance Survey — Niño Ångström'}</CardContent></Card>],
      ['dark', <div className="hl-gallery-scene bp-scene" data-theme="dark"><Summary /></div>],
    ]}
    variants={[
      ['flat', <Summary variant="flat" />],
      ['raised', <Summary variant="raised" />],
      ['outlined', <Summary variant="outlined" />],
      ['elevated', <Summary variant="elevated" />],
      ['padding-none', <Summary padding="none" />],
      ['padding-sm', <Summary padding="sm" />],
      ['padding-lg', <Summary padding="lg" />],
      ['horizontal', <Summary orientation="horizontal" separators />],
    ]}
    containers={[['sm', <Summary />], ['md', <Summary />], ['lg', <Summary />]]}
  />
}
const meta = { title: 'Platform/Card', component: CardScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof CardScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Blueprint: StoryObj = { name: 'Blueprint', render: () => <CardBlueprint />, parameters: { layout: 'fullscreen' } }
export const Defaults: Story = { args: { scenarioId: 'card.defaults' } }
export const HorizontalSeparators: Story = { name: 'Horizontal separators', args: { scenarioId: 'card.horizontal' } }
export const AppearancesAndTheme: Story = { name: 'Appearances and theme', args: { scenarioId: 'card.themes' } }
;export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'card.content' } }
