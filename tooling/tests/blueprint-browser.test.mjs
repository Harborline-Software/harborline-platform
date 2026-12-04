import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../../gallery/blueprint/blueprint.js', import.meta.url), 'utf8')
  .replace('  function scan() {', '  globalThis.blueprintTest = {renderMeasures, stable, specimenCheck, measureOne, comparePeer};\n  function scan() {')
const document = {documentElement: {}, readyState: 'loading', addEventListener() {}}
const context = {document, window: {}, CSS: {escape: value => value}, MutationObserver: class { observe() {} }, Promise, setTimeout, clearTimeout, requestAnimationFrame: cb => cb()}
runInNewContext(source, context)
const {renderMeasures, stable, specimenCheck, measureOne, comparePeer} = context.blueprintTest
const data = {parts: [{id: 'root', name: 'Root', react: 'Root', blazor: 'Root', selector: '.root'}], measure: [{id: 'width', label: 'Width', part: 'root', property: 'width'}]}
const result = () => ({parts: {root: 1}, values: {width: 10}, missingSpecimens: [], unexpectedSpecimens: []})

test('missing measurements, parts and specimens cannot report a match', () => {
  for (const mutate of [r => delete r.values.width, r => {r.parts.root = 0}, r => r.missingSpecimens.push('anatomy'), r => r.unexpectedSpecimens.push('extra')]) {
    for (const side of ['local', 'peer']) {
      const local = result(), peer = result(), attrs = {}
      mutate(side === 'local' ? local : peer)
      const slot = {setAttribute: (key, value) => { attrs[key] = value }}
      const root = {querySelector: selector => selector === '[data-bp-fill="A1:measures"]' ? slot : null}
      renderMeasures(root, data, 'react', local, peer)
      assert.equal(attrs['data-bp-peer'], 'differ')
    }
  }
})

test('measurement exceptions reject instead of leaving the plate pending', async () => {
  const root = {querySelector: () => ({querySelectorAll: () => { throw new Error('bad selector') }})}
  await assert.rejects(Promise.race([stable(root, data), new Promise((_, reject) => setTimeout(() => reject(new Error('timed out')), 100))]), /bad selector/)
})


test('duplicate specimens are reported as unexpected', () => {
  const root = {querySelectorAll: () => ['states/default', 'states/default'].map(id => ({getAttribute: () => id}))}
  const check = specimenCheck(root, {specimens: {states: [{id: 'default'}]}}, 'A3')
  assert.equal(JSON.stringify(check), '{"missingSpecimens":[],"unexpectedSpecimens":["states/default"]}')
})

test('unresolved computed lengths are unavailable but zero pixels is valid', () => {
  const element = {getBoundingClientRect: () => ({left: 0, right: 0, top: 0, bottom: 0, height: 0})}
  context.getComputedStyle = () => ({getPropertyValue: () => 'normal', borderTopWidth: '0px', borderLeftWidth: '0px'})
  assert.equal(measureOne({property: 'line-height'}, element, null), null)
  context.getComputedStyle = () => ({getPropertyValue: () => '0px', borderTopWidth: '0px', borderLeftWidth: '0px'})
  assert.equal(measureOne({property: 'line-height'}, element, null).value, 0)
})


test('peer comparison ignores malformed and unrelated replies', () => {
  let receive
  const attrs = {}, frame = {style: {}, setAttribute() {}, remove() {}}
  document.createElement = () => frame
  document.body = {appendChild() {}}
  context.window = {top: {location: {href: 'http://localhost:6106/?blueprintPeer=http://localhost:6107'}}, addEventListener: (_, cb) => {receive = cb}, removeEventListener() {}}
  context.URL = URL
  context.location = {port: '6106', protocol: 'http:', hostname: 'localhost'}
  const slot = {setAttribute: (key, value) => {attrs[key] = value}}
  const root = {querySelector: selector => selector === '[data-bp-fill="A1:measures"]' ? slot : null}
  context.setTimeout = () => 0
  context.crypto = {getRandomValues: () => [0, 0, 0, 1]}
  comparePeer(root, {...data, moduleId: 'example', storyPrefix: {blazor: 'example--'}}, 'react', result())
  for (const invalid of [undefined, {...result(), values: {width: NaN}}, {...result(), parts: []}, {...result(), unexpectedSpecimens: [42]}]) {
    receive({origin: 'http://localhost:6107', data: {type: 'harborline-blueprint-measurements', moduleId: 'example', token: '00000000000000000000000000000001', result: invalid}})
    assert.equal(attrs['data-bp-peer'], undefined)
  }
  receive({origin: 'http://localhost:6107', data: {type: 'harborline-blueprint-measurements', moduleId: 'example', token: '00000000000000000000000000000001', result: result()}})
  assert.equal(attrs['data-bp-peer'], 'match')
})

test('peer replies settle only the comparison that created the peer', () => {
  const listeners = [], frames = [], attributes = [{}, {}]
  document.createElement = () => { const frame = {style: {}, setAttribute() {}, remove() {}}; frames.push(frame); return frame }
  document.body = {appendChild() {}}
  context.window = {top: {location: {href: 'http://localhost:6106/?blueprintPeer=http://localhost:6107'}}, addEventListener: (_, cb) => listeners.push(cb), removeEventListener() {}}
  context.URL = URL
  context.location = {port: '6106', protocol: 'http:', hostname: 'localhost'}
  context.crypto = {getRandomValues: (() => {let id = 0; return () => [0, 0, 0, ++id]})()}
  context.setTimeout = () => 0
  for (const attrs of attributes) {
    const slot = {setAttribute: (key, value) => {attrs[key] = value}}
    const root = {querySelector: selector => selector === '[data-bp-fill="A1:measures"]' ? slot : null}
    comparePeer(root, {...data, moduleId: 'example', storyPrefix: {blazor: 'example--'}}, 'react', result())
  }
  const event = {origin: 'http://localhost:6107', data: {type: 'harborline-blueprint-measurements', moduleId: 'example', token: '00000000000000000000000000000001', result: result()}}
  for (const listener of listeners) listener(event)
  assert.equal(attributes[0]['data-bp-peer'], 'match')
  assert.equal(attributes[1]['data-bp-peer'], undefined)
})
