// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { connect } from '../../projections/blazor/ui/hlp.ui.tabs/wwwroot/tabs.js'

// The Blazor lane's per-key default route, run here because bUnit cannot execute JavaScript: each tab names
// the keys it handles in data-handled-keys, only those keys lose their browser default (Delete and Backspace
// only on a closable tab), and disposing removes the listener.
describe('Tabs Blazor handled keys', () => {
  const press = (target, key) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event.defaultPrevented
  }
  const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Delete', 'Backspace', 'Escape', 'Tab', 'a']

  it('withholds the default for the keys each tab handles, until disposed', () => {
    const list = document.createElement('div')
    const plain = document.createElement('button')
    plain.dataset.handledKeys = 'ArrowLeft ArrowRight Home End'
    const closable = document.createElement('button')
    closable.dataset.handledKeys = 'ArrowLeft ArrowRight Home End Delete Backspace'
    list.append(plain, closable)
    document.body.append(list)
    const connection = connect(list)
    expect(keys.map(key => press(plain, key))).toEqual([true, true, true, true, false, false, false, false, false])
    expect(keys.map(key => press(closable, key))).toEqual([true, true, true, true, true, true, false, false, false])
    connection.dispose()
    expect(press(plain, 'Home')).toBe(false)
  })

  it('leaves a key pressed with Alt, Ctrl or Meta to the browser', () => {
    const list = document.createElement('div')
    const closable = document.createElement('button')
    closable.dataset.handledKeys = 'ArrowLeft ArrowRight Home End Delete Backspace'
    list.append(closable)
    document.body.append(list)
    const connection = connect(list)
    const chord = (key, modifier) => {
      const event = new KeyboardEvent('keydown', { key, [modifier]: true, bubbles: true, cancelable: true })
      closable.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect([chord('ArrowLeft', 'altKey'), chord('ArrowLeft', 'metaKey'), chord('Home', 'ctrlKey'), chord('Backspace', 'ctrlKey')]).toEqual([false, false, false, false])
    connection.dispose()
  })
})

// The Blazor lane's overflow marks and reveal, against the tabs.overflow samples the React lane runs.
describe('Tabs Blazor overflow', () => {
  const fixtures = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures.yaml'), 'utf8'))
  const { input, expected } = fixtures.cases.find(entry => entry.id === 'tabs.overflow')
  const flush = () => new Promise(resolve => setTimeout(resolve))

  function strip(selectedId) {
    const list = document.createElement('div')
    list.className = 'hl-tabs__list'
    for (const item of input.items) {
      const tab = document.createElement('div')
      tab.className = 'hl-tabs__tab'
      tab.dataset.selected = String(item.id === selectedId)
      const trigger = document.createElement('button')
      trigger.textContent = item.label
      tab.append(trigger)
      list.append(tab)
    }
    document.body.replaceChildren(list)
    return list
  }

  function stub(list, values, rects) {
    for (const name of ['scrollWidth', 'clientWidth', 'scrollLeft']) Object.defineProperty(list, name, { configurable: true, get: () => values[name] })
    for (const element of [list, ...list.querySelectorAll('.hl-tabs__tab')]) element.getBoundingClientRect = () => element === list ? rects.list : rects.tab
    list.scrollTo = vi.fn()
  }

  it('marks each side with more tabs beyond it, in either direction', () => {
    const list = strip(input.value)
    const values = { scrollWidth: 0, clientWidth: 0, scrollLeft: 0 }
    stub(list, values, { list: {}, tab: {} })
    const connection = connect(list)
    const overflow = input.samples.map(sample => {
      Object.assign(values, sample)
      document.body.dir = sample.dir
      list.dispatchEvent(new Event('scroll'))
      return [list.hasAttribute('data-overflow-start'), list.hasAttribute('data-overflow-end')]
    })
    connection.dispose()
    expect(overflow).toEqual(expected.overflow)
  })

  it('scrolls the selected or focused tab into view', async () => {
    const scrolled = []
    for (const reveal of input.reveals) {
      const mounted = reveal.via === 'mount'
      const built = strip(mounted ? 'meeting' : input.value)
      stub(built, { scrollWidth: 1000, clientWidth: 400, scrollLeft: reveal.scrollLeft }, mounted ? reveal : { list: {}, tab: {} })
      const connection = connect(built)
      if (!mounted) {
        stub(built, { scrollWidth: 1000, clientWidth: 400, scrollLeft: reveal.scrollLeft }, reveal)
        const tabs = [...built.querySelectorAll('.hl-tabs__tab')]
        if (reveal.via === 'key') tabs[1].querySelector('button').focus()
        else for (const tab of tabs) tab.dataset.selected = String(tab === tabs[2])
      }
      await flush()
      scrolled.push(built.scrollTo.mock.calls.at(-1)?.[0] ?? null)
      connection.dispose()
    }
    expect(scrolled).toEqual(expected.scrolledTo)
  })

  it('reveals the selected tab when new tabs replace the list', async () => {
    const list = strip('tasks')
    stub(list, { scrollWidth: 1000, clientWidth: 400, scrollLeft: 0 }, { list: { left: 0, right: 400 }, tab: { left: 0, right: 100 } })
    const connection = connect(list)
    const fresh = document.createElement('div')
    fresh.className = 'hl-tabs__tab'
    fresh.dataset.selected = 'true'
    fresh.getBoundingClientRect = () => ({ left: 500, right: 600 })
    list.replaceChildren(fresh)
    await flush()
    connection.dispose()
    expect(list.scrollTo.mock.calls.at(-1)?.[0]).toEqual({ left: 200, behavior: 'auto' })
  })
})

// The same marks and reveal on the block axis for a vertical tablist, against the tabs.vertical samples.
describe('Tabs Blazor vertical overflow', () => {
  const fixtures = JSON.parse(readFileSync(resolve(import.meta.dirname, 'fixtures.yaml'), 'utf8'))
  const { input, expected } = fixtures.cases.find(entry => entry.id === 'tabs.vertical')

  function strip(selectedId, values, rects) {
    const list = document.createElement('div')
    list.className = 'hl-tabs__list'
    list.setAttribute('aria-orientation', 'vertical')
    for (const item of input.items) {
      const tab = document.createElement('div')
      tab.className = 'hl-tabs__tab'
      tab.dataset.selected = String(item.id === selectedId)
      tab.getBoundingClientRect = () => rects.tab
      list.append(tab)
    }
    for (const name of ['scrollHeight', 'clientHeight', 'scrollTop']) Object.defineProperty(list, name, { configurable: true, get: () => values[name] })
    list.getBoundingClientRect = () => rects.list
    list.scrollTo = vi.fn()
    document.body.replaceChildren(list)
    return list
  }

  it('marks the top and bottom edges with more tabs beyond them', () => {
    const values = { scrollHeight: 0, clientHeight: 0, scrollTop: 0 }
    const list = strip(input.value, values, { list: {}, tab: {} })
    const connection = connect(list)
    const overflow = input.samples.map(sample => {
      Object.assign(values, sample)
      list.dispatchEvent(new Event('scroll'))
      return [list.hasAttribute('data-overflow-start'), list.hasAttribute('data-overflow-end')]
    })
    connection.dispose()
    expect(overflow).toEqual(expected.overflow)
  })

  it('scrolls the selected tab into view on the block axis', () => {
    const list = strip('meeting', { scrollHeight: 1000, clientHeight: 400, scrollTop: input.reveal.scrollTop }, input.reveal)
    const connection = connect(list)
    connection.dispose()
    expect(list.scrollTo.mock.calls.at(-1)?.[0]).toEqual(expected.scrolledTo)
  })
})
