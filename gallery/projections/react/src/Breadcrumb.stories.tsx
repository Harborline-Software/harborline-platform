import type { Meta, StoryObj } from '@storybook/react-vite'
import { Breadcrumb } from '@harborline-software/ui-react'

type ScenarioId = 'breadcrumb.defaults' | 'breadcrumb.navigation' | 'breadcrumb.rtl-theme' | 'breadcrumb.content' | 'breadcrumb.leading' | 'breadcrumb.leading-icon' | 'breadcrumb.separator'

// Caller content for the leading slot: a decorative asset icon, as the DES-0008 prototype's Banner trail draws it.
function AssetIcon() {
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/></svg>
}

function BreadcrumbScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'breadcrumb.rtl-theme'
  const content = scenarioId === 'breadcrumb.content'
  const title = content
    ? 'Content resilience'
    : scenarioId === 'breadcrumb.leading'
    ? 'Leading mark'
    : scenarioId === 'breadcrumb.leading-icon'
    ? 'Leading icon'
    : scenarioId === 'breadcrumb.separator'
    ? 'Replaced divider'
    : scenarioId === 'breadcrumb.navigation'
    ? 'Current items and links'
    : rtl ? 'RTL and theme' : 'Defaults and relationships'
  const contentItems = [{ id: 'review', label: 'Awaiting third-party structural certification review', href: '/review' }, { id: 'count', label: '1,284,905', href: '/records' }, { id: 'grid', label: 'Bay 4 <grid C-7> & 8', href: '/grid' }, { id: 'current', label: 'Ordnance Survey — Niño Ångström' }]
  const icon = scenarioId === 'breadcrumb.leading-icon' || scenarioId === 'breadcrumb.separator'
  const assetItems = [{ id: 'assets', label: 'Assets', href: '/assets' }, { id: 'current', label: 'Lighting panel 01, 3.10 Corridor' }]
  const items = rtl
    ? [{ id: 'home', label: 'الرئيسية', href: '/' }, { id: 'forms', label: 'النماذج', href: '/forms' }, { id: 'current', label: 'التفاصيل' }]
    : [{ id: 'home', label: 'Home', href: '/' }, { id: 'forms', label: 'Forms', href: '/forms' }, { id: 'current', label: 'Inspection details' }]

  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{title}</h2><p>Current-page semantics, logical separators, and wrapping share one neutral contract.</p></header>
    <div className="hl-gallery-stage">{content ? <Breadcrumb accessibleLabel="Location" items={contentItems} /> : icon ? <Breadcrumb accessibleLabel="Location" items={assetItems} leading={<AssetIcon />} separator={scenarioId === 'breadcrumb.separator' ? '/' : undefined} /> : <Breadcrumb accessibleLabel="Location" items={items} leading={scenarioId === 'breadcrumb.leading' ? 'Acme' : undefined} />}</div>
  </section>
}

const meta = { title: 'Platform/Breadcrumb', component: BreadcrumbScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof BreadcrumbScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Defaults: Story = { name: 'Defaults and relationships', args: { scenarioId: 'breadcrumb.defaults' } }
export const Navigation: Story = { name: 'Current items and links', args: { scenarioId: 'breadcrumb.navigation' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'breadcrumb.rtl-theme' } }
;export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'breadcrumb.content' } }
export const Leading: Story = { name: 'Leading mark', args: { scenarioId: 'breadcrumb.leading' } }
export const LeadingIcon: Story = { name: 'Leading icon', args: { scenarioId: 'breadcrumb.leading-icon' } }
export const Separator: Story = { name: 'Replaced divider', args: { scenarioId: 'breadcrumb.separator' } }
