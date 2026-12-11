import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import {
  DetailPanel,
  type DetailPanelRelation,
  type DetailPanelSubject,
} from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

const lift: DetailPanelSubject = {
  id: 'fixture-lift',
  title: 'Training lift',
  route: '/gallery-fixtures/assets/fixture-lift',
  facets: [
    { id: 'details', label: 'Details', count: 1 },
    { id: 'attachments', label: 'Attachments', count: 1 },
  ],
  relations: [
    { id: 'inspection', label: 'Related training inspection', targetId: 'fixture-inspection' },
  ],
}

const inspection: DetailPanelSubject = {
  id: 'fixture-inspection',
  title: 'Training inspection',
  route: '/gallery-fixtures/inspections/fixture-inspection',
  facets: [{ id: 'details', label: 'Details', count: 1 }],
}

function DetailPanelDrilldownEvents() {
  const [liftFacet, setLiftFacet] = useState('details')
  const [pushed, setPushed] = useState<DetailPanelSubject | null>(null)
  const [requestedRoute, setRequestedRoute] = useState('')

  const followRelation = (relation: DetailPanelRelation) => {
    if (relation.targetId === inspection.id) setPushed(inspection)
  }

  return (
    <section className="hl-gallery-scene">
      <header className="hl-gallery-heading"><h2>Detail panel drilldown</h2></header>
      <div className="hl-gallery-stage hl-gallery-feedback-stack">
        <DetailPanel
          label="Training record details"
          railCapable
          defaultOpen
          width={420}
          subject={lift}
          pushed={pushed}
          activeFacetId={pushed ? 'details' : liftFacet}
          onFacetChange={withAction('DetailPanel.onFacetChange', setLiftFacet)}
          onFollowRelation={withAction('DetailPanel.onFollowRelation', followRelation)}
          onBack={withAction('DetailPanel.onBack', () => setPushed(null))}
          onOpenAsPage={withAction('DetailPanel.onOpenAsPage', setRequestedRoute)}
        >
          <p>{pushed ? 'Training checklist complete.' : liftFacet === 'attachments' ? 'Lift maintenance checklist' : 'Training lift inventory record.'}</p>
        </DetailPanel>
        {requestedRoute ? <output>Requested page: {requestedRoute}</output> : null}
      </div>
    </section>
  )
}

const meta = {
  title: 'Actions/Detail Panel',
  component: DetailPanelDrilldownEvents,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof DetailPanelDrilldownEvents>

export default meta
type Story = StoryObj<typeof meta>

export const Drilldown: Story = { name: 'Drilldown' }
