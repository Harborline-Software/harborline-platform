import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { BookingAuthoringScreen, type BookingDraftChange } from '@harborline-software/ui-react'
import { catalogue, resource } from './booking-authoring-fixtures'
import { withAction } from './gallery-actions'

function ResourceScreen() {
  const [value, setValue] = useState(resource)
  return <BookingAuthoringScreen
    shell={{ render: body => <section aria-label="Training room booking">{body}</section> }}
    value={value}
    catalogue={catalogue}
    onDraftChange={withAction('BookingAuthoringScreen.onDraftChange', (change: BookingDraftChange) => setValue(change.draft))}
  />
}

const meta = {
  title: 'Actions/Booking authoring',
  component: ResourceScreen,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof ResourceScreen>

export default meta
type Story = StoryObj<typeof meta>

export const PooledResourceScreen: Story = { name: 'Pooled Resource Screen' }
