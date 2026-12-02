import { fireEvent, render, screen, within } from '@testing-library/react'
import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Tabs, type TabItem, type TabsActivation } from '../Tabs'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.tabs/fixtures.yaml),
// which the component never reads.
type Case = { input: Record<string, any>, expected: Record<string, any> }
const read = (id: string) => fixture(sharedCases, id) as unknown as Case
const tab = (name: string) => screen.getByRole('tab', { name })
const selectedName = () => screen.getAllByRole('tab').find(element => element.getAttribute('aria-selected') === 'true')!.textContent

// An uncontrolled host that applies close requests, as an End panel would.
function Host({ items, value, activation, onClose }: { items: TabItem[], value?: string, activation?: TabsActivation, onClose?: (id: string) => void }) {
  const [open, setOpen] = React.useState(items)
  return <Tabs activation={activation} defaultValue={value} items={open} label="Open tabs" onClose={id => { onClose?.(id); setOpen(current => current.filter(item => item.id !== id)) }}>panel</Tabs>
}

describe('Tabs shared fixtures', () => {
  it('tabs.roles', () => {
    const { input, expected } = read('tabs.roles')
    render(<Tabs defaultValue={input.value} items={input.items} label={input.label}>Body</Tabs>)
    const list = screen.getByRole('tablist', { name: expected.tablistName })
    const tabs = within(list).getAllByRole('tab')
    expect(tabs.map(element => element.textContent)).toEqual(expected.tabs)
    expect(selectedName()).toBe(expected.selected)
    expect(tabs.map(element => element.tabIndex)).toEqual(expected.tabIndexes)
    const panel = screen.getByRole('tabpanel')
    for (const element of tabs) expect(element).toHaveAttribute('aria-controls', panel.id)
    expect(panel.getAttribute('aria-labelledby') === tab(expected.selected).id).toBe(expected.panelLabelledBySelected)
    expect(panel.tabIndex).toBe(expected.panelTabIndex)
  })

  it('tabs.keyboard-automatic', () => {
    const { input, expected } = read('tabs.keyboard-automatic')
    render(<Tabs defaultValue={input.value} items={input.items} label="Open tabs">Body</Tabs>)
    input.keys.forEach((key: string, index: number) => {
      fireEvent.keyDown(document.activeElement === document.body ? tab('Tasks') : document.activeElement!, { key })
      expect(document.activeElement).toBe(tab(expected.focused[index]))
      expect(selectedName()).toBe(expected.selected[index])
    })
  })

  it('tabs.keyboard-manual', () => {
    const { input, expected } = read('tabs.keyboard-manual')
    render(<Tabs activation={input.activation} defaultValue={input.value} items={input.items} label="Open tabs">Body</Tabs>)
    tab('Tasks').focus()
    input.keys.forEach((key: string, index: number) => {
      fireEvent.keyDown(document.activeElement!, { key })
      expect(document.activeElement).toBe(tab(expected.focused[index]))
      expect(selectedName()).toBe(expected.selectedWhileMoving)
    })
    if (input.thenActivate) fireEvent.click(document.activeElement!)
    expect(selectedName()).toBe(expected.selectedAfterActivate)
  })

  it('tabs.close', () => {
    const { input, expected } = read('tabs.close')
    const closed: string[] = []
    function Controlled() {
      const [open, setOpen] = React.useState<TabItem[]>(input.items)
      const [value, setValue] = React.useState<string>(input.value)
      return <Tabs items={open} label="Open tabs" onClose={id => { closed.push(id); setOpen(current => current.filter(item => item.id !== id)) }} onValueChange={setValue} value={value}>Body</Tabs>
    }
    const { container } = render(<Controlled />)
    const marks = [...container.querySelectorAll('.hl-tabs__close')]
    expect(marks).toHaveLength(expected.marks)
    expect(marks.every(mark => mark.getAttribute('aria-hidden') === 'true')).toBe(expected.marksHidden)
    expect(marks.some(mark => mark.hasAttribute('aria-label'))).toBe(expected.marksNamed)
    const button = screen.getByRole('button', { name: expected.closeButtonName })
    expect(screen.getByRole('tablist').contains(button)).toBe(expected.closeButtonInsideTablist)
    expect(button.tabIndex).toBe(expected.closeButtonTabIndex)
    expect(tab('Meeting')).toHaveAttribute('aria-keyshortcuts', expected.keyshortcuts)
    expect(tab('Tasks')).not.toHaveAttribute('aria-keyshortcuts')
    const selected: string[] = []
    for (const step of input.steps as Array<{ closeButton?: boolean, key?: string, on?: string }>) {
      if (step.closeButton) fireEvent.click(button)
      else fireEvent.keyDown(tab(step.on!), { key: step.key })
      selected.push(selectedName()!)
    }
    expect(closed).toEqual(expected.closed)
    expect(selected).toEqual(expected.selectedAfter)
    expect(container.querySelectorAll('.hl-tabs__close-selected')).toHaveLength(expected.closeButtonsWhenSelectedNotClosable)
  })

  it('tabs.close-selected', () => {
    const { input, expected } = read('tabs.close-selected')
    const changes: string[] = []
    const closed: string[] = []
    function Controlled() {
      const [open, setOpen] = React.useState<TabItem[]>(input.items)
      const [value, setValue] = React.useState<string>(input.value)
      return <Tabs activation={input.activation} items={open} label="Open tabs" onClose={id => { closed.push(id); setOpen(current => current.filter(item => item.id !== id)) }} onValueChange={id => { changes.push(id); setValue(id) }} value={value}>Body</Tabs>
    }
    render(<Controlled />)
    const selected: string[] = []
    const focused: string[] = []
    for (const step of input.steps as Array<{ key: string, on: string }>) {
      fireEvent.keyDown(tab(step.on), { key: step.key })
      selected.push(selectedName()!)
      focused.push(document.activeElement!.textContent!)
    }
    expect(selected).toEqual(expected.selected)
    expect(focused).toEqual(expected.focused)
    expect(changes).toEqual(expected.valueChanges)
    expect(closed).toEqual(expected.closed)
  })

  it('tabs.slots', () => {
    const { input, expected } = read('tabs.slots')
    const { container } = render(<Tabs items={input.items} label="Open tabs" leading={<button type="button">{input.leading}</button>} trailing={<button type="button">{input.trailing}</button>}>Body</Tabs>)
    const strip = container.querySelector('.hl-tabs__strip')!
    const order = [...strip.children].map(child => child.classList.contains('hl-tabs__leading') ? 'leading' : child.classList.contains('hl-tabs__trailing') ? 'trailing' : child.getAttribute('role'))
    expect(order).toEqual(expected.order)
    expect(within(screen.getByRole('tablist')).queryAllByRole('button', { name: /^[+×]$/ })).toHaveLength(expected.slotsInsideTablist)
  })

  it('tabs.controlled', () => {
    const { input, expected } = read('tabs.controlled')
    const onValueChange = vi.fn()
    render(<Tabs items={input.items} label="Open tabs" onValueChange={onValueChange} value={input.value}>Body</Tabs>)
    fireEvent.click(tab(input.items.find((item: TabItem) => item.id === input.click).label))
    expect(onValueChange.mock.calls.map(call => call[0])).toEqual(expected.emitted)
    expect(selectedName()).toBe(expected.selected)
  })

  it('tabs.empty', () => {
    const { input, expected } = read('tabs.empty')
    const { container } = render(<Tabs items={input.items} label="Open tabs" leading={<button type="button">{input.leading}</button>}>Body</Tabs>)
    expect(screen.queryAllByRole('tablist')).toHaveLength(expected.tablists)
    expect(screen.queryAllByRole('tabpanel')).toHaveLength(expected.tabpanels)
    expect(container.querySelectorAll('.hl-tabs__leading')).toHaveLength(expected.leading)
  })

  it('tabs.focus-controlled', () => {
    const { input, expected } = read('tabs.focus-controlled')
    const onValueChange = vi.fn()
    render(<Tabs items={input.items} label="Open tabs" onValueChange={onValueChange} value={input.value}>Body</Tabs>)
    tab('Tasks').focus()
    input.keys.forEach((key: string, index: number) => {
      fireEvent.keyDown(document.activeElement!, { key })
      expect(document.activeElement).toBe(tab(expected.focused[index]))
    })
    expect(selectedName()).toBe(expected.selected)
    expect(onValueChange.mock.calls.map(call => call[0])).toEqual(expected.emitted)
  })

  it('tabs.single-tab', () => {
    const { input, expected } = read('tabs.single-tab')
    const onValueChange = vi.fn()
    render(<Tabs items={input.items} label="Open tabs" onValueChange={onValueChange}>Body</Tabs>)
    tab(expected.focused).focus()
    for (const key of input.keys) {
      fireEvent.keyDown(document.activeElement!, { key })
      expect(document.activeElement).toBe(tab(expected.focused))
    }
    expect(onValueChange.mock.calls).toEqual(expected.emitted)
    expect(screen.getByRole('button', { name: expected.closeButtonName })).toBeInTheDocument()
  })

  it('tabs.projection-equivalence', () => {
    read('tabs.projection-equivalence')
    const { container } = render(<Tabs className="consumer" data-test="x" items={[{ id: 'a', label: 'A' }]} label="Open tabs">Body</Tabs>)
    const root = container.querySelector('.hl-tabs')!
    expect(root).toHaveClass('consumer')
    expect(root).toHaveAttribute('data-test', 'x')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Body')
  })
})
