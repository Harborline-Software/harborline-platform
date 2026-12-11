import { useState, type ComponentProps } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { CaptureSurface, type CaptureChange } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'
import { inspectionNoteView, initialNoteValues } from './inspection-note'

const draft = { identity: 'inspection-17', revision: '7', values: initialNoteValues }
const logChange = action('CaptureSurface.onChange')

function InspectionCapture() {
  const [saved, setSaved] = useState<CaptureChange>()
  const [preview, setPreview] = useState<CaptureChange>()
  const previewNote: NonNullable<ComponentProps<typeof CaptureSurface>['onIntent']> = (intent, change) => {
    if (intent.intentId === 'preview') setPreview(change)
  }
  function saveLocally(change: CaptureChange) {
    setSaved(change)
    return { status: 'accepted' } as const
  }
  return <>
    <CaptureSurface
      binding="record"
      draft={draft}
      view={inspectionNoteView}
      onChange={logChange}
      onSubmit={withAction('CaptureSurface.onSubmit', saveLocally)}
      onIntent={withAction('CaptureSurface.onIntent', previewNote)}
    />
    {preview && <p>Preview: {String(preview.values.note)}</p>}
    {saved && <p>Saved locally: {String(saved.values.note)}</p>}
  </>
}

const meta = { title: 'Platform/Capture Surface', component: InspectionCapture } satisfies Meta<typeof InspectionCapture>
export default meta
type Story = StoryObj<typeof meta>
export const RecordBoundNote: Story = {}
