import type { Meta, StoryObj } from '@storybook/react-vite'
import { Avatar } from '@harborline-software/ui-react'

type ScenarioId = 'avatar.sizes' | 'avatar.content' | 'avatar.rtl-theme' | 'avatar.photo'

// Illustrated SVG portraits drawn for the gallery, so the photo example needs no external image.
const PHOTO_A = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22%23c9dbe8%22%2F%3E%3Cpath%20d%3D%22M10%2064c2-13%2011-19%2022-19s20%206%2022%2019z%22%20fill%3D%22%2334506b%22%2F%3E%3Crect%20x%3D%2227%22%20y%3D%2236%22%20width%3D%2210%22%20height%3D%2210%22%20rx%3D%224%22%20fill%3D%22%23e0b393%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2227%22%20r%3D%2212%22%20fill%3D%22%23e0b393%22%2F%3E%3Cpath%20d%3D%22M20%2027c0-9%205-15%2012-15s12%206%2012%2015c-3-5-7-7-12-7s-9%202-12%207z%22%20fill%3D%22%233b2a20%22%2F%3E%3C%2Fsvg%3E'
const PHOTO_B = 'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20fill%3D%22%23ead9c6%22%2F%3E%3Cpath%20d%3D%22M10%2064c2-13%2011-19%2022-19s20%206%2022%2019z%22%20fill%3D%22%236b3e34%22%2F%3E%3Crect%20x%3D%2227%22%20y%3D%2236%22%20width%3D%2210%22%20height%3D%2210%22%20rx%3D%224%22%20fill%3D%22%238d5a3b%22%2F%3E%3Ccircle%20cx%3D%2232%22%20cy%3D%2227%22%20r%3D%2212%22%20fill%3D%22%238d5a3b%22%2F%3E%3Cpath%20d%3D%22M20%2027c0-9%205-15%2012-15s12%206%2012%2015c-3-5-7-7-12-7s-9%202-12%207z%22%20fill%3D%22%231d1612%22%2F%3E%3C%2Fsvg%3E'

function AvatarScenario({ scenarioId }: { scenarioId: ScenarioId }) {
  const rtl = scenarioId === 'avatar.rtl-theme'
  const title = scenarioId === 'avatar.photo' ? 'Photo' : scenarioId === 'avatar.content' ? 'Content resilience' : rtl ? 'RTL and theme' : 'Sizes and presence'
  return <section className="hl-gallery-scene" data-gallery-probe data-gallery-scenario={scenarioId} data-theme={rtl ? 'dark' : undefined} dir={rtl ? 'rtl' : undefined}>
    <header className="hl-gallery-heading"><h2>{title}</h2></header>
    <div className="hl-gallery-stage hl-gallery-button-row">{scenarioId === 'avatar.photo' ? <><Avatar name="Morgan Ortiz" size="sm" src={PHOTO_A} presence="online" presenceLabel="Online" /><Avatar name="Priya Raman" src={PHOTO_B} presence="away" presenceLabel="Away" /><Avatar name="Morgan Ortiz" size="lg" src={PHOTO_A} presence="busy" presenceLabel="Busy" /><Avatar name="Priya Raman" size="xl" src={PHOTO_B} presence="online" presenceLabel="Online" /><Avatar name="Sam Lee" size="lg" src="/gallery-missing-photo.png" /></> : scenarioId === 'avatar.content' ? <><Avatar name="Ada" /><Avatar name="  grace   hopper  " /><Avatar name={'e\u0301va Moss'} /><Avatar name="Niño Ångström" size="lg" /><Avatar name="Ada Lovelace" presence="online" size="xl" /></> : rtl ? <><Avatar name="ليلى حسن" presence="online" presenceLabel="متصل" /><Avatar name="عمر خالد" size="lg" presence="away" presenceLabel="بعيد" /></> : <><Avatar name="Ada Lovelace" size="sm" presence="online" presenceLabel="Online" /><Avatar name="Grace Hopper" presence="away" presenceLabel="Away" /><Avatar name="Alan Turing" size="lg" presence="busy" presenceLabel="Busy" /><Avatar name="Katherine Johnson" size="xl" presence="offline" presenceLabel="Offline" /></>}</div>
  </section>
}

const meta = { title: 'Platform/Avatar', component: AvatarScenario, parameters: { layout: 'padded', controls: { disable: true } } } satisfies Meta<typeof AvatarScenario>
export default meta
type Story = StoryObj<typeof meta>
export const Sizes: Story = { name: 'Sizes and presence', args: { scenarioId: 'avatar.sizes' } }
export const Content: Story = { name: 'Content resilience', args: { scenarioId: 'avatar.content' } }
export const RtlAndTheme: Story = { name: 'RTL and theme', args: { scenarioId: 'avatar.rtl-theme' } }
export const Photo: Story = { name: 'Photo', args: { scenarioId: 'avatar.photo' } }
