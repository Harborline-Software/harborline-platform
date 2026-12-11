import type { Meta, StoryObj } from '@storybook/react-vite'
import { ToasterScenario } from './Toaster.stories'

const meta = {
  title: 'Actions/Toaster',
  component: ToasterScenario,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof ToasterScenario>

export default meta
type Story = StoryObj<typeof meta>

export const DefaultDismissAction: Story = {
  args: { scenarioId: 'toaster.error-state', defaultDismissAction: true },
}
