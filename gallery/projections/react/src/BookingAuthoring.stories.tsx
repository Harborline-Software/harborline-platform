import { action } from 'storybook/actions'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { BookingAuthoringEditor } from '@harborline-software/ui-react'
import { catalogue, refused, refusals, resource } from './booking-authoring-fixtures'

type ScenarioId = 'booking-authoring.resource' | 'booking-authoring.refusals'
const copy: Record<ScenarioId, readonly [string, string]> = {
  'booking-authoring.resource': ['Pooled Resource', 'A pooled training room with buffers, a maintenance source and an availability source; fields stack at a narrow viewport.'],
  'booking-authoring.refusals': ['Refusals by field', 'Admission refusals render beside the field they name; a member the editor shows no field for is listed with its pointer.'],
}
function BookingAuthoringScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const [title, description] = copy[scenarioId]
  const refusing = scenarioId === 'booking-authoring.refusals'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId}><header className="hl-gallery-heading"><h2>{title}</h2><p>{description}</p></header><div className="hl-gallery-stage"><BookingAuthoringEditor value={refusing ? refused : resource} catalogue={catalogue} diagnostics={refusing ? refusals : undefined} onDraftChange={action('BookingAuthoringEditor.onDraftChange')} /></div></section>
}
const meta = { title: 'Platform/Booking authoring', component: BookingAuthoringScenario, tags: ['autodocs'], parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof BookingAuthoringScenario>
export default meta
type Story = StoryObj<typeof meta>
export const PooledResource: Story = { name: 'Pooled Resource', args: { scenarioId: 'booking-authoring.resource' } }
export const RefusalsByField: Story = { name: 'Refusals by field', args: { scenarioId: 'booking-authoring.refusals' } }
