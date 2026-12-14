import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { useState } from 'react'
import {
  DataExchangeAuthoringEditor,
  emptyDataExchangeDraft,
  type DataExchangeAuthoringCatalogue,
  type DataExchangeAuthoringDraft,
} from '@harborline-software/ui-react'

const catalogue: DataExchangeAuthoringCatalogue = {
  sourceCapabilities: [{ id: 'files.csv', label: 'CSV file' }],
  canonicalTargets: [{ id: 'records.customer/v1', label: 'Customer record v1' }],
  datatypes: [{ id: 'string', label: 'String' }],
  transforms: [],
  schedules: [],
}

const fixture: DataExchangeAuthoringDraft = {
  ...emptyDataExchangeDraft(),
  name: 'Synthetic customer intake',
  recordType: 'records.customer/v1',
  sourceCapability: 'files.csv',
  connectorVersion: '1.0.0',
  discoveredColumns: [{ name: 'CustomerNumber', selected: true }],
  mappings: [{
    sourceColumn: 'CustomerNumber',
    canonicalTarget: 'records.customer/v1',
    targetPointer: '/customerNumber',
    datatype: 'string',
    required: true,
    nullValue: '',
    defaultValue: '',
    separator: '',
    transform: '',
  }],
  externalKeyColumns: ['CustomerNumber'],
}

const logPublish = action('DataExchangeAuthoringEditor.onPublish')
const noEffect = () => undefined

function DataExchangePublishActions({ refused }: { refused: boolean }) {
  const [draft, setDraft] = useState(fixture)
  return (
    <section className="hl-gallery-scene" id="synthetic-target">
      <header className="hl-gallery-heading">
        <h2>{refused ? 'Publish refused' : 'Publish definition'}</h2>
        <p>This synthetic draft can demonstrate a publish intent in Actions. No definition is published.</p>
      </header>
      <div className="hl-gallery-stage">
        <DataExchangeAuthoringEditor
          value={draft}
          catalogue={catalogue}
          canPublish
          canCommit={false}
          authoringRefusals={refused ? [{ stage: 'definition', code: 'mapping.target_forbidden', targetHref: '#synthetic-target' }] : undefined}
          onChange={setDraft}
          onDiscoverSource={noEffect}
          onDryRun={noEffect}
          onCommit={noEffect}
          onPublish={() => logPublish()}
        />
      </div>
    </section>
  )
}

// Event demonstrations do not change Platform/Data Exchange's paired visual scenario census.
const meta = {
  title: 'Actions/Data Exchange',
  component: DataExchangePublishActions,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof DataExchangePublishActions>

export default meta
type Story = StoryObj<typeof meta>
export const PublishDefinition: Story = { name: 'Publish definition', args: { refused: false } }
export const PublishRefused: Story = { name: 'Publish refused', args: { refused: true } }
