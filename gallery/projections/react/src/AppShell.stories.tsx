import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { AppShell, AppShellIcon, Dialog, type Rev7ResizablePane } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function EightPaneScenario({ scenarioId = 'app-shell.structure' }: { scenarioId?: string }) {
  const [workspace, setWorkspace] = useState('operations')
  const [railLabels, setRailLabels] = useState(scenarioId !== 'app-shell.rail-collapsed')
  const [sizes, setSizes] = useState({ rail: 200, 'start-sidebar': 260, 'end-panel': 480, 'bottom-panel': 220 })
  const [panels, setPanels] = useState(['inspector', 'notes'])
  const [dockOpen, setDockOpen] = useState(true)
  const [announcement, setAnnouncement] = useState('Ready')
  const resize = (pane: Rev7ResizablePane, size: number) => setSizes(previous => ({ ...previous, [pane]: size }))
  return <section className="hl-app-shell-specimen" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={scenarioId === 'app-shell.theme-dark' ? 'dark' : 'light'}>
    <div style={{ height: 760, width: scenarioId === 'app-shell.narrow' ? 600 : '100%', maxWidth: '100%' }}>
      <AppShell shellId="operations" dir={scenarioId === 'app-shell.locale-ar' ? 'rtl' : 'ltr'}
        railLabels={railLabels} railWidth={sizes.rail} navWidth={sizes['start-sidebar']} panelWidth={sizes['end-panel']} bottomWidth={sizes['bottom-panel']}
        navigationZones={{ head: <strong>Harborline</strong>, workspaces: [{ id: 'operations', label: 'Operations' }, { id: 'planning', label: 'Planning' }], activeWorkspaceId: workspace, footer: <span>Sample account</span> }}
        banner={<h2>Operations shell</h2>} infobar={<span>Current workspace</span>}
        startSidebar={<button type="button">Work orders</button>}
        main={<article><h1>{workspace === 'operations' ? 'Operations' : 'Planning'}</h1><label>Draft title <input defaultValue="Inspection draft" /></label><p>Ordinary sample workspace content.</p><button type="button" onClick={() => { setPanels(['inspector', 'notes']); setDockOpen(true) }}>Open tools</button></article>}
        endSidebar={<p>Selected work order</p>}
        openEndPanels={dockOpen ? panels.map(id => ({ id, title: id === 'inspector' ? 'Inspector' : 'Notes', minHeight: 110, body: <label>{id === 'inspector' ? 'Inspector draft' : 'Notes draft'}<textarea defaultValue={id === 'inspector' ? 'Check the pump' : 'Review access'} /></label> })) : []}
        bottomPanel={<p>Activity timeline</p>} liveAnnouncement={announcement}
        onSelectWorkspace={withAction('AppShell.onSelectWorkspace', setWorkspace)}
        onCloseEndPanel={withAction('AppShell.onCloseEndPanel', id => setPanels(previous => previous.filter(panel => panel !== id)))}
        onPaneResize={withAction('AppShell.onPaneResize', resize)}
        onRailLabelsChange={withAction('AppShell.onRailLabelsChange', setRailLabels)}
        onToggleEndDock={withAction('AppShell.onToggleEndDock', () => setDockOpen(previous => !previous))}
        onEscape={withAction('AppShell.onEscape', () => setAnnouncement('Escape requested'))}
      />
    </div>
  </section>
}

