import type { Meta, StoryObj } from '@storybook/react-vite'
import { Avatar } from '@harborline-software/ui-react'

type ScenarioId = 'avatar.sizes' | 'avatar.content' | 'avatar.rtl-theme'

function AvatarScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'avatar.rtl-theme'
  const title = scenarioId === 'avatar.content' ? 'Content resilience' : rtl ? 'RTL and theme' : 'Sizes and presence'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{title}</h2></header>
    <div className="hl-gallery-stage hl-gallery-button-row">{scenarioId === 'avatar.content' ? <><Avatar name="Ada" /><Avatar name="  grace   hopper  " /><Avatar name={'e\u0301va Moss'} /><Avatar name="Niño Ångström" size="lg" /><Avatar name="Ada Lovelace" presence="online" size="xl" /></> : rtl ? <><Avatar name="ليلى حسن" presence="online" presenceLabel="متصل" /><Avatar name="عمر خالد" size="lg" presence="away" presenceLabel="بعيد" /></> : <><Avatar name="Ada Lovelace" size="sm" presence="online" presenceLabel="Online" /><Avatar name="Grace Hopper" presence="away" presenceLabel="Away" /><Avatar name="Alan Turing" size="lg" presence="busy" presenceLabel="Busy" /><Avatar name="Katherine Johnson" size="xl" presence="offline" presenceLabel="Offline" /></>}</div>
  </section>
}

const meta = { title: 'Platform/Avatar', component: AvatarScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof AvatarScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Sizes: Story = { name: 'Sizes and presence', args: { scenarioId: 'avatar.sizes' } }
export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'avatar.content' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'avatar.rtl-theme' } }
