import { action } from 'storybook/actions'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { Tabs, type TabItem } from '@harborline-software/ui-react'

const logClose = action('Tabs.onClose')
const logValueChange = action('Tabs.onValueChange')

type ScenarioId = 'tabs.strip' | 'tabs.content' | 'tabs.rtl-theme' | 'tabs.icons' | 'tabs.shrinking' | 'tabs.too-many' | 'tabs.vertical-strip'

// Caller content for a tab's icons: a sparkle before the label and an incognito mark after it, both decorative.
function Sparkle() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 16v4m-2-2h4"/></svg>
}

function Incognito() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11h18"/><path d="M6 11l2-6h8l2 6"/><circle cx="7" cy="16" r="3"/><circle cx="17" cy="16" r="3"/><path d="M10 16h4"/></svg>
}

const titles: Record<ScenarioId, string> = {
  'tabs.strip': 'End panel strip',
  'tabs.content': 'Content resilience',
  'tabs.rtl-theme': 'RTL and theme',
  'tabs.icons': 'Icons before and after',
  'tabs.shrinking': 'Shrinking tabs',
  'tabs.too-many': 'Too many tabs',
  'tabs.vertical-strip': 'Vertical tabs',
}

const manyItems: TabItem[] = [
  { id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', icon: <Sparkle />, closable: true }, { id: 'meeting', label: 'Meeting notes', closable: true },
  { id: 'inspection', label: 'Inspection 4.2', closable: true }, { id: 'snags', label: 'Snag list', closable: true }, { id: 'drawings', label: 'Drawings', closable: true },
  { id: 'rfi', label: 'RFI 118', closable: true }, { id: 'handover', label: 'Handover', closable: true }, { id: 'diary', label: 'Site diary', closable: true },
  { id: 'permits', label: 'Permits', closable: true }, { id: 'budget', label: 'Budget', closable: true }, { id: 'photos', label: 'Photos', closable: true },
]

const verticalItems: TabItem[] = [
  { id: 'tasks', label: 'Tasks', icon: <Sparkle /> }, { id: 'pilot', label: 'Pilot', icon: <Sparkle />, trailingIcon: <Incognito /> }, { id: 'meeting', label: 'Meeting notes' },
  { id: 'inspection', label: 'Inspection 4.2' }, { id: 'snags', label: 'Snag list' }, { id: 'drawings', label: 'Drawings and specifications' },
  { id: 'rfi', label: 'RFI 118' }, { id: 'handover', label: 'Handover', closable: true }, { id: 'diary', label: 'Site diary' }, { id: 'permits', label: 'Permits' },
]

function Scenario({ scenarioId }: { scenarioId: ScenarioId }) {
  switch (scenarioId) {
    case 'tabs.content': return <Tabs onClose={logClose} onValueChange={logValueChange} activation="manual" items={[{ id: 'review', label: 'Awaiting third-party structural certification review', closable: true }, { id: 'count', label: '1,284,905' }, { id: 'grid', label: 'Bay 4 <grid C-7> & 8', closable: true }, { id: 'name', label: 'Ordnance Survey — Niño Ångström' }]} label="Open tabs"><p>Review</p></Tabs>
    case 'tabs.rtl-theme': return <Tabs onClose={logClose} onValueChange={logValueChange} items={[{ id: 'tasks', label: 'المهام' }, { id: 'pilot', label: 'المساعد', closable: true }]} label="علامات التبويب المفتوحة" closeLabel={label => `إغلاق ${label}`}><p>المهام</p></Tabs>
    case 'tabs.icons': return <Tabs onClose={logClose} onValueChange={logValueChange} defaultValue="pilot" items={[{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', icon: <Sparkle />, trailingIcon: <Incognito />, closable: true }, { id: 'meeting', label: 'Meeting notes', closable: true }]} label="Open tabs"><p>Pilot</p></Tabs>
    case 'tabs.shrinking': return <div style={{ inlineSize: '320px' }}><Tabs onClose={logClose} onValueChange={logValueChange} items={[{ id: 'platform', label: 'harborline-platform', closable: true }, { id: 'control', label: 'harborline-control', closable: true }, { id: 'meeting', label: 'Meeting notes' }, { id: 'pilot', label: 'Pilot', icon: <Sparkle /> }]} label="Open tabs"><p>harborline-platform</p></Tabs></div>
    case 'tabs.too-many': return <div style={{ inlineSize: '480px' }}><Tabs onClose={logClose} onValueChange={logValueChange} defaultValue="handover" items={manyItems} label="Open tabs" leading={<button aria-label="Open a surface" className="hl-tooltip__button" type="button">+</button>} trailing={<button aria-label="Close the end panel" className="hl-tooltip__button" type="button">×</button>}><p>Handover</p></Tabs></div>
    case 'tabs.vertical-strip': return <div style={{ inlineSize: '480px', blockSize: '320px' }}><Tabs onClose={logClose} onValueChange={logValueChange} defaultValue="handover" items={verticalItems} label="Open tabs" orientation="vertical" leading={<button aria-label="Open a surface" className="hl-tooltip__button" type="button">+</button>} trailing={<button aria-label="Close the end panel" className="hl-tooltip__button" type="button">×</button>}><p>Handover</p></Tabs></div>
    default: return <Tabs onClose={logClose} onValueChange={logValueChange} defaultValue="pilot" items={[{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }, { id: 'meeting', label: 'Meeting notes', closable: true }]} label="Open tabs" leading={<button aria-label="Open a surface" className="hl-tooltip__button" type="button">+</button>} trailing={<button aria-label="Close the end panel" className="hl-tooltip__button" type="button">×</button>}><p>Pilot</p></Tabs>
  }
}

function TabsScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'tabs.rtl-theme'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{titles[scenarioId]}</h2></header>
    <div className="hl-gallery-stage"><Scenario scenarioId={scenarioId} /></div>
  </section>
}

const meta = { title: 'Platform/Tabs', component: TabsScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof TabsScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Strip: Story = { name: 'End panel strip', args: { scenarioId: 'tabs.strip' } }
export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'tabs.content' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'tabs.rtl-theme' } }
export const IconsBeforeAndAfter: Story = { name: 'Icons before and after', args: { scenarioId: 'tabs.icons' } }
export const ShrinkingTabs: Story = { name: 'Shrinking tabs', args: { scenarioId: 'tabs.shrinking' } }
export const TooManyTabs: Story = { name: 'Too many tabs', args: { scenarioId: 'tabs.too-many' } }
export const VerticalTabs: Story = { name: 'Vertical tabs', args: { scenarioId: 'tabs.vertical-strip' } }
