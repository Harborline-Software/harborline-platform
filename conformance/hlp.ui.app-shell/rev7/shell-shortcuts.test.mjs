import assert from 'node:assert/strict'
import test from 'node:test'
import { attachShellShortcuts, focusAfterDockClose } from '../../../projections/blazor/ui/hlp.ui.app-shell/rev7/wwwroot/app-shell-rev7.js'

test('Blazor native shortcut bridge handles a declared chord once and releases on disposal', () => {
  const listeners = new Map()
  const root = { dataset: { endDockShortcut: 'true', workspaceShortcuts: '2' },
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type, listener) => { assert.equal(listener, listeners.get(type)); listeners.delete(type) } }
  const calls = []
  const dispose = attachShellShortcuts(root, { invokeMethodAsync: (...args) => calls.push(args) })
  const target = owner => ({ closest: selector => selector.startsWith('[data-shell-id]') ? owner : null })
  const toggle = { key: 'b', code: 'KeyB', ctrlKey: true, altKey: true }
  const run = (options, expectedHandled) => {
    let prevented = 0, stopped = 0
    listeners.get('keydown')({ target: target(root), ...options, preventDefault: () => prevented++, stopPropagation: () => stopped++ })
    assert.equal(prevented, expectedHandled)
    assert.equal(stopped, expectedHandled)
  }
  run(toggle, 1)
  run({ key: '2', metaKey: true }, 1)
  run({ key: '9', ctrlKey: true }, 0)
  run({ ...toggle, target: target({}) }, 0)
  run({ ...toggle, defaultPrevented: true }, 0)
  run({ ...toggle, repeat: true }, 0)
  run({ ...toggle, isComposing: true }, 0)
  run({ ...toggle, target: { closest: selector => selector.startsWith('[data-shell-id]') ? root : {} } }, 0)
  delete root.dataset.endDockShortcut
  run(toggle, 0)
  assert.deepEqual(calls, [['RouteShellShortcut', -1], ['RouteShellShortcut', 1]])
  dispose()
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
