import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import type { ComponentProps } from 'react'
import { SchemaForm } from '@harborline-software/ui-react'

type FormProps = ComponentProps<typeof SchemaForm>
const text = (value: string) => ({ defaultLocale: 'en', values: { en: value } })

const view: FormProps['view'] = {
  formId: 'record-create-fixture',
  version: '1.0.0',
  title: text('Synthetic inspection'),
  sections: [{
    id: 'main',
    title: text('Inspection'),
    fields: [{
      name: 'primaryAsset',
      label: text('Asset'),
      isSensitive: false,
      isReadable: true,
      controlHint: 'RecordPicker',
      permittedValues: ['Alpha', 'Alpine', 'Beta'],
    }],
  }],
}

const capability: FormProps['recordCreateCapabilities'] = {
  primaryAsset: { targetKind: 'facility.asset', displayName: 'asset', indefiniteName: 'an asset', canCreate: true },
}

const logRecordCreate = action('SchemaForm.onRecordCreate')

function RecordCreateActions() {
  return (
    <section className="hl-gallery-scene">
      <header className="hl-gallery-heading">
        <h2>Request record creation</h2>
        <p>Search for Al and choose the create action. This logs a synthetic request without creating a record.</p>
      </header>
      <div className="hl-gallery-stage">
        <SchemaForm
          view={view}
          initialValues={{ primaryAsset: 'Beta' }}
          recordCreateCapabilities={capability}
          onRecordCreate={logRecordCreate}
          onSubmit={() => undefined}
        />
      </div>
    </section>
  )
}

// An event demonstration outside the paired Platform/Schema Form scenario census.
const meta = {
  title: 'Actions/Schema Form',
  component: RecordCreateActions,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof RecordCreateActions>

export default meta
type Story = StoryObj<typeof meta>
export const RequestRecordCreation: Story = { name: 'Request record creation' }
