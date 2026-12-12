import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { useOutsideClick } from '@harborline-software/ui-react'

const logOutside = action('useOutsideClick.onOutside')

function FilterDisclosure() {
  const boundary = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useOutsideClick(boundary, event => {
    logOutside(event.type)
    setOpen(false)
  }, { enabled: open })

  return <>
    <div ref={boundary}>
      <button type="button" aria-expanded={open} aria-controls="inspection-filters" onClick={() => setOpen(previous => !previous)}>
        Inspection filters
      </button>
      <fieldset id="inspection-filters" hidden={!open}>
        <legend>Status</legend>
        <label><input type="checkbox" /> Open inspections only</label>
      </fieldset>
    </div>
    <label>Search inspections <input type="search" /></label>
  </>
}

const meta = { title: 'Platform/useOutsideClick', component: FilterDisclosure } satisfies Meta<typeof FilterDisclosure>
export default meta
type Story = StoryObj<typeof meta>
export const DismissFilters: Story = {}
