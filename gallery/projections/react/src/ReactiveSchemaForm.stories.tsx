import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ReactiveSchemaForm } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

type FormProps = ComponentProps<typeof ReactiveSchemaForm>
const text = (value: string) => ({ defaultLocale: 'en', values: { en: value } })
const view: FormProps['view'] = {
  formId: 'inspection-note',
  version: '1.0.0',
  title: text('Inspection note'),
  sections: [{
    id: 'inspection',
    title: text('Inspection'),
    fields: [],
    items: [
      { kind: 'field', key: 'note', field: {
        name: 'note', label: text('Note'), controlHint: 'text', isReadable: true, isSensitive: false,
      } },
      { kind: 'action', key: 'preview', action: { kind: 'intent', intentId: 'preview', label: text('Preview note') } },
    ],
  }],
}
const initialValues = { note: 'North pier' }

function InspectionNote() {
  const [note, setNote] = useState(initialValues.note)
  const [feedback, setFeedback] = useState('')
  const change: NonNullable<FormProps['onChange']> = values => setNote(String(values.note))
  const submit: FormProps['onSubmit'] = values => setFeedback(`Submitted: ${values.note}`)
  const preview: NonNullable<FormProps['onBlockAction']> = intent => {
    if (intent.intentId === 'preview') setFeedback(`Preview: ${note}`)
  }
  return <>
    <ReactiveSchemaForm
      graph={null}
      view={view}
      initialValues={initialValues}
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
