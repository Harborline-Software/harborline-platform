import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeCatalogueSnapshot, digestCatalogueSnapshot } from '../dist/catalogue-snapshot.js'
const cases = JSON.parse(readFileSync(new URL('../../../../../conformance/hlp.contracts.catalogue-snapshot/closure-v1-digests.json', import.meta.url), 'utf8'))
for (const fixture of cases) {
  test(`T-615 ADR-0212 ADR-0213 closure-v1 ${fixture.name}`, async () => {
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
