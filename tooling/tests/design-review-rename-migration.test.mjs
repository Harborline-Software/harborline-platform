import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, resolve} from 'node:path'
import {migrateRenames} from '../gates/migrate-design-review-surface.mjs'
import {designSurfaceInputs} from '../gates/design-surface-inputs.mjs'
import {recordVerdict, recordsRoot} from '../gates/design-review.mjs'

// The family-rename migration (Shipyard to Harborline) re-bound these approvals to renamed files. This test checks the
// migration: each record is filed under, names and points at its own module, its recorded surface is exactly the reviewed
// surface with the family renamed, and both pins are the commit it was judged against. Whether each record is still current
// is not the migration's business: since PR 622 a record whose module surface has changed reads as expired and is reported,
// never a merge failure, so the expected status per module is a literal here.
const migratedCorpus = {
  // T-1317: the Card Blueprint story changed Card's stories, so its approval now reads as expired until re-reviewed.
  'hlp.ui.card': {component: 'Card', pin: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66', status: 'EXPIRED'},
  'hlp.ui.collapsible': {component: 'Collapsible', pin: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66', status: 'EXPIRED'},
  'hlp.ui.page': {component: 'Page', pin: 'e4c44eca8918b135e2dcd36060a8e8582d336f89', status: 'PASS'},
  'hlp.ui.separator': {component: 'Separator', pin: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66', status: 'PASS'},
  'hlp.ui.table': {component: 'Table', pin: 'cc9eb48ed68c5033ec128cd53c40b1d2786bee66', status: 'PASS'},
  'hlp.ui.tooltip': {component: 'Tooltip', pin: 'e4c44eca8918b135e2dcd36060a8e8582d336f89', status: 'PASS'},
}

test('migrated corpus records keep their module identity, and a changed surface reads as expired', () => {
  const root = resolve(import.meta.dirname, '../..')
  const migrated = readdirSync(recordsRoot)
    .map(name => ({name, record: JSON.parse(readFileSync(resolve(recordsRoot, name), 'utf8'))}))
    .filter(({record}) => record.reference.migration)
  assert.deepEqual(migrated.map(({record}) => record.moduleId).sort(), Object.keys(migratedCorpus))
  for (const {name, record} of migrated) {
    const moduleId = record.moduleId
    const expected = migratedCorpus[moduleId]
    const {migration} = record.reference
    assert.equal(name, `${moduleId}.json`, 'a record is filed under its own module')
    assert.equal(record.reference.source, `gallery/scenarios/${moduleId}.json`)
    assert.equal(migration.reviewedReference.source, `gallery/scenarios/${moduleId}.json`)
    assert.deepEqual([migration.kind, migration.from, migration.to], ['family-rename', 'Shipyard', 'Harborline'])
    assert.equal(migration.judgedAgainst, expected.pin)
    assert.equal(migration.reviewedReference.pin, expected.pin)
    const recorded = Object.keys(record.reference.surface).sort()
    assert.deepEqual(Object.keys(migration.reviewedReference.surface).map(path => path.split('Shipyard').join('Harborline')).sort(), recorded,
      `${moduleId}: the recorded surface is the reviewed surface with the family renamed`)
    for (const path of recorded) {
      assert.ok(!path.includes('Shipyard'), `${moduleId}: ${path} kept the old family name`)
      const base = path.split('/').pop()
      assert.ok(path.includes(`/${moduleId}/`) || base === `${moduleId}.json` || base.startsWith(expected.component),
        `${moduleId}: ${path} belongs to another module`)
    }
    const diagnostic = designSurfaceInputs(root, moduleId)
    if (expected.status === 'PASS') {
      assert.equal(diagnostic.verdict[0], 'PASS', `${moduleId}: ${diagnostic.verdict[1]}`)
      assert.deepEqual(diagnostic.recordedReference.surface, diagnostic.surface)
      assert.equal(diagnostic.recordedReference.revision, diagnostic.revision)
    } else {
      assert.match(diagnostic.verdict[1], /^verdict EXPIRED: /, `${moduleId} reads as expired`)
      // The expiry names the changed files: the module's folder, or its stories (<Component>.stories.*).
      assert.ok(diagnostic.verdict[1].includes(moduleId) || diagnostic.verdict[1].includes(`/${expected.component}.stories.`), 'the expiry names the changed surface')
      assert.notDeepEqual(diagnostic.recordedReference.surface, diagnostic.surface)
    }
  }
})

test('rename migration proves both pins, refuses changed content and is idempotent', t => {
  const platformRoot = mkdtempSync(resolve(tmpdir(), 'design-review-rename-test-'))
  t.after(() => rmSync(platformRoot, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture Reviewer', '-c', 'user.email=fixture@example.invalid',
    ...args], {cwd: platformRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  const put = (file, content) => {
    mkdirSync(dirname(resolve(platformRoot, file)), {recursive: true})
    writeFileSync(resolve(platformRoot, file), content)
  }
  const moduleId = 'hlp.ui.canary'
  const component = `projections/blazor/ui/${moduleId}/AsterCanary.razor`
  const renamed = component.replace('Aster', 'Harborline')
  const css = `specs/modules/ui/${moduleId}/style.css`
  put(component, '@namespace Aster.UI\n<button>Original</button>\n')
  put(css, '.canary { color: red; }\n')
  put(`specs/modules/ui/${moduleId}/scenarios.json`, '{}\n')
  put(`gallery/scenarios/${moduleId}.json`, '{}\n')
  put('gallery/projections/blazor/Stories/Canary.stories.razor', '<AsterCanary />\n')
  put(`projections/react/ui/${moduleId}/src/Canary.tsx`, 'export const Canary = () => <button>Original</button>\n')
  put(`conformance/${moduleId}/fixtures.yaml`, '{}\n')
  git('init', '--quiet')
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'reviewed surface')
  const judgedAgainst = git('rev-parse', 'HEAD')
  const root = resolve(platformRoot, 'docs/evidence/design-review')
  const record = recordVerdict({platformRoot, moduleId, reviewer: 'Fixture Reviewer', verdict: 'approved', root})
  record.reference.pin = judgedAgainst
  const recordPath = resolve(root, `${moduleId}.json`)
  const resetRecord = () => writeFileSync(recordPath, JSON.stringify(record))
  resetRecord()
  renameSync(resolve(platformRoot, component), resolve(platformRoot, renamed))
  put(renamed, '@namespace Harborline.UI\n<button>Original</button>\n')
  put('gallery/projections/blazor/Stories/Canary.stories.razor', '<HarborlineCanary />\n')
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'family rename')
  const pin = git('rev-parse', 'HEAD')
  const run = () => migrateRenames({platformRoot, root, from: 'Aster', to: 'Harborline'})
  const first = run()
  assert.equal(first.migrated, 1)
  assert.equal(first.refused, 0)
  const diagnostic = designSurfaceInputs(platformRoot, moduleId)
  assert.deepEqual(diagnostic.recordedReference.surface, diagnostic.surface)
  assert.equal(diagnostic.verdict[0], 'PASS')
  assert.equal(diagnostic.recordedReference.pin, pin)
  assert.equal(diagnostic.recordedReference.migration.judgedAgainst, judgedAgainst)
  assert.deepEqual(diagnostic.recordedReference.migration.reviewedReference, record.reference)
  const bytes = readFileSync(recordPath, 'utf8')
  assert.equal(run().unchanged, 1)
  assert.equal(readFileSync(recordPath, 'utf8'), bytes)
  resetRecord()
  put(css, '.canary { color: blue; }\n')
  assert.match(run().records[0].reason, /working surface/)
  git('add', '.')
  git('commit', '--quiet', '--no-verify', '-m', 'appearance change')
  assert.match(run().records[0].reason, /content changed beyond the rename.*style.css/)
  assert.equal(readFileSync(recordPath, 'utf8'), JSON.stringify(record), 'refusal must preserve the record bytes')
  record.reference.surface[css] = 'corrupted'
  resetRecord()
  assert.match(run().records[0].reason, /historical pin/)
})
