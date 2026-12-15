import type { Meta, StoryObj } from '@storybook/react-vite'
import { SelectFixture } from './SelectField.fixture'

const meta = {
  title: 'Actions/Select Field',
  component: SelectFixture,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof SelectFixture>

export default meta
type Story = StoryObj<typeof meta>

export const RequestAStatus: Story = {
  name: 'Request a status',
  args: { scenarioId: 'select-field.search', showTrailingAction: true },
}
