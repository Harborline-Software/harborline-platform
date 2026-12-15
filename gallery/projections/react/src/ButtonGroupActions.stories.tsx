import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { Button, ButtonGroup } from '@harborline-software/ui-react'

const logSelection = action('ButtonGroup.onValueChange')

function ButtonGroupActions({ selection }: { selection: 'single' | 'multiple' }) {
  const single = selection === 'single'
  return (
    <section className="hl-gallery-scene">
      <header className="hl-gallery-heading">
        <h2>{single ? 'Single selection' : 'Multiple selection'}</h2>
        <p>Change the selection, then check the ButtonGroup.onValueChange payload in Actions.</p>
      </header>
      <div className="hl-gallery-stage">
        <ButtonGroup
          key={selection}
          aria-label={single ? 'View mode' : 'Inspection filters'}
          selection={selection}
          defaultValue={single ? 'summary' : ['open']}
          onValueChange={logSelection}
        >
          <Button value={single ? 'summary' : 'open'}>{single ? 'Summary' : 'Open'}</Button>
          <Button value={single ? 'details' : 'flagged'}>{single ? 'Details' : 'Flagged'}</Button>
          <Button value="unavailable" disabled>Unavailable</Button>
        </ButtonGroup>
      </div>
    </section>
  )
}

// Projection-specific public API proof. Keep this outside Platform/Button's paired scenario census.
const meta = {
  title: 'Actions/React/Button Group',
  component: ButtonGroupActions,
  parameters: { layout: 'padded', controls: { disable: true } },
} satisfies Meta<typeof ButtonGroupActions>

export default meta
type Story = StoryObj<typeof meta>

export const SingleSelection: Story = { args: { selection: 'single' } }
export const MultipleSelection: Story = { args: { selection: 'multiple' } }
