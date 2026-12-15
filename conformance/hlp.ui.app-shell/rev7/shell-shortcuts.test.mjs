import assert from 'node:assert/strict'
import test from 'node:test'
import { attachShellShortcuts, focusAfterDockClose } from '../../../projections/blazor/ui/hlp.ui.app-shell/rev7/wwwroot/app-shell-rev7.js'

test('Blazor native shortcut bridge handles a declared chord once and releases on disposal', () => {
  const listeners = new Map()
  const root = { dataset: { endDockShortcut: 'true' }, matches: () => true,
    getAttribute: name => slots.get(name) ?? null,
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => { assert.equal(listener, listeners.get(type)); listeners.delete(type) } }
  const slots = new Map([['data-workspace-shortcut-1', 'work'], ['data-workspace-shortcut-2', 'people']])
  const doc = {}
  const button = () => ({ getRootNode: () => doc, closest: () => null })
  const owned = button(), embedded = button(), replacement = button(), nested = { matches: () => true }
  const calls = []
  const bridge = attachShellShortcuts(root, { invokeMethodAsync: (...args) => calls.push(args) }, [owned])
  const toggle = { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }
  const run = (options, handled, target = owned, focus = target, path = [target, root]) => {
    let prevented = 0, stopped = 0
    doc.activeElement = focus
    listeners.get('keydown')({ target, composedPath: () => path, ...options,
      preventDefault: () => prevented++, stopPropagation: () => stopped++ })
    assert.equal(prevented, handled)
    assert.equal(stopped, handled)
  }
  run(toggle, 1)
  run({ key: '2', metaKey: true }, 1)
  slots.set('data-workspace-shortcut-2', 'work') // the queued call keeps the ID from the earlier DOM
  run({ key: '9', ctrlKey: true }, 0)
  run(toggle, 0, owned, owned, [owned, nested, root])
  run(toggle, 0, embedded)
  run(toggle, 0, owned, embedded)
  run(toggle, 0, owned, owned, [embedded, owned, root])
  run({ ...toggle, defaultPrevented: true }, 0)
  run({ ...toggle, repeat: true }, 0)
  run({ ...toggle, isComposing: true }, 0)
  bridge.setControls([replacement])
  run(toggle, 0)
  run(toggle, 1, replacement)
  delete root.dataset.endDockShortcut
  run(toggle, 0, replacement)
  assert.deepEqual(calls, [['RouteShellShortcut', null], ['RouteShellShortcut', 'people'], ['RouteShellShortcut', null]])
  bridge.dispose()
  assert.equal(listeners.has('keydown'), false)
})

test('dock close restores lost focus within the owning frame but preserves other focus', () => {
  const body = {}, calls = []
  const doc = { activeElement: body, body }
  let nodes = []
  const frame = { ownerDocument: doc, querySelectorAll: () => nodes }
  const target = (label, parent, close) => ({
    closest: () => parent, hasAttribute: () => close, focus: options => calls.push([label, options]),
  })
  const main = target('main', frame, false)
  const close = target('close', frame, true)
  const nestedClose = target('nested', {}, true)
  nodes = [main, nestedClose, close]
  focusAfterDockClose(frame)
  nodes = [main, nestedClose]
  focusAfterDockClose(frame)
  doc.activeElement = {}
  focusAfterDockClose(frame)
  assert.deepEqual(calls, [['close', { preventScroll: true }], ['main', { preventScroll: true }]])
})
