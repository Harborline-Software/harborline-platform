import { action } from 'storybook/actions'
import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ReactiveSchemaForm } from '@harborline-software/ui-react'
import { inspectionNoteView, initialNoteValues } from './inspection-note'
import { withAction } from './gallery-actions'

type FormProps = ComponentProps<typeof ReactiveSchemaForm>
function InspectionNote() {
  const [note, setNote] = useState(initialNoteValues.note)
  const [feedback, setFeedback] = useState('')
  const change: NonNullable<FormProps['onChange']> = values => setNote(String(values.note))
  const submit: FormProps['onSubmit'] = values => setFeedback(`Submitted: ${values.note}`)
  const preview: NonNullable<FormProps['onBlockAction']> = intent => {
    if (intent.intentId === 'preview') setFeedback(`Preview: ${note}`)
  }
  return <>
    <ReactiveSchemaForm
      graph={null}
      view={inspectionNoteView}
      initialValues={initialNoteValues}
      strings={{ submit: 'Submit note' }}
      onChange={withAction('ReactiveSchemaForm.onChange', change)}
      onSubmit={withAction('ReactiveSchemaForm.onSubmit', submit)}
      onBlockAction={withAction('ReactiveSchemaForm.onBlockAction', preview)}
    />
    <output aria-label="Inspection feedback">{feedback}</output>
  </>
}

const meta = { title: 'Platform/Reactive Schema Form', component: InspectionNote } satisfies Meta<typeof InspectionNote>
export default meta
type Story = StoryObj<typeof meta>
export const EditAndPreview: Story = {}

const initialAssetTags = ['PUMP-01']
const assetLabel = (value: string) => ({ defaultLocale: 'en', values: { en: value } })
const assetCapability: FormProps['recordCreateCapabilities'] = {
  asset: { targetKind: 'facility.asset', displayName: 'asset', indefiniteName: 'an asset', canCreate: true },
}

function LocalAssetRegister() {
  const [tags, setTags] = useState(initialAssetTags)
  const [assigned, setAssigned] = useState('')
  async function create(request: Parameters<NonNullable<FormProps['onRecordCreate']>>[0]) {
    const tag = request.text.trim()
    if (!tag || tags.includes(tag)) return { status: 'cancelled' as const }
    setTags(current => [...current, tag])
    return { status: 'created' as const, id: tag, displayText: tag }
  }
  const assign: FormProps['onSubmit'] = values => setAssigned(String(values.asset))
  const view: FormProps['view'] = {
    formId: 'asset-assignment', version: '1.0.0', title: assetLabel('Asset assignment'),
    sections: [{ id: 'assignment', title: assetLabel('Assignment'), fields: [{
      name: 'asset', label: assetLabel('Asset tag'), controlHint: 'RecordPicker',
      isSensitive: false, isReadable: true, permittedValues: tags,
    }] }],
  }
  return <>
    <ReactiveSchemaForm
      graph={null}
      view={view}
      initialValues={{ asset: initialAssetTags[0] }}
      recordCreateCapabilities={assetCapability}
      onRecordCreate={withAction('ReactiveSchemaForm.onRecordCreate', create)}
      onChange={action('ReactiveSchemaForm.onChange')}
      onSubmit={withAction('ReactiveSchemaForm.onSubmit', assign)}
      strings={{ submit: 'Assign asset' }}
    />
    <ul aria-label="Local asset register">{tags.map(tag => <li key={tag}>{tag}</li>)}</ul>
    {assigned && <p>Assigned: {assigned}</p>}
  </>
}

export const CreateLocalAsset: Story = { render: () => <LocalAssetRegister /> }
