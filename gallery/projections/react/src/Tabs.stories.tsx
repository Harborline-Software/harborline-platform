import type { Meta, StoryObj } from '@storybook/react-vite'
import { Tabs } from '@harborline-software/ui-react'

type ScenarioId = 'tabs.strip' | 'tabs.content' | 'tabs.rtl-theme'

function TabsScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'tabs.rtl-theme'
  const title = scenarioId === 'tabs.content' ? 'Content resilience' : rtl ? 'RTL and theme' : 'End panel strip'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{title}</h2></header>
    <div className="hl-gallery-stage">{scenarioId === 'tabs.content' ? <Tabs activation="manual" items={[{ id: 'review', label: 'Awaiting third-party structural certification review', closable: true }, { id: 'count', label: '1,284,905' }, { id: 'grid', label: 'Bay 4 <grid C-7> & 8', closable: true }, { id: 'name', label: 'Ordnance Survey — Niño Ångström' }]} label="Open tabs"><p>Review</p></Tabs> : rtl ? <Tabs items={[{ id: 'tasks', label: 'المهام' }, { id: 'pilot', label: 'المساعد', closable: true }]} label="علامات التبويب المفتوحة" closeLabel={label => `إغلاق ${label}`}><p>المهام</p></Tabs> : <Tabs defaultValue="pilot" items={[{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }, { id: 'meeting', label: 'Meeting notes', closable: true }]} label="Open tabs" leading={<button aria-label="Open a surface" className="hl-tooltip__button" type="button">+</button>} trailing={<button aria-label="Close the end panel" className="hl-tooltip__button" type="button">×</button>}><p>Pilot</p></Tabs>}</div>
  </section>
}

const meta = { title: 'Platform/Tabs', component: TabsScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof TabsScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Strip: Story = { name: 'End panel strip', args: { scenarioId: 'tabs.strip' } }
export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'tabs.content' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'tabs.rtl-theme' } }
