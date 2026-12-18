import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeCatalogueSnapshot, digestCatalogueSnapshot, catalogueSnapshotDefinition } from '../dist/catalogue-snapshot.js'
const cases = JSON.parse(readFileSync(new URL('../../../../../conformance/hlp.contracts.catalogue-snapshot/closure-v1-digests.json', import.meta.url), 'utf8'))
for (const fixture of cases) {
  test(`T-615 views-eng-18 ADR-0212 ADR-0213 closure-v1 ${fixture.name}`, async () => {
    const tuples = fixture.tuples.map(([kind, id, version, digest]) => ({ kind, id, version, digest }))
    const kinds = new Set(fixture.kinds)
    if (fixture.refusal) {
      assert.throws(() => encodeCatalogueSnapshot(tuples, kinds), { message: fixture.refusal })
      await assert.rejects(digestCatalogueSnapshot(tuples, kinds), { message: fixture.refusal })
    } else {
      assert.equal(encodeCatalogueSnapshot(tuples, kinds), fixture.canonical)
      assert.equal(await digestCatalogueSnapshot(tuples, kinds), fixture.digest)
    }
  })
}
const bodies = JSON.parse(readFileSync(new URL('../../../../../conformance/hlp.contracts.catalogue-snapshot/seed-body-digests.json', import.meta.url), 'utf8'))
for (const fixture of bodies) {
  test(`T-615 views-eng-18 ADR-0214 Q66 Q67 seed body ${fixture.name}`, async () => {
    const bytes = new ArrayBuffer(8)
    const view = new DataView(bytes)
    if (fixture.bits) view.setBigUint64(0, BigInt('0x' + fixture.bits))
    let body = fixture.rawJson ? JSON.parse(fixture.rawJson) : fixture.bits ? { n: view.getFloat64(0) } : fixture.body
    if (fixture.arrayDepth) { body = 0; for (let i = 0; i < fixture.arrayDepth; i++) body = [body] }
    if (fixture.refusal) { await assert.rejects(catalogueSnapshotDefinition('FormDefinition', 'seed', body, fixture.publishedVersion), { message: fixture.refusal }); return }
    const tuple = await catalogueSnapshotDefinition('FormDefinition', 'seed', body, fixture.publishedVersion)
    assert.equal(tuple.digest, fixture.digest)
    assert.equal(tuple.version, 'seed-sha256:' + fixture.digest)
    assert.equal((await catalogueSnapshotDefinition('FormDefinition', 'seed', body, 'publication-id')).version, 'publication-id')
  })
}
test('T-615 views-eng-18 ADR-0214 Q66 Q67 acceptance5 shared repackaging and changed definition', async () => {
  const cases = JSON.parse(readFileSync(new URL('../../../../../conformance/hlp.contracts.catalogue-snapshot/seed-closure-cases.json', import.meta.url), 'utf8'))
  const results = []
  for (const fixture of cases) {
    const tuple = await catalogueSnapshotDefinition('NavWorkspaceConfig', 'platform.workshop', fixture.body)
    assert.equal(tuple.version, fixture.version)
    assert.equal(tuple.digest, fixture.digest)
    const closure = await digestCatalogueSnapshot([tuple], new Set(['NavWorkspaceConfig']))
    assert.equal(closure, fixture.closure)
    results.push(closure)
  }
  assert.equal(results[0], results[1])
  assert.notEqual(results[0], results[2])
})

import { runInNewContext } from 'node:vm'
test('T-615 sparse arrays are refused before hashing', async () => {
  for (const body of [Array(1), Array(2), [, 1]])
    await assert.rejects(catalogueSnapshotDefinition('FormDefinition', 'seed', body), { message: 'catalogue-snapshot-invalid-body' })
})
test('T-615 accepts cross-realm parsed objects but refuses class instances', async () => {
  const body = runInNewContext(`JSON.parse('{"n":1}')`)
  assert.equal((await catalogueSnapshotDefinition('FormDefinition', 'seed', body)).digest,
    (await catalogueSnapshotDefinition('FormDefinition', 'seed', { n: 1 })).digest)
  await assert.rejects(catalogueSnapshotDefinition('FormDefinition', 'seed', new (class Example { n = 1 })()), { message: 'catalogue-snapshot-invalid-body' })
})

test('T-615 array bodies ignore own map and non-index properties like JSON text', async () => {
  const body = Object.assign([1], { x: 2, map: () => ['forged'] })
  const tuple = await catalogueSnapshotDefinition('FormDefinition', 'seed', body)
  assert.equal(tuple.digest, '080a9ed428559ef602668b4c00f114f1a11c3f6b02a435f0bdc154578e4d7f22')
})
