import type { FormView } from '@harborline-software/ui-react'

const text = (value: string) => ({ defaultLocale: 'en', values: { en: value } })
export const inspectionNoteView: FormView = {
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
export const initialNoteValues = { note: 'North pier' }
