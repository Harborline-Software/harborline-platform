import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { DocumentAuthoringScreen, type DocumentDraft } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'
import { draft, catalogue, pageFlow, previewInvoice } from './document-authoring-fixture'

function InvoiceScreen() {
  const [value, setValue] = useState(draft)
  return <DocumentAuthoringScreen
    shell={{ render: body => <section aria-label="Invoice template">{body}</section> }}
    value={value}
    catalogue={catalogue}
    pageFlow={pageFlow}
    canPreview
    onDraftChange={withAction('DocumentAuthoringScreen.onDraftChange', (next: DocumentDraft) => setValue(next))}
    onPreview={withAction('DocumentAuthoringScreen.onPreview', previewInvoice)}
  />
}

const meta = {
  title: 'Actions/Document authoring',
  component: InvoiceScreen,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof InvoiceScreen>

export default meta
type Story = StoryObj<typeof meta>

export const InvoiceTemplateScreen: Story = {}