// The ordinary Home composition admits only sample navigation and shell panes, never Harness domain content.
const homeDestinations = [
  ['home', 'Home'], ['needs-you', 'Needs you'], ['conversations', 'Conversations'], ['notes', 'Notes'],
  ['work-orders', 'Work orders'], ['helpdesk', 'Helpdesk'], ['inspections', 'Inspections'], ['compliance', 'Compliance'],
  ['schedules', 'Schedules'], ['projects', 'Projects'], ['assets', 'Assets'], ['reports', 'Reports'], ['people', 'People'],
] as const
// Exact fixture shapes: Breadcrumb.stories.tsx AssetIcon, ConversationList.stories.tsx users,
// and App Shell ShellRail.tsx pin. Decorative content keeps the destination label authoritative.
function HomeIcon({ name }: { name: 'assets' | 'users' | 'pin' }) {
  return <svg className="hl-shell-fixture-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth={name === 'pin' ? 1.7 : 1.5} strokeLinecap="round" strokeLinejoin="round">{name === 'assets' ? <><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5"/><path d="M12 13v8"/></> : <path d={name === 'users' ? 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7' : 'M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1z'}/>}</svg>
}
function HomeScenario() {
  const [workspace, setWorkspace] = useState('home')
  const [railLabels, setRailLabels] = useState(true)
  const [sizes, setSizes] = useState({ rail: 236, 'start-sidebar': 260, 'end-panel': 480, 'bottom-panel': 220 })
  const [dockOpen, setDockOpen] = useState(false)
  const [details, setDetails] = useState(false)
  const [bottom, setBottom] = useState(false)
  const [dialog, setDialog] = useState('')
  const [announcement, setAnnouncement] = useState('Ready')
  const label = homeDestinations.find(([id]) => id === workspace)?.[1] ?? workspace
  const select = withAction('AppShell.onSelectWorkspace', setWorkspace)
  const toggleDock = withAction('AppShell.onToggleEndDock', () => setDockOpen(value => !value))
  const closePanel = withAction('AppShell.onCloseEndPanel', () => setDockOpen(false))
  return <section className="hl-app-shell-specimen" data-gallery-probe data-gallery-scenario="app-shell.home" data-theme="light"
    onKeyDown={event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setDialog('Search') } }}>
    <div style={{ height: '100dvh' }}>
      <AppShell shellId="home" className="hl-app-shell--home" railLabels={railLabels} railWidth={sizes.rail} panelWidth={sizes['end-panel']} bottomWidth={sizes['bottom-panel']}
        navigationZones={{
          head: <div className="hl-shell-workspace"><button type="button" aria-label="Navigation" aria-pressed={railLabels} onClick={() => withAction('AppShell.onRailLabelsChange', setRailLabels)(!railLabels)}><AppShellIcon name="rail" /></button><span className="hl-shell-monogram" aria-hidden="true">SW</span><strong>Sample workspace</strong></div>,
          create: <div className="hl-shell-search-row"><button type="button" onClick={() => setDialog('Search')} aria-keyshortcuts="Control+K Meta+K"><AppShellIcon name="search" /><span>Search</span><kbd>Ctrl K</kbd></button><button type="button" aria-label="Create" onClick={() => setDialog('Create')}><span aria-hidden="true">+</span></button></div>,
          workspaces: homeDestinations.map(([id, title]) => ({ id, label: title, icon: id === 'assets' ? <HomeIcon name="assets" /> : id === 'people' ? <HomeIcon name="users" /> : undefined })),
          activeWorkspaceId: workspace,
          groups: <section className="hl-shell-nav-section" aria-label="Admin"><h2>Admin</h2><button type="button" onClick={() => select('Site handbook')}>Site handbook</button><button type="button" onClick={() => select('Vendor list')}><HomeIcon name="users" /><span>Vendor list</span></button></section>,
          recent: <section className="hl-shell-nav-section" aria-label="Pinned"><h2>Pinned</h2><p><HomeIcon name="pin" /><span>Pin a record or list to keep it here.</span></p></section>,
          footer: <button type="button" className="hl-shell-account" aria-label="Sample account, Workspace member" onClick={() => setDialog('Account')}><span className="hl-shell-monogram" aria-hidden="true">SA</span><span><strong>Sample account</strong><small>Workspace member</small></span></button>,
        }}
        banner={<><strong className="hl-shell-page-title">{label}</strong><div className="hl-shell-pane-controls" role="group" aria-label="Panes"><button type="button" aria-label="Inspector" aria-pressed={details} onClick={() => setDetails(value => !value)}><AppShellIcon name="list" /></button><button type="button" aria-label="Bottom panel" aria-pressed={bottom} onClick={() => setBottom(value => !value)}><span className="hl-shell-bottom-icon"><AppShellIcon name="rail" /></span></button><button type="button" aria-label="End panel" aria-pressed={dockOpen} onClick={toggleDock}><span className="hl-shell-end-icon"><AppShellIcon name="rail" /></span></button></div></>}
        main={<article className="hl-shell-sample-body"><h1>{label}</h1><p>Ordinary sample workspace content.</p><label>Draft title <input defaultValue="Inspection draft" /></label></article>}
        endSidebar={details ? <section className="hl-shell-context-card"><h2>Inspector</h2><label>Inspector draft <textarea defaultValue="Check the pump" /></label></section> : undefined}
        openEndPanels={dockOpen ? [{ id: 'notes', title: 'Notes', minHeight: 110, body: <label>Notes draft<textarea defaultValue="Review access" /></label> }] : []}
        bottomPanel={bottom ? <section><h2>Activity timeline</h2></section> : undefined}
        onSelectWorkspace={select} onCloseEndPanel={closePanel} onToggleEndDock={toggleDock}
        onPaneResize={withAction('AppShell.onPaneResize', (pane, size) => setSizes(previous => ({ ...previous, [pane]: size })))}
        onRailLabelsChange={withAction('AppShell.onRailLabelsChange', setRailLabels)}
        onEscape={withAction('AppShell.onEscape', () => setAnnouncement('Escape requested'))} liveAnnouncement={announcement}
      />
    </div>
    <Dialog open={dialog !== ''} onOpenChange={open => { if (!open) setDialog('') }} title={dialog} theme="light">
      {dialog === 'Search' ? <label>Search workspaces<input type="search" /></label> : dialog === 'Create' ? <label>Draft title<input /></label> : <p>Sample account · Workspace member</p>}
    </Dialog>
  </section>
}
function ShellScenario({ scenarioId = 'app-shell.home' }: { scenarioId?: string }) {
  return scenarioId === 'app-shell.home' ? <HomeScenario /> : <EightPaneScenario scenarioId={scenarioId} />
}

const meta = { title: 'Platform/App Shell', component: ShellScenario, parameters: { layout: 'fullscreen' } } satisfies Meta<typeof ShellScenario>
export default meta
type Story = StoryObj<typeof meta>
export const HomeShell: Story = { name: 'Home shell', args: { scenarioId: 'app-shell.home' } }
export const OperationsShellStructure: Story = { name: 'Operations shell structure', args: { scenarioId: 'app-shell.structure' } }
export const RailCollapsed: Story = { name: 'Rail collapsed', args: { scenarioId: 'app-shell.rail-collapsed' } }
export const OrderedMultiPanelDock: Story = { name: 'Ordered multi-panel dock', args: { scenarioId: 'app-shell.actions-endpanel' } }
export const NarrowShell: Story = { name: 'Narrow shell', args: { scenarioId: 'app-shell.narrow' } }
export const ArabicLocale: Story = { name: 'Arabic locale', args: { scenarioId: 'app-shell.locale-ar' } }
export const DarkTheme: Story = { name: 'Dark theme', args: { scenarioId: 'app-shell.theme-dark' } }
