import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { RecordTypeDraftEditor, emptyRecordsDraft, type RecordsDraftChange } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function NewRecordType() {
  const [draft, setDraft] = useState(emptyRecordsDraft)
  return <RecordTypeDraftEditor
    value={draft}
    kindOptions={[]}
    onDraftChange={withAction('RecordTypeDraftEditor.onDraftChange', (change: RecordsDraftChange) => setDraft(change.draft))}
  />
}

const meta = { title: 'Platform/Record Type Draft Editor', component: NewRecordType } satisfies Meta<typeof NewRecordType>
export default meta
type Story = StoryObj<typeof meta>
export const FromEmpty: Story = {}
