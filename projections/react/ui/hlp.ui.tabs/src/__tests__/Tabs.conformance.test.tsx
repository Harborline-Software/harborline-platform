import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as React from 'react'
import { describe, expect, it, vi } from 'vitest'

import { Tabs, type TabItem, type TabsActivation } from '../Tabs'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.tabs/fixtures.yaml),
// which the component never reads.
type Case = { input: Record<string, any>, expected: Record<string, any> }
const read = (id: string) => fixture(sharedCases, id) as unknown as Case
const tab = (name: string) => screen.getByRole('tab', { name })
const icon = (name?: string) => name ? <svg data-icon={name} /> : undefined
const itemsOf = (items: Array<Record<string, any>>): TabItem[] => items.map(item => ({ ...item, icon: icon(item.icon), trailingIcon: icon(item.trailingIcon) }) as TabItem)
// The declarations of a top-level rule, read from the stylesheet as written.
const stylesheet = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
const declarations = (selector: string) => stylesheet.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
const flush = () => act(() => new Promise(resolve => setTimeout(resolve)))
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
    expect(marks.map(mark => mark.getAttribute('aria-label'))).toEqual(['Close Pilot', 'Close Meeting'])
    expect(marks.every(mark => !screen.getByRole('tablist').contains(mark))).toBe(true)
    const button = screen.getByRole('button', { name: expected.closeButtonName })
    expect(button).toHaveAccessibleName(expected.closeButtonName)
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
    const order = [...strip.children].map(child => child.classList.contains('hl-tabs__leading') ? 'leading' : child.classList.contains('hl-tabs__closes') ? 'closes' : child.classList.contains('hl-tabs__trailing') ? 'trailing' : child.getAttribute('role'))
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
    expect(screen.getAllByRole('button', { name: expected.closeButtonName })).toHaveLength(1)
  })

  it('tabs.trailing-icon', () => {
    const { input, expected } = read('tabs.trailing-icon')
    render(<Tabs defaultValue={input.value} items={itemsOf(input.items)} label="Open tabs">Body</Tabs>)
    for (const [name, parts] of Object.entries(expected.parts)) expect([...tab(name).children].map(child => child.className)).toEqual(parts)
    expect([...document.querySelectorAll('.hl-tabs__icon')].every(element => element.getAttribute('aria-hidden') === 'true')).toBe(expected.iconsHidden)
    expect(screen.getAllByRole('tab').map(element => element.textContent)).toEqual(expected.names)
    for (const name of expected.names) expect(tab(name)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: expected.closeButtonName })).toHaveLength(1)
  })

  it('tabs.shrink', () => {
    const { input, expected } = read('tabs.shrink')
    const { container } = render(<Tabs items={input.items} label="Open tabs">Body</Tabs>)
    for (const name of expected.names) expect(tab(name)).toBeInTheDocument()
    expect(container.querySelectorAll('.hl-tabs__tab [title]:not(.hl-tabs__close), [role=tab][title]')).toHaveLength(expected.titles)
    for (const [selector, lines] of Object.entries(expected.rules as Record<string, string[]>)) for (const line of lines) expect(declarations(selector)).toContain(line)
  })

  it('tabs.overflow', async () => {
    const { input, expected } = read('tabs.overflow')
    const metric = (name: 'scrollWidth' | 'clientWidth' | 'scrollLeft', value: () => number) => vi.spyOn(Element.prototype, name, 'get').mockImplementation(value)
    let sample: Record<string, any> = { scrollWidth: 0, clientWidth: 0, scrollLeft: 0 }
    for (const name of ['scrollWidth', 'clientWidth', 'scrollLeft'] as const) metric(name, () => sample[name])
    let reveal: Record<string, any> = { list: {}, tab: {} }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return (this.classList.contains('hl-tabs__list') ? reveal.list : reveal.tab) as DOMRect })
    const scrollTo = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, value: scrollTo })
    try {
      const { container, unmount } = render(<Tabs items={input.items} label="Open tabs" leading={<button type="button">{input.leading}</button>} trailing={<button type="button">{input.trailing}</button>}>Body</Tabs>)
      const list = screen.getByRole('tablist')
      expect(list.querySelectorAll('.hl-tabs__leading, .hl-tabs__trailing')).toHaveLength(expected.slotsInsideScroller)
      expect(container.querySelector('.hl-tabs__strip')!.contains(list)).toBe(true)
      const overflow = input.samples.map((next: Record<string, any>) => {
        sample = next
        list.parentElement!.setAttribute('dir', next.dir)
        fireEvent.scroll(list)
        return [list.hasAttribute('data-overflow-start'), list.hasAttribute('data-overflow-end')]
      })
      expect(overflow).toEqual(expected.overflow)
      unmount()
      const scrolled: unknown[] = []
      for (const next of input.reveals as Array<Record<string, any>>) {
        scrollTo.mockClear()
        sample = { scrollWidth: 1000, clientWidth: 400, scrollLeft: next.scrollLeft }
        reveal = next
        const view = render(<Tabs activation={input.activation} defaultValue={next.via === 'mount' ? 'meeting' : input.value} items={input.items} label="Open tabs">Body</Tabs>)
        if (next.via !== 'mount') {
          reveal = { list: {}, tab: {} }
          await flush()
          scrollTo.mockClear()
          reveal = next
          if (next.via === 'key') fireEvent.keyDown(tab('Tasks'), { key: next.key })
          else fireEvent.click(tab('Meeting'))
        }
        await flush()
        scrolled.push(scrollTo.mock.calls.at(-1)?.[0] ?? null)
        view.unmount()
      }
      expect(scrolled).toEqual(expected.scrolledTo)
    } finally {
      vi.restoreAllMocks()
      delete (Element.prototype as Partial<Element>).scrollTo
    }
    for (const [selector, lines] of Object.entries(expected.rules as Record<string, string[]>)) for (const line of lines) expect(declarations(selector)).toContain(line)
  })

  it('tabs.vertical', async () => {
    const { input, expected } = read('tabs.vertical')
    const horizontal = render(<Tabs items={input.items} label="Open tabs">Body</Tabs>)
    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe(expected.horizontalAriaOrientation)
    horizontal.unmount()
    let sample: Record<string, any> = { scrollHeight: 0, clientHeight: 0, scrollTop: 0 }
    for (const name of ['scrollHeight', 'clientHeight', 'scrollTop'] as const) vi.spyOn(Element.prototype, name, 'get').mockImplementation(() => sample[name])
    let reveal: Record<string, any> = { list: {}, tab: {} }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) { return (this.classList.contains('hl-tabs__list') ? reveal.list : reveal.tab) as DOMRect })
    const scrollTo = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollTo', { configurable: true, value: scrollTo })
    try {
      const { container, unmount } = render(<Tabs defaultValue={input.value} items={input.items} label="Open tabs" leading={<button type="button">{input.leading}</button>} orientation={input.orientation} trailing={<button type="button">{input.trailing}</button>}>Body</Tabs>)
      const list = screen.getByRole('tablist')
      expect(list).toHaveAttribute('aria-orientation', expected.ariaOrientation)
      expect(container.querySelector('.hl-tabs')).toHaveAttribute('data-orientation', expected.dataOrientation)
      expect(screen.getAllByRole('tab').map(element => element.getAttribute('data-handled-keys'))).toEqual(expected.handledKeys)
      const strip = container.querySelector('.hl-tabs__strip')!
      expect([...strip.children].map(child => child.classList.contains('hl-tabs__leading') ? 'leading' : child.classList.contains('hl-tabs__closes') ? 'closes' : child.classList.contains('hl-tabs__trailing') ? 'trailing' : child.getAttribute('role'))).toEqual(expected.order)
      tab('Tasks').focus()
      const focused: string[] = []
      const selected: string[] = []
      for (const key of input.keys) {
        fireEvent.keyDown(document.activeElement!, { key })
        focused.push(document.activeElement!.textContent!)
        selected.push(selectedName()!)
      }
      expect(focused).toEqual(expected.focused)
      expect(selected).toEqual(expected.selected)
      expect(input.samples.map((next: Record<string, any>) => {
        sample = next
        fireEvent.scroll(list)
        return [list.hasAttribute('data-overflow-start'), list.hasAttribute('data-overflow-end')]
      })).toEqual(expected.overflow)
      unmount()
      scrollTo.mockClear()
      sample = { scrollHeight: 1000, clientHeight: 400, scrollTop: input.reveal.scrollTop }
      reveal = input.reveal
      render(<Tabs defaultValue="meeting" items={input.items} label="Open tabs" orientation={input.orientation}>Body</Tabs>)
      await flush()
      expect(scrollTo.mock.calls.at(-1)?.[0]).toEqual(expected.scrolledTo)
    } finally {
      vi.restoreAllMocks()
      delete (Element.prototype as Partial<Element>).scrollTo
    }
    for (const [selector, lines] of Object.entries(expected.rules as Record<string, string[]>)) for (const line of lines) expect(declarations(selector)).toContain(line)
  })

  // Interface and spec stylesheet define semantics and class hooks; the prototype supplies strip content.
  it('matches the shared literal strip markup', () => {
    const { container } = render(<Tabs items={[{ id: 'tasks', label: 'Tasks' }, { id: 'pilot', label: 'Pilot', closable: true }]} label="Open tabs" leading={<button type="button">+</button>} trailing={<button type="button">×</button>}>Body</Tabs>)
    const root = container.querySelector('.hl-tabs')!
    const panel = screen.getByRole('tabpanel')
    const tabs = screen.getAllByRole('tab')
    expect(panel.id).toMatch(/^.+-panel$/)
    expect(tabs.map(tab => tab.id).every(Boolean)).toBe(true)
    expect(new Set([panel.id, ...tabs.map(tab => tab.id)]).size).toBe(3)
    for (const tab of tabs) expect(tab.getAttribute('aria-controls')).toBe(panel.id)
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0].id)
    const ids = new Map([[panel.id, 'PANEL'], [tabs[0].id, 'TAB-1'], [tabs[1].id, 'TAB-2']])
    const expected = document.createElement('div')
    expected.innerHTML = readFileSync(resolve(process.cwd(), '../../../../specs/modules/ui/hlp.ui.tabs/strip-markup.html'), 'utf8').trim()
    const shape = (element: Element): unknown => {
      const copy = element.cloneNode(false) as HTMLElement
      for (const prop of element.classList.contains('hl-tabs__closes') ? ['left', 'top', 'width', 'height'] : element.classList.contains('hl-tabs__close') ? ['left', 'top'] : []) copy.style.removeProperty(prop)
      if (!copy.getAttribute('style')?.trim()) copy.removeAttribute('style')
      const attributes = [...copy.attributes].filter(a => !['data-handled-keys', 'data-tab-index', 'title'].includes(a.name)).map(a => [a.name.toLowerCase(), ['id', 'aria-controls', 'aria-labelledby'].includes(a.name) ? ids.get(a.value) ?? a.value : a.value]).sort(([a], [b]) => a!.localeCompare(b!))
      return { tag: element.tagName.toLowerCase(), attributes, children: element.classList.contains('hl-tabs__close') ? [] : [...element.childNodes].map(node => node.nodeType === Node.ELEMENT_NODE ? shape(node as Element) : node.textContent) }
    }
    expect(shape(root)).toEqual(shape(expected.firstElementChild!))
    // Geometry removal must preserve unrelated inline declarations.
    const probe = document.createElement('div')
    probe.className = 'hl-tabs__closes'
    probe.setAttribute('style', 'left: 1px; color: red')
    expect(JSON.stringify(shape(probe))).toContain('color: red;')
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
