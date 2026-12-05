import type { Meta, StoryObj } from '@storybook/react-vite'
import { Card, CardContent, CardHeader, CardTitle, type CardProps } from '@harborline-software/ui-react'
import { Blueprint, type BlueprintSpecimens, type PlateId } from './Blueprint'

// T-1317: the Card Blueprint, one story per plate. The specimen ids match
// specs/modules/ui/hlp.ui.card/blueprint.json; the copy matches the Card scenario stories.
function Summary(props: Omit<CardProps, 'children'>) {
  return <Card {...props}><CardHeader><CardTitle as="h3">Inspection summary</CardTitle></CardHeader><CardContent>Three rooms remain ready for review.</CardContent></Card>
}
const specimens: BlueprintSpecimens = {
  anatomy: <Summary />,
  states: [
    ['default', <Summary />],
    ['long-content', <Card><CardHeader><CardTitle as="h3">{'Awaiting third-party structural certification review'}</CardTitle></CardHeader><CardContent>{'1,284,905 · Bay 4 <grid C-7> & 8 · Ordnance Survey — Niño Ångström'}</CardContent></Card>],
    ['dark', <div className="hl-gallery-scene bp-scene" data-theme="dark"><Summary /></div>],
  ],
  variants: [
    ['flat', <Summary variant="flat" />],
    ['raised', <Summary variant="raised" />],
    ['outlined', <Summary variant="outlined" />],
    ['elevated', <Summary variant="elevated" />],
    ['padding-none', <Summary padding="none" />],
    ['padding-sm', <Summary padding="sm" />],
    ['padding-lg', <Summary padding="lg" />],
    ['horizontal', <Summary orientation="horizontal" separators />],
  ],
  containers: [['sm', <Summary />], ['md', <Summary />], ['lg', <Summary />]],
}

function CardBlueprint({ plate }: { plate: PlateId }) {
  return <Blueprint moduleId="hlp.ui.card" plate={plate} specimens={specimens} />
}
const meta = { title: 'Platform/Card/Blueprint', component: CardBlueprint, parameters: { layout: 'fullscreen', controls: { disable: true } } } satisfies Meta<typeof CardBlueprint>
export default meta
type Story = StoryObj<typeof meta>
// The export names give the story ids (platform-card-blueprint--a1-anatomy), the same ids Blazing Story derives from the names.
export const A1_Anatomy: Story = { name: 'A1 Anatomy', args: { plate: 'A1' } }
export const A2_API: Story = { name: 'A2 API', args: { plate: 'A2' } }
export const A3_States: Story = { name: 'A3 States', args: { plate: 'A3' } }
export const A4_Density_and_variants: Story = { name: 'A4 Density and variants', args: { plate: 'A4' } }
export const A5_Screen_sizes: Story = { name: 'A5 Screen sizes', args: { plate: 'A5' } }
export const B1_Usage: Story = { name: 'B1 Usage', args: { plate: 'B1' } }
export const B2_Contract: Story = { name: 'B2 Contract', args: { plate: 'B2' } }
export const B3_Behaviour: Story = { name: 'B3 Behaviour', args: { plate: 'B3' } }
export const C1_Acceptance: Story = { name: 'C1 Acceptance', args: { plate: 'C1' } }
