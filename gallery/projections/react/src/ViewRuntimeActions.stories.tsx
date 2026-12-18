import type { Meta, StoryObj } from '@storybook/react-vite'
import { ViewRuntimeScenario } from './ViewRuntime.stories'

const meta = {
  title: 'Actions/View Runtime',
  component: ViewRuntimeScenario,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof ViewRuntimeScenario>

export default meta
type Story = StoryObj<typeof meta>

export const GridDefinitionWithReviewAction: Story = { name: 'Grid definition with a review action', args: { scenarioId: 'view-runtime.grid-action' } }
