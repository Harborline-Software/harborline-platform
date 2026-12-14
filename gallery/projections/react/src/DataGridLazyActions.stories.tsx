import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { useState } from 'react'
import {
  DataGrid,
  type DataGridChildren,
  type DataGridChildrenRequest,
  type DataGridColumnDef,
} from '@harborline-software/ui-react'

interface FixtureRow { id: string; label: string }

const parentId = 'fixture-parent'
const rows: FixtureRow[] = [{ id: parentId, label: 'Synthetic inspection' }]
const columns: DataGridColumnDef<FixtureRow>[] = [
  { id: 'label', field: 'label', header: 'Inspection', removalPriority: 1 },
]
const getRowId = (row: FixtureRow) => row.id
const unloaded: DataGridChildren<FixtureRow> = { count: 1, state: 'unloaded', children: [] }
const loaded: DataGridChildren<FixtureRow> = {
  count: 1,
  state: 'loaded',
  children: [{ id: 'fixture-child', label: 'Synthetic inspection step' }],
}
const logRequest = action('DataGrid.onChildrenRequest')

function DataGridLazyActions() {
  const [snapshot, setSnapshot] = useState(unloaded)
  const loadChildren = (request: DataGridChildrenRequest) => {
    if (request.rowId !== parentId) return
    logRequest(request)
    setSnapshot(loaded)
  }

  return (
    <section className="hl-gallery-scene">
      <header className="hl-gallery-heading">
        <h2>Load children</h2>
        <p>Expand the parent row to request one synthetic child. This demonstration uses no data service.</p>
      </header>
      <div className="hl-gallery-stage">
        <DataGrid
          accessibleName="Lazy children"
          columns={columns}
          rows={rows}
          getRowId={getRowId}
          lazyChildren={{ [parentId]: snapshot }}
          onChildrenRequest={loadChildren}
        />
      </div>
    </section>
  )
}

// Public callback demonstration, not an addition to Platform/Data Grid's visual scenario census.
const meta = {
  title: 'Actions/Data Grid',
  component: DataGridLazyActions,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof DataGridLazyActions>

export default meta
type Story = StoryObj<typeof meta>

export const LoadChildren: Story = { name: 'Load children' }
