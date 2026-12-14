import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ViewAuthoringEditor, VIEW_KIND_TABLE, emptyViewAuthoringDraft } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

const catalogue = {
  recordTypes: [{ id: 'inspection', label: 'Inspection' }],
  viewKinds: [{ id: VIEW_KIND_TABLE, label: 'Table' }],
  fields: [{ id: 'status', label: 'Status' }],
  measures: [], widgets: [], rowActions: [],
}

function InspectionView() {
  const [draft, setDraft] = useState(emptyViewAuthoringDraft)
  return <ViewAuthoringEditor
    value={draft}
    catalogue={catalogue}
    onChange={withAction('ViewAuthoringEditor.onChange', setDraft)}
  />
}

const meta = { title: 'Platform/View Authoring Editor', component: InspectionView } satisfies Meta<typeof InspectionView>
export default meta
type Story = StoryObj<typeof meta>
export const InspectionList: Story = {}
