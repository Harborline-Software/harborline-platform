import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { AppShell, type Rev7ResizablePane } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function ShellScenario({ scenarioId = 'app-shell.structure' }: { scenarioId?: string }) {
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

const meta = { title: 'Platform/App Shell', component: ShellScenario, parameters: { layout: 'fullscreen' } } satisfies Meta<typeof ShellScenario>
export default meta
type Story = StoryObj<typeof meta>
export const OperationsShellStructure: Story = { name: 'Operations shell structure', args: { scenarioId: 'app-shell.structure' } }
export const RailCollapsed: Story = { name: 'Rail collapsed', args: { scenarioId: 'app-shell.rail-collapsed' } }
export const OrderedMultiPanelDock: Story = { name: 'Ordered multi-panel dock', args: { scenarioId: 'app-shell.actions-endpanel' } }
export const NarrowShell: Story = { name: 'Narrow shell', args: { scenarioId: 'app-shell.narrow' } }
export const ArabicLocale: Story = { name: 'Arabic locale', args: { scenarioId: 'app-shell.locale-ar' } }
export const DarkTheme: Story = { name: 'Dark theme', args: { scenarioId: 'app-shell.theme-dark' } }
