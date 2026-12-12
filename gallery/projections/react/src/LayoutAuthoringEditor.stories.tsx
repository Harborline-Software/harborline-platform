import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { LayoutAuthoringEditor, LayoutAuthoringScreen, emptyLayoutAuthoringDraft } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

const catalogue = { blockKinds: [{ id: 'layout.text', label: 'Text' }], zones: ['main'] }

function ScreenDraft() {
  const [draft, setDraft] = useState(emptyLayoutAuthoringDraft)
  return <LayoutAuthoringEditor
    value={draft}
    catalogue={catalogue}
    onChange={withAction('LayoutAuthoringEditor.onChange', setDraft)}
  />
}

const meta = { title: 'Platform/Layout Authoring Editor', component: ScreenDraft } satisfies Meta<typeof ScreenDraft>
export default meta
type Story = StoryObj<typeof meta>
export const ScreenLayout: Story = {}

function HostedScreenDraft() {
  const [draft, setDraft] = useState(emptyLayoutAuthoringDraft)
  return <LayoutAuthoringScreen
    shell={{ render: body => <section aria-label="Layout draft">{body}</section> }}
    value={draft}
    catalogue={catalogue}
    onChange={withAction('LayoutAuthoringScreen.onChange', setDraft)}
  />
}

export const HostedScreenLayout: Story = { render: () => <HostedScreenDraft /> }
