import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Reproduce the 1,898 power-of-ten neighbours and three 2^53 boundaries.
// RFC Appendix B inputs are kept separately in the fixture.
const fixture = JSON.parse(readFileSync(new URL('./seed-body-digests.json', import.meta.url), 'utf8'))
const existing = new Map(fixture.map(row => [row.name, row]))
const buffer = new ArrayBuffer(8)
const view = new DataView(buffer)
const rows = []
function add(name, bits) {
  view.setBigUint64(0, bits)
  const n = view.getFloat64(0)
  if (!Number.isFinite(n) || bits >> 63n) return
  const canonical = JSON.stringify({ n })
  rows.push({ name, bits: bits.toString(16).padStart(16, '0'), canonical, digest: createHash('sha256').update(canonical).digest('hex') })
}
for (let exponent = -324; exponent <= 308; exponent++) {
  const centre = existing.get(`power-10-${exponent}-neighbour-0`)
  if (!centre) throw new Error(`missing centre: ${exponent}`)
  const bits = BigInt('0x' + centre.bits)
  for (const neighbour of [-1, 0, 1]) {
    if (bits + BigInt(neighbour) >= 0n) add(`power-10-${exponent}-neighbour-${neighbour}`, bits + BigInt(neighbour))
  }
}
for (const n of [9007199254740991, 9007199254740992, 9007199254740994]) {
  view.setFloat64(0, n)
  add(`two-to-53-boundary-${n}`, view.getBigUint64(0))
}
for (const row of rows) {
  const expected = existing.get(row.name)
  if (!expected || ['bits', 'canonical', 'digest'].some(key => expected[key] !== row[key])) throw new Error(`fixture mismatch: ${row.name}`)
}
if (rows.length !== 1901) throw new Error(`expected 1901 generated rows, got ${rows.length}`)
process.stdout.write(`${rows.length} Node JSON.stringify number vectors verified\n`)
