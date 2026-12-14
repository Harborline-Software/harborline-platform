import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { LayoutRuntime, type LayoutRuntimePlan } from '@harborline-software/ui-react'

const plan: LayoutRuntimePlan = {
  definitionId: 'invoice', definitionVersionId: 'version-7', medium: 'screen',
  flow: [{ id: 'title', kind: 'layout.text', depth: 0 }], staticRegions: [],
  authority: { canSubmit: true },
}
const logSubmit = action('LayoutRuntime.onSubmit')

function SubmitRequest() {
  const [requests, setRequests] = useState(0)
  function handleSubmit() {
    logSubmit()
    setRequests(count => count + 1)
  }
  return <>
    <LayoutRuntime plan={plan} onSubmit={handleSubmit} />
    <output aria-label="Submit requests">{requests}</output>
  </>
}

const meta = { title: 'Platform/Layout Runtime', component: SubmitRequest } satisfies Meta<typeof SubmitRequest>
export default meta
type Story = StoryObj<typeof meta>
export const SubmitEnabledScreen: Story = {}
