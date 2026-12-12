import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { ReportAuthoringScreen, type ReportDraft } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function NewReportScreen() {
  const [value, setValue] = useState<ReportDraft | null>(null)
  return <ReportAuthoringScreen
    shell={{ render: body => <section aria-label="Local report draft">{body}</section> }}
    value={value}
    resolveMeasures={async () => ['finance.rent']}
    onCreate={withAction('ReportAuthoringScreen.onCreate', setValue)}
    onChange={withAction('ReportAuthoringScreen.onChange', setValue)}
  />
}

const meta = {
  title: 'Actions/Report authoring',
  component: NewReportScreen,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof NewReportScreen>

export default meta
type Story = StoryObj<typeof meta>

export const CreateAndEditScreen: Story = {}
