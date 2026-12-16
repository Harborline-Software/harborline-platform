import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'

test('the catalog pipe receives every token finding from a large JSON report', t => {
  const root = mkdtempSync(join(tmpdir(), 'token-pipe-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const moduleId = 'hlp.ui.pipe'
  const directory = join(root, 'specs/modules/ui', moduleId)
  mkdirSync(directory, {recursive: true})
  const colours = Array.from({length: 8192}, (_, i) => '#' + i.toString(16).padStart(6, '0'))
  writeFileSync(join(directory, 'style.css'), colours.map(value => '.a{color:' + value + '}').join('\n'))

  const scanner = join(import.meta.dirname, '../gates/scan-token-adherence.mjs')
  const output = execFileSync(process.execPath, [scanner, '--platform', root, '--json'], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  })
  const react = colours.map(value => ({kind: 'colour', category: 'direct-literal', value}))
  const expected = {generated: true, moduleCount: 1, sheetCount: 1, modules: [{moduleId, react, blazor: []}]}
  const json = JSON.stringify(expected, null, 2) + '\n'
  assert.ok(Buffer.byteLength(json) > 65536)
  assert.equal(Buffer.byteLength(output), Buffer.byteLength(json))
  assert.equal(output, json)
})
