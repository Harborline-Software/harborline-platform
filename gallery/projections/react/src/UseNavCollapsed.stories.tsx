import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useNavCollapsed } from '@harborline-software/ui-react'
import { withAction } from './gallery-actions'

function NavigationDisclosure() {
  const [collapsed, setCollapsed] = useState(false)
  const nav = useNavCollapsed({
    collapsed,
    autoCollapseBelow: 0,
    onCollapsedChange: withAction('useNavCollapsed.onCollapsedChange', setCollapsed),
  })
  return <>
    <button type="button" aria-expanded={!nav.collapsed} aria-controls="inspection-navigation" onClick={nav.toggle}>
      {nav.collapsed ? 'Expand navigation' : 'Collapse navigation'}
    </button>
    <nav id="inspection-navigation" aria-label="Inspection navigation" hidden={nav.collapsed}>
      <a href="#inspections">Inspections</a>
    </nav>
    <h2 id="inspections">Inspections</h2>
  </>
}

const meta = { title: 'Platform/useNavCollapsed', component: NavigationDisclosure } satisfies Meta<typeof NavigationDisclosure>
export default meta
type Story = StoryObj<typeof meta>
export const ControlledNavigation: Story = {}
