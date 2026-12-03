import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import test from 'node:test'

const source = readFileSync(new URL('../../gallery/blueprint/blueprint.js', import.meta.url), 'utf8')
  .replace('  function scan() {', '  globalThis.blueprintTest = {renderMeasures, stable};\n  function scan() {')
const document = {documentElement: {}, readyState: 'loading', addEventListener() {}}
const context = {document, window: {}, MutationObserver: class { observe() {} }, Promise, setTimeout, requestAnimationFrame: cb => cb()}
runInNewContext(source, context)
const {renderMeasures, stable} = context.blueprintTest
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
