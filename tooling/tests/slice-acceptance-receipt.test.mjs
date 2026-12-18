// Oracles: control T-1358/hosted-acceptance-receipt acceptance items 7, 11-14, 18, 22, 23, 26, 27, 30 and 33-37, and
// the GitHub REST shapes that record cites (workflow runs, run attempts, jobs per attempt, artifacts with `digest`,
// contents). Every expected value below is a literal or a fixture written here: the receipt, the API documents, the
// SHA256SUMS text (sha256sum's own format) and the predicate are authored independently of the module under test,
// and the workflow texts are read from the files themselves. Production validates, observes and verifies.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync, spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import * as slice from '../gates/slice-acceptance-receipt.mjs'

const REPO = 'Harborline-Software/harborline-platform'
const TYPE = 'https://harborline.software/attestations/slice-acceptance/v1'
const CALLER = '.github/workflows/slice-acceptance.yml'
const RUN_FILE = '.github/workflows/slice-acceptance-run.yml'
const CANDIDATE = 'c'.repeat(40), TREE = 'd'.repeat(40), HARNESS = 'e'.repeat(40), LANDING = 'f'.repeat(40)
const DISPATCH = '1'.repeat(40), MERGE = '2'.repeat(40), BASE = '3'.repeat(40), SIGNER = '4'.repeat(40), BLOB = '5'.repeat(40)
const DOTNET_TEST = 'dotnet:Harborline.Foo.Tests.BarTests.Refuses_unknown_kind'
const VITEST_TEST = 'vitest:gallery/tests/slice.spec.ts::slice > skips without control'
const MUTANT = 'packages/foo/src/Gate.cs:12:Equality mutation'
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const clone = value => structuredClone(value)
const KEYS = ['DOTNET_ROOT', 'HOME', 'NUGET_PACKAGES', 'PATH', 'TMPDIR']
const LAUNCH = {DOTNET_ROOT: '/usr/share/dotnet', HOME: '/home/runner', NUGET_PACKAGES: '/tmp/r/nuget', PATH: '/usr/bin:/bin', TMPDIR: '/tmp/r/tmp'}

// The gate's steps without the ledger, as gate-contract.mjs lists them at 16a3e783 in its full (not headless) mode. A
// literal: the validator reads gate-contract.mjs, so the tests must not.
const GATE_STEPS = ['root-clean-install', 'npm-clean-install', 'forms-contracts-clean-install',
  'rule-runtime-clean-install', 'rule-authoring-clean-install', 'copilot-contracts-clean-install', 'dotnet-restore',
  'generation-smoke', 'ui-spec-authority', 'catalog-preflight', 'tooling-selftests', 'sibling-package-origins',
  'prop-vocabulary', 'ui-gate-model', 'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers',
  'gallery-gate', 'release-receipt', 'catalog-final']
const stepIn = (r, id) => r.gate.steps.find(step => step.id === id)

// The artifact's member files, as an independent fixture.
function artifactFiles() {
  return new Map([
    ['gate/phase4.json', Buffer.from('{"status":"PASS_WITHOUT_DEPENDENCY_LEDGER"}\n')],
    ['mutation/0-1.json', Buffer.from('{"files":{}}\n')],
    ['results/0/dotnet-1/run.trx', Buffer.from('<TestRun/>\n')],
    ['results/0/vitest-1.xml', Buffer.from('<testsuites/>\n')],
  ])
}

function receiptFor(files) {
  return {
    schemaVersion: 1, kind: 'slice-acceptance', repository: REPO,
    run: {id: 4242, attempt: 2, event: 'workflow_dispatch', ref: 'refs/heads/main', actor: 'octo', sha: DISPATCH,
      workflowRef: `${REPO}/${CALLER}@refs/heads/main`},
    harness: {repository: REPO, revision: HARNESS, landingCommit: LANDING},
    candidate: {commit: CANDIDATE, tree: TREE},
    inputs: {candidate: CANDIDATE, slices: [{id: 'T-1/one', merge: MERGE, base: BASE, tests: [DOTNET_TEST, VITEST_TEST], mutants: [MUTANT]}]},
    launch: {environmentKeys: [...KEYS], environment: {...LAUNCH}, command: ['/usr/bin/env', '-i', 'DOTNET_ROOT=/usr/share/dotnet',
      'HOME=/home/runner', 'NUGET_PACKAGES=/tmp/r/nuget', 'PATH=/usr/bin:/bin', 'TMPDIR=/tmp/r/tmp', '/usr/bin/node',
      'tooling/run-phase-4-gate.mjs', '--without-dependency-ledger']},
    licencePreflight: {checked: 3, missing: []},
    gate: {status: 'PASS_WITHOUT_DEPENDENCY_LEDGER', exitCode: 0, testedTree: TREE, report: 'gate/phase4.json',
      steps: GATE_STEPS.map(id => ({id, passed: true}))},
    slices: [{id: 'T-1/one', merge: MERGE, base: BASE, commitTested: CANDIDATE,
      tests: [
        {id: DOTNET_TEST, status: 'passed', entries: [{file: 'results/0/dotnet-1/run.trx', name: 'Harborline.Foo.Tests.BarTests.Refuses_unknown_kind', outcome: 'passed'}]},
        {id: VITEST_TEST, status: 'not-run', entries: [{file: 'results/0/vitest-1.xml', name: 'slice > skips without control', outcome: 'skipped'}]},
      ],
      mutants: [{id: MUTANT, status: 'Killed', killedBy: ['Harborline.Foo.Tests.BarTests.Refuses_unknown_kind'], report: 'mutation/0-1.json'}],
      provenance: {base: BASE, merge: MERGE, paths: ['packages/foo/src/Gate.cs'], exitCode: 0, output: '0 record(s) read, 0 stale hash(es)\n',
        command: ['/usr/bin/node', 'tooling/refresh-provenance-hashes.mjs', '--changed-from', BASE, '--check']}}],
    notCovered: [
      {scope: 'gate-step', name: 'dependency-ledger', reason: 'left to the main-side ledger job'},
      ...GATE_STEPS.map(name => ({scope: 'gate-step-tests', name, reason: 'no result files'})),
      {scope: 'test', slice: 'T-1/one', name: VITEST_TEST, reason: 'skipped: needs a Control checkout'},
    ],
    files: [...files].map(([path, bytes]) => ({path, sha256: hash(bytes)})),
  }
}
const goodReceipt = () => receiptFor(artifactFiles())

test('a complete receipt that lists what did not run is accepted', () => {
  const receipt = goodReceipt()
  assert.equal(slice.validateReceipt(receipt), receipt)
})

// Item 27: no receipt can read as covering a step, test or mutant that did not run or that skipped.
for (const [name, mutate] of [
  ['records a dependency-ledger result', r => { r.gate.steps.push({id: 'dependency-ledger', passed: true}) }],
  ['omits the dependency-ledger absence', r => { r.notCovered.shift() }],
  ['claims the full gate', r => { r.gate.status = 'PASS' }],
  ['claims a skipped test passed', r => { r.slices[0].tests[1].status = 'passed'; r.notCovered.pop() }],
  ['claims a test with no result entry passed', r => { r.slices[0].tests[0].entries = [] }],
  ['hides a not-run test', r => { r.notCovered.pop() }],
  ['lists a passed test as not covered', r => { r.notCovered.push({scope: 'test', slice: 'T-1/one', name: DOTNET_TEST, reason: 'x'}) }],
  ['hides a failed gate step', r => { stepIn(r, 'build').passed = false }],
  ['drops a gate step per-test row', r => { r.notCovered.splice(1, 1) }],
  ['hides a mutant that did not run', r => { r.slices[0].mutants[0] = {id: MUTANT, status: 'NoCoverage', killedBy: [], report: 'mutation/0-1.json'} }],
  ['lists an unrequested test', r => { r.notCovered.push({scope: 'test', slice: 'T-1/one', name: 'dotnet:A.B.C', reason: 'x'}) }],
  ['gives a not-covered row no reason', r => { r.notCovered[0].reason = '' }],
  ['names killing tests for a survivor', r => { r.slices[0].mutants[0].status = 'Survived' }],
]) test(`a receipt that ${name} is refused`, () => {
  const receipt = goodReceipt()
  mutate(receipt)
  assert.throws(() => slice.validateReceipt(receipt), /slice acceptance:/)
})

// Items 2, 3, 5, 11 and 13.
for (const [name, mutate] of [
  ['tested another tree', r => { r.gate.testedTree = 'a'.repeat(40) }],
  ['ran under a sixth key', r => { r.launch.environment.HARBORLINE_CONTROL_REPO = '/c'; r.launch.environmentKeys = [...KEYS, 'HARBORLINE_CONTROL_REPO'] }],
  ['passed an extra assignment', r => { r.launch.command.splice(7, 0, 'HARBORLINE_GATE_ROOT=/x') }],
  ['launched without env -i', r => { r.launch.command[1] = '-u' }],
  ['launched without the switch', r => { r.launch.command.pop() }],
  ['recorded values other than those launched', r => { r.launch.environment.HOME = '/root' }],
  ['missed licence metadata', r => { r.licencePreflight.missing = ['Foo 1.0.0'] }],
  ['checked provenance against another base', r => { r.slices[0].provenance.command[3] = MERGE }],
  ['ran from another branch', r => { r.run.ref = 'refs/heads/feature' }],
  ['ran from another event', r => { r.run.event = 'push' }],
  ['ran another caller', r => { r.run.workflowRef = `${REPO}/.github/workflows/other.yml@refs/heads/main` }],
  ['named a merge as the commit tested', r => { r.slices[0].commitTested = MERGE }],
  ['ran tests other than requested', r => { r.slices[0].tests.reverse() }],
  ['omits the gate report from its census', r => { r.files = r.files.filter(file => file.path !== 'gate/phase4.json') }],
  ['lists a path outside the artifact', r => { r.files.push({path: '../x', sha256: 'a'.repeat(64)}) }],
]) test(`a receipt that ${name} is refused`, () => {
  const receipt = goodReceipt()
  mutate(receipt)
  assert.throws(() => slice.validateReceipt(receipt), /slice acceptance:/)
})

// A pass is a pass: exit zero, every recorded step passed, and no gate step but the ledger listed as not covered.
for (const [name, mutate, message] of [
  ['claims a pass with a nonzero exit', r => { r.gate.exitCode = 1 }, /a gate pass needs exit 0/],
  ['claims a pass with a failed step it lists', r => { stepIn(r, 'build').passed = false
    r.notCovered.push({scope: 'gate-step', name: 'build', reason: 'did not pass (exit 1)'}) }, /a gate pass needs exit 0 and every recorded step passed/],
  ['claims a pass with no steps', r => { r.gate.steps = []; r.notCovered = r.notCovered.filter(row => row.scope !== 'gate-step-tests') }, /a gate pass needs exit 0/],
  ['claims a pass and lists an unreached step', r => { r.notCovered.push({scope: 'gate-step', name: 'native-tests', reason: 'not reached'}) }, /a gate pass lists a gate step as not covered/],
]) test(`a receipt that ${name} is refused`, () => {
  const receipt = goodReceipt()
  mutate(receipt)
  assert.throws(() => slice.validateReceipt(receipt), message)
})

test('a failed gate that lists its failed and unreached steps is accepted', () => {
  const receipt = goodReceipt()
  const reached = GATE_STEPS.slice(0, GATE_STEPS.indexOf('build') + 1)
  receipt.gate.status = 'FAIL'
  receipt.gate.exitCode = 1
  receipt.gate.steps = reached.map(id => ({id, passed: id !== 'build'}))
  receipt.notCovered = receipt.notCovered.filter(row => row.scope !== 'gate-step-tests' || reached.includes(row.name))
  receipt.notCovered.push({scope: 'gate-step', name: 'build', reason: 'did not pass (exit 1)'},
    ...GATE_STEPS.slice(reached.length).map(name => ({scope: 'gate-step', name, reason: 'not reached'})))
  assert.equal(slice.validateReceipt(receipt), receipt)
  const hidden = structuredClone(receipt)
  hidden.notCovered = hidden.notCovered.filter(row => row.name !== 'catalog-final')
  assert.throws(() => slice.validateReceipt(hidden), /gate step catalog-final is neither recorded nor listed as not covered/)
})

// The step set: every recorded step is a gate step, once. A pass holds all of them, the steps that are not browser
// steps in the gate's order. Only a browser step's position is free.
const TWO_STEP_PASS = r => { r.gate.steps = [{id: 'root-clean-install', passed: true}, {id: 'build', passed: true}]
  r.notCovered = r.notCovered.filter(row => row.scope !== 'gate-step-tests' || ['root-clean-install', 'build'].includes(row.name)) }
for (const [name, mutate, message] of [
  ['claims a pass with two steps', TWO_STEP_PASS, /a gate pass does not hold every gate step/],
  ['claims a pass without the browser step', r => { r.gate.steps = r.gate.steps.filter(step => step.id !== 'gallery-gate')
    r.notCovered = r.notCovered.filter(row => row.name !== 'gallery-gate') }, /a gate pass does not hold every gate step/],
  ['claims a pass with its steps out of order', r => { const [a, b] = [r.gate.steps.indexOf(stepIn(r, 'build')), r.gate.steps.indexOf(stepIn(r, 'native-tests'))]
    ;[r.gate.steps[a], r.gate.steps[b]] = [r.gate.steps[b], r.gate.steps[a]] }, /a gate pass holds its steps out of order/],
  ['records an unknown step', r => { r.gate.steps.push({id: 'extra-step', passed: true})
    r.notCovered.push({scope: 'gate-step-tests', name: 'extra-step', reason: 'no result files'}) }, /the gate records an unknown or repeated step/],
  ['records a step twice', r => { r.gate.steps.push({id: 'build', passed: true}) }, /the gate records an unknown or repeated step/],
  ['fails with an unknown step', r => { r.gate.status = 'FAIL'; r.gate.exitCode = 1; r.gate.steps.push({id: 'extra-step', passed: false})
    r.notCovered.push({scope: 'gate-step', name: 'extra-step', reason: 'x'}, {scope: 'gate-step-tests', name: 'extra-step', reason: 'x'}) },
  /the gate records an unknown or repeated step/],
]) test(`a receipt that ${name} is refused`, () => {
  const receipt = goodReceipt()
  mutate(receipt)
  assert.throws(() => slice.validateReceipt(receipt), message)
})

test('a pass may hold the browser step anywhere', () => {
  const receipt = goodReceipt()
  const browser = stepIn(receipt, 'gallery-gate')
  receipt.gate.steps = [browser, ...receipt.gate.steps.filter(step => step !== browser)]
  assert.equal(slice.validateReceipt(receipt), receipt)
})

// gate-contract.mjs reads HARBORLINE_GATE_HEADLESS once, at import. A child process fixes the mode, and the step set
// and order the validator asks for must be the same in both.
test('the validator asks for the same step set in every mode of the gate contract', () => {
  const twoStep = goodReceipt()
  TWO_STEP_PASS(twoStep)
  const cases = [goodReceipt(), twoStep]
  const script = `const slice = await import(${JSON.stringify(new URL('../gates/slice-acceptance-receipt.mjs', import.meta.url).href)})
const cases = JSON.parse(process.env.RECEIPT_CASES)
process.stdout.write('\\n' + JSON.stringify(cases.map(receipt => { try { slice.validateReceipt(receipt); return 'accepted' } catch (error) { return error.message } })))`
  const outcomes = mode => {
    const env = {...process.env, RECEIPT_CASES: JSON.stringify(cases)}
    delete env.HARBORLINE_GATE_HEADLESS
    if (mode !== undefined) env.HARBORLINE_GATE_HEADLESS = mode
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {env, encoding: 'utf8'}).split('\n').at(-1))
  }
  for (const mode of [undefined, '1']) {
    const [full, short] = outcomes(mode)
    assert.equal(full, 'accepted', `HARBORLINE_GATE_HEADLESS=${mode}`)
    assert.match(short, /a gate pass does not hold every gate step/, `HARBORLINE_GATE_HEADLESS=${mode}`)
  }
})

// Named evidence exists: each result file and mutation report a receipt names is one of its census files.
for (const [name, mutate, message] of [
  ['names a test result file it does not hold', r => { r.slices[0].tests[0].entries[0].file = 'results/0/dotnet-9/run.trx' }, /name a file the receipt does not hold/],
  ['drops a named result file from its census', r => { r.files = r.files.filter(file => file.path !== 'results/0/vitest-1.xml') }, /name a file the receipt does not hold/],
  ['names a mutation report it does not hold', r => { r.slices[0].mutants[0].report = 'mutation/9-9.json' }, /names a report the receipt does not hold/],
  ['names no report for a mutant that ran', r => { r.slices[0].mutants[0].report = null }, /a mutant that ran must name its report/],
]) test(`a receipt that ${name} is refused`, () => {
  const receipt = goodReceipt()
  mutate(receipt)
  assert.throws(() => slice.validateReceipt(receipt), message)
})

test('a mutant that did not run may name no report', () => {
  const receipt = goodReceipt()
  receipt.slices[0].mutants[0] = {id: MUTANT, status: 'NotRun', killedBy: [], report: null}
  receipt.notCovered.push({scope: 'mutant', slice: 'T-1/one', name: MUTANT, reason: 'dotnet tool restore exited 1'})
  assert.equal(slice.validateReceipt(receipt), receipt)
})

// Item 12: inputs are checked for form, then used as data.
const SLICES = [{id: 'T-1/one', merge: MERGE, base: BASE, tests: [DOTNET_TEST], mutants: [MUTANT]}]
test('well-formed inputs are accepted unchanged', () => {
  assert.deepEqual(slice.parseInputs({candidate: CANDIDATE, slices: JSON.stringify(SLICES)}), {candidate: CANDIDATE, slices: SLICES})
})
for (const [name, inputs] of [
  ['a short candidate', {candidate: 'abc1234', slices: JSON.stringify(SLICES)}],
  ['an upper-case candidate', {candidate: 'C'.repeat(40), slices: JSON.stringify(SLICES)}],
  ['a candidate with shell text', {candidate: `${'c'.repeat(39)};`, slices: JSON.stringify(SLICES)}],
  ['slices that are not JSON', {candidate: CANDIDATE, slices: '[{'}],
  ['no slices', {candidate: CANDIDATE, slices: '[]'}],
  ['21 slices', {candidate: CANDIDATE, slices: JSON.stringify(Array.from({length: 21}, (_, i) => ({...SLICES[0], id: `T-${i + 1}`})))}],
  ['an extra slice field', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], control: 'x'}])}],
  ['a repeated slice id', {candidate: CANDIDATE, slices: JSON.stringify([SLICES[0], SLICES[0]])}],
  ['a base equal to the merge', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], base: MERGE}])}],
  ['a malformed slice id', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], id: 'T-1/$(id)'}])}],
  ['a .NET test without a namespace', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], tests: ['dotnet:Test']}])}],
  ['a test file outside the tree', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], tests: ['vitest:../x.test.ts::a']}])}],
  ['a test of an unknown runner', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], tests: ['bash:rm -rf /']}])}],
  ['a mutant without a line', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], mutants: ['a/B.cs:Equality']}])}],
  ['a mutant in an unknown file type', {candidate: CANDIDATE, slices: JSON.stringify([{...SLICES[0], mutants: ['a/b.sh:1:Equality']}])}],
]) test(`inputs with ${name} are refused`, () => {
  assert.throws(() => slice.parseInputs(inputs), /slice acceptance:/)
})

// ---------------------------------------------------------------------------------------------------------------
// The signer's re-read (items 11, 18, 22, 30, 35 and 36), against fixture REST documents.
const callerText = revision => `name: slice-acceptance\non:\n  workflow_dispatch:\njobs:\n  run:\n    uses: ${REPO}/${RUN_FILE}@${revision}\n`
function source() {
  const files = artifactFiles()
  const receipt = receiptFor(files)
  const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`)
  files.set('slice-acceptance-receipt.json', receiptBytes)
  // sha256sum's text format over every member but itself, in byte order of the names.
  files.set('SHA256SUMS', Buffer.from([...files.keys()].sort().map(path => `${hash(files.get(path))}  ${path}\n`).join('')))
  const archive = Buffer.from('fixture archive bytes')
  const run = {id: 4242, run_attempt: 2, repository: {full_name: REPO}, head_repository: {full_name: REPO}, path: CALLER,
    event: 'workflow_dispatch', head_branch: 'main', head_sha: DISPATCH, status: 'completed', conclusion: 'success',
    actor: {login: 'octo'}, referenced_workflows: [{path: `${REPO}/${RUN_FILE}@${HARNESS}`, sha: HARNESS, ref: HARNESS}]}
  const job = {id: 77, name: 'run / slice-acceptance', run_id: 4242, run_attempt: 2, head_sha: DISPATCH, status: 'completed', conclusion: 'success'}
  const artifact = {id: 909, name: 'slice-acceptance-receipt-4242-2', expired: false, digest: `sha256:${hash(archive)}`,
    workflow_run: {id: 4242, head_sha: DISPATCH}}
  const routes = {
    'actions/runs/4242': run,
    'actions/runs/4242/attempts/2': run,
    'actions/runs/4242/attempts/2/jobs?per_page=100': {total_count: 1, jobs: [job]},
    [`contents/${CALLER}?ref=${DISPATCH}`]: {type: 'file', path: CALLER, sha: BLOB, encoding: 'base64',
      content: Buffer.from(callerText(HARNESS)).toString('base64')},
    [`compare/${DISPATCH}...main`]: {status: 'identical'},
    [`compare/${CANDIDATE}...${DISPATCH}`]: {status: 'ahead'},
    'actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2': {total_count: 1, artifacts: [artifact]},
  }
  const f = {routes, run, job, artifact, archive, files, receipt, receiptBytes, calls: []}
  f.api = path => {
    f.calls.push(path)
    assert.ok(path.startsWith(`repos/${REPO}/`), path)
    const route = f.routes[path.slice(`repos/${REPO}/`.length)]
    if (!route) throw new Error(`404 ${path}`)
    return clone(route)
  }
  f.download = path => { assert.equal(path, `repos/${REPO}/actions/artifacts/909/zip`); return f.archive }
  f.extract = bytes => { assert.equal(bytes, f.archive); return new Map(f.files) }
  f.observe = () => slice.observeSource({api: f.api, download: f.download, extract: f.extract, runId: 4242, attempt: 2, signerRevision: SIGNER})
  // Rewrites the receipt inside the artifact, keeping its census, digests and sums consistent.
  f.rewrite = mutate => {
    const changed = JSON.parse(f.receiptBytes); mutate(changed)
    f.files.set('slice-acceptance-receipt.json', Buffer.from(`${JSON.stringify(changed, null, 2)}\n`))
    f.files.delete('SHA256SUMS')
    f.files.set('SHA256SUMS', Buffer.from([...f.files.keys()].sort().map(path => `${hash(f.files.get(path))}  ${path}\n`).join('')))
  }
  return f
}

const EXPECTED_PREDICATE = receiptBytes => ({
  schemaVersion: 1, kind: 'slice-acceptance',
  receipt: {name: 'slice-acceptance-receipt.json', sha256: hash(receiptBytes)},
  source: {repository: REPO, workflow: CALLER, event: 'workflow_dispatch', ref: 'refs/heads/main', commit: DISPATCH,
    runId: 4242, attempt: 2, actor: 'octo', callerBlob: BLOB, calledWorkflow: {path: RUN_FILE, revision: HARNESS},
    acceptanceJob: {id: 77, name: 'run / slice-acceptance', conclusion: 'success'},
    artifact: {id: 909, name: 'slice-acceptance-receipt-4242-2', digest: `sha256:${hash(Buffer.from('fixture archive bytes'))}`}},
  candidate: {commit: CANDIDATE, tree: TREE},
  harness: {revision: HARNESS, landingCommit: LANDING},
  signer: {repository: REPO, workflow: '.github/workflows/sign-gallery-receipt.yml', revision: SIGNER},
  slices: [{id: 'T-1/one', merge: MERGE, commitTested: CANDIDATE}],
})

test('the signer records the observed run, caller blob, called revision, job and artifact', () => {
  const f = source()
  const {predicate} = f.observe()
  assert.deepEqual(predicate, EXPECTED_PREDICATE(f.receiptBytes))
  assert.ok(f.calls.includes(`repos/${REPO}/actions/runs/4242/attempts/2/jobs?per_page=100`), 'jobs come from the exact attempt')
})

for (const [name, mutate, message] of [
  // Item 30: another repository or branch.
  ['a run in another repository', f => { f.routes['actions/runs/4242'].repository.full_name = 'fork/harborline-platform' }, /not a harborline-platform run/],
  ['a run from a fork head', f => { f.routes['actions/runs/4242'].head_repository.full_name = 'fork/harborline-platform' }, /not a harborline-platform run/],
  ['a dispatch from another branch', f => { f.routes['actions/runs/4242'].head_branch = 'feature' }, /not dispatched from main/],
  ['a dispatch commit not on main', f => { f.routes[`compare/${DISPATCH}...main`].status = 'diverged' }, /not on main/],
  // Item 36: the caller and the event are constants.
  ['another caller workflow', f => { f.routes['actions/runs/4242'].path = '.github/workflows/other.yml' }, /not the slice-acceptance caller/],
  ['another event', f => { f.routes['actions/runs/4242'].event = 'push' }, /not dispatched/],
  ['an unsuccessful acceptance job', f => { f.routes['actions/runs/4242/attempts/2/jobs?per_page=100'].jobs[0].conclusion = 'failure' }, /did not succeed/],
  ['a skipped acceptance job', f => { f.routes['actions/runs/4242/attempts/2/jobs?per_page=100'].jobs[0].conclusion = 'skipped' }, /did not succeed/],
  ['no acceptance job', f => { f.routes['actions/runs/4242/attempts/2/jobs?per_page=100'] = {total_count: 1, jobs: [f.job].map(job => ({...job, name: 'run / other'}))} }, /exactly one acceptance job/],
  // B2: GitHub's own listing binds the artifact to the one job; a sibling job could upload an artifact of that name.
  ['a second job in the attempt', f => { const listing = f.routes['actions/runs/4242/attempts/2/jobs?per_page=100']
    listing.jobs.push({...f.job, id: 76, name: 'other'}); listing.total_count = 2 }, /the source attempt must hold exactly one job/],
  ['a second job named like the acceptance job', f => { const listing = f.routes['actions/runs/4242/attempts/2/jobs?per_page=100']
    listing.jobs.unshift({...f.job, id: 76, name: 'run / admit'}); listing.total_count = 2 }, /the source attempt must hold exactly one job/],
  ['an incomplete jobs listing', f => { f.routes['actions/runs/4242/attempts/2/jobs?per_page=100'].total_count = 101 }, /incomplete jobs listing/],
  // Items 22 and 35: the attempt is bound in four steps.
  ['a newer attempt', f => { f.routes['actions/runs/4242'] = {...f.run, run_attempt: 3, status: 'in_progress', conclusion: null} }, /newer attempt/],
  ['an unfinished attempt', f => { f.routes['actions/runs/4242'] = {...f.run, status: 'in_progress', conclusion: null} }, /has not succeeded/],
  ['an attempt document that differs', f => { f.routes['actions/runs/4242/attempts/2'] = {...f.run, head_sha: MERGE} }, /attempt differs/],
  ['an acceptance job from another attempt', f => { f.routes['actions/runs/4242/attempts/2/jobs?per_page=100'].jobs[0].run_attempt = 1 }, /another run or attempt/],
  ['a wrong artifact name', f => { f.routes['actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2'].artifacts[0].name = 'slice-acceptance-receipt-4242-1' }, /exactly one receipt artifact/],
  ['a second artifact', f => { const listing = f.routes['actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2']; listing.artifacts.push({...f.artifact, id: 910}); listing.total_count = 2 }, /exactly one receipt artifact/],
  ['an artifact from another run', f => { f.routes['actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2'].artifacts[0].workflow_run.id = 4241 }, /another run/],
  ['an expired artifact', f => { f.routes['actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2'].artifacts[0].expired = true }, /another run/],
  ['a null artifact digest', f => { f.routes['actions/runs/4242/artifacts?per_page=100&name=slice-acceptance-receipt-4242-2'].artifacts[0].digest = null }, /no digest/],
  ['an archive that does not match its digest', f => { f.archive = Buffer.from('other bytes') }, /archive digest differs/],
  ['a receipt for another attempt', f => f.rewrite(r => { r.run.attempt = 1 }), /another run or attempt/],
  ['a receipt for another run', f => f.rewrite(r => { r.run.id = 4241 }), /another run or attempt/],
  ['a receipt for another dispatch commit', f => f.rewrite(r => { r.run.sha = MERGE }), /another dispatch commit/],
  ['a receipt for another actor', f => f.rewrite(r => { r.run.actor = 'mallory' }), /another actor/],
  // Item 18: the caller blob, the called revision and the receipt's harness agree.
  ['a caller that calls another revision', f => { f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(callerText(SIGNER)).toString('base64') }, /caller blob and called revision disagree/],
  // Item 9 at the signer: a caller that hands the acceptance job a secret gets no receipt.
  ['a caller that inherits every secret', f => { f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(callerText(HARNESS) + '    secrets: inherit\n').toString('base64') }, /the caller passes or inherits a secret/],
  ['a caller that passes a named secret', f => { f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(callerText(HARNESS) + '    secrets:\n      token: ${{ github.token }}\n').toString('base64') }, /the caller passes or inherits a secret/],
  ['a caller that names the secrets context in a comment expression', f => { f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(callerText(HARNESS) + '  other:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          # ${{ secrets.HARBORLINE_PINS_TOKEN }}\n').toString('base64') }, /the caller passes or inherits a secret/],
  ['a caller that calls the workflow twice', f => { f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(callerText(HARNESS) + `  again:\n    uses: ${REPO}/${RUN_FILE}@${HARNESS}\n`).toString('base64') }, /disagree/],
  ['a run that references no acceptance workflow', f => { f.routes['actions/runs/4242'].referenced_workflows = [] }, /exactly the acceptance workflow/],
  ['a run that references a second workflow', f => { f.routes['actions/runs/4242'].referenced_workflows.push({path: `${REPO}/.github/workflows/x.yml@${HARNESS}`, sha: HARNESS}) }, /exactly the acceptance workflow/],
  ['a receipt whose harness is not the called revision', f => f.rewrite(r => { r.harness.revision = SIGNER }), /harness differs/],
  ['a candidate that is not in the dispatch history', f => { f.routes[`compare/${CANDIDATE}...${DISPATCH}`].status = 'behind' }, /not an ancestor/],
  ['a member the receipt does not list', f => { f.files.set('extra.txt', Buffer.from('x')) }, /does not list/],
  ['a member whose digest differs', f => { f.files.set('gate/phase4.json', Buffer.from('{}')) }, /digest differs/],
  ['a SHA256SUMS that differs', f => { f.files.set('SHA256SUMS', Buffer.from('')) }, /SHA256SUMS differs/],
  ['a receipt that is not JSON', f => { f.files.set('slice-acceptance-receipt.json', Buffer.from('{')) }, /not JSON/],
]) test(`the signer refuses ${name}`, () => {
  const f = source()
  mutate(f)
  assert.throws(() => f.observe(), message)
})

// B1 of the Opus review: four caller texts that read as `secrets: inherit` or as a second job to a YAML parser, while the
// two text checks miss them. Each must be refused by the plain-YAML rule.
const calls = revision => `    uses: ${REPO}/${RUN_FILE}@${revision}\n`
for (const [name, text] of [
  ['an escaped key in double quotes', revision => `name: slice-acceptance\non:\n  workflow_dispatch:\njobs:\n  run:\n${calls(revision)}    "s\\x65crets": inherit\n`],
  ['a unicode-escaped key in double quotes', revision => `name: slice-acceptance\non:\n  workflow_dispatch:\njobs:\n  run:\n${calls(revision)}    "secr\\u0065ts": inherit\n`],
  ['an alias as a key', revision => `x-k: &k "s\\x65crets"\nname: slice-acceptance\non:\n  workflow_dispatch:\njobs:\n  run:\n${calls(revision)}    *k : inherit\n`],
  ['a flow-style second job', revision => `name: slice-acceptance\non:\n  workflow_dispatch:\njobs:\n  run:\n${calls(revision)}  other: {needs: run, runs-on: ubuntu-latest, steps: [{uses: actions/upload-artifact@${SIGNER}}]}\n`],
]) test(`the signer refuses a caller with ${name} (B1)`, () => {
  assert.equal(slice.callerAgrees(text(HARNESS), HARNESS), true, 'the uses check alone misses it')
  assert.equal(slice.callerPassesSecret(text(HARNESS)), false, 'the secrets check alone misses it')
  const f = source()
  f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(text(HARNESS)).toString('base64')
  assert.throws(() => f.observe(), /the caller must be plain block-style YAML/)
})

// One case per rule, each matching that rule only.
for (const [form, texts] of [
  ['a character outside printable ASCII', ['name: slic\u00e9\n', 'name:\tslice\n', 'name: slice\r\n', '# caf\u00e9\nname: slice\n']],
  ['a quote or a backslash escape', ['name: "slice"\n', "name: 'slice'\n", 'name: a\\b\n']],
  ['an anchor, an alias or a tag', ['name: &n slice\n', 'name: *n\n', 'name: !!str slice\n']],
  ['a flow collection or an expression of another form', ['permissions: {}\n', 'needs: [a]\n', 'slices: ${{ format(inputs.slices) }}\n', 'x: $HOME\n',
    'candidate: ${{ github.token }}\n', 'slices: ${{ inputs.other }}\n', 'candidate: ${{ inputs.candidates }}\n']],
  ['a complex key or a merge key', ['? name\n: slice\n', 'base: x\n<<: y\n']],
  ['a block scalar, a directive or a document marker', ['description: |\n  text\n', 'description: >-\n  text\n', '%YAML 1.2\nname: x\n', 'name: x\n---\nname: y\n', 'name: x\n...\n']],
]) test(`the caller check names ${form}`, () => {
  for (const text of texts) assert.equal(slice.callerForm(text), form, JSON.stringify(text))
})

// A realistic thin caller: workflow_dispatch with the two inputs, one step-free job that calls the acceptance workflow
// at a full commit id and passes the inputs as expressions. Comments may use any printable ASCII character.
const THIN_CALLER = revision => `# Hosted slice acceptance: the thin dispatch caller. It passes no secrets: "none", {} & [].
name: slice-acceptance
on:
  workflow_dispatch:
    inputs:
      candidate:
        description: Full commit id of the Platform main commit to accept
        type: string
        required: true
      slices:
        description: JSON list of slices to accept
        type: string
        required: true
permissions:
  contents: read
jobs:
  call:
    uses: ${REPO}/${RUN_FILE}@${revision} # acceptance workflow
    with:
      candidate: \${{ inputs.candidate }}
      slices: \${{inputs.slices}}
`
test('the signer accepts a realistic thin caller in plain block-style YAML', () => {
  assert.equal(slice.callerForm(THIN_CALLER(HARNESS)), undefined)
  const f = source()
  f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(THIN_CALLER(HARNESS)).toString('base64')
  assert.equal(f.observe().predicate.source.callerBlob, BLOB)
})

test('the signer accepts a caller that names secrets only in a comment (item 9)', () => {
  const f = source()
  const text = `# This caller passes no secrets to the acceptance run.\n${callerText(HARNESS)}`
    .replace(`@${HARNESS}\n`, `@${HARNESS} # no secrets\n`)
  f.routes[`contents/${CALLER}?ref=${DISPATCH}`].content = Buffer.from(text).toString('base64')
  assert.equal(f.observe().predicate.source.callerBlob, BLOB)
  assert.equal(slice.callerPassesSecret(text), false)
  assert.equal(slice.callerPassesSecret(callerText(HARNESS)), false)
  assert.equal(slice.callerPassesSecret(`${callerText(HARNESS)}    Secrets: inherit\n`), true)
  assert.equal(slice.callerPassesSecret(`name: "a # b" secrets\n${callerText(HARNESS)}`), true)
})

test('the caller check allows a version comment on the one call and nothing else', () => {
  assert.equal(slice.callerAgrees(`jobs:\n  run:\n    uses: ${REPO}/${RUN_FILE}@${HARNESS} # approved\n`, HARNESS), true)
  assert.equal(slice.callerAgrees(`jobs:\n  run:\n    uses: ${REPO}/${RUN_FILE}@main\n`, HARNESS), false)
  assert.equal(slice.callerAgrees(`jobs:\n  run:\n    uses: ./${RUN_FILE}\n`, HARNESS), false)
  assert.equal(slice.callerAgrees(`jobs:\n  run:\n    uses: fork/harborline-platform/${RUN_FILE}@${HARNESS}\n`, HARNESS), false)
  assert.equal(slice.callerAgrees(`jobs:\n  run:\n    steps:\n      - uses: actions/checkout@${SIGNER}\n  call:\n    uses: ${REPO}/${RUN_FILE}@${HARNESS}\n`, HARNESS), false)
})

test('the signer context admits only workflow_run on main with a full signer revision', () => {
  const env = {GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: REPO,
    SIGNER_REPOSITORY: REPO, SIGNER_SHA: SIGNER, SOURCE_RUN_ID: '4242', SOURCE_RUN_ATTEMPT: '2'}
  assert.deepEqual(slice.signerContext(env), {revision: SIGNER, runId: 4242, attempt: 2})
  for (const change of [{GITHUB_EVENT_NAME: 'workflow_dispatch'}, {GITHUB_REF: 'refs/heads/feature'}, {GITHUB_REPOSITORY: 'fork/x'},
    {SIGNER_REPOSITORY: 'fork/harborline-platform'}, {SIGNER_SHA: ''}, {SIGNER_SHA: 'abc123'}, {SIGNER_SHA: undefined},
    {SOURCE_RUN_ID: '0'}, {SOURCE_RUN_ATTEMPT: '1;id'}]) assert.throws(() => slice.signerContext({...env, ...change}), /slice acceptance:/)
})

// ---------------------------------------------------------------------------------------------------------------
// Items 7 and 23: the slice predicate has its own type and verification contract.
function statement(f, predicate = EXPECTED_PREDICATE(f.receiptBytes)) {
  return [{verificationResult: {verifiedTimestamps: [{type: 'Tlog'}],
    signature: {certificate: {buildSignerURI: `https://github.com/${REPO}/.github/workflows/sign-gallery-receipt.yml@refs/heads/main`,
      buildSignerDigest: SIGNER, buildTrigger: 'workflow_run', sourceRepositoryRef: 'refs/heads/main', runnerEnvironment: 'github-hosted'}},
    statement: {_type: 'https://in-toto.io/Statement/v1', predicateType: TYPE,
      subject: [{name: 'slice-acceptance-receipt', digest: {sha256: hash(f.receiptBytes)}}], predicate}}}]
}

test('a slice statement verifies under the slice contract only', () => {
  const f = source()
  assert.deepEqual(slice.verifyStatement({verified: statement(f), receiptBytes: f.receiptBytes, signerRevision: SIGNER}).predicate,
    EXPECTED_PREDICATE(f.receiptBytes))
  assert.deepEqual(slice.verifyArgs({subject: '/r/receipt.json', bundle: '/r/b.json', signerRevision: SIGNER}), ['attestation', 'verify',
    '/r/receipt.json', '--bundle', '/r/b.json', '--repo', REPO, '--signer-workflow', `${REPO}/.github/workflows/sign-gallery-receipt.yml`,
    '--signer-digest', SIGNER, '--source-ref', 'refs/heads/main', '--cert-oidc-issuer', 'https://token.actions.githubusercontent.com',
    '--deny-self-hosted-runners', '--predicate-type', TYPE, '--format', 'json'])
})

for (const [name, mutate] of [
  ['a gallery-run statement', v => { v[0].verificationResult.statement.predicateType = 'https://harborline.software/attestations/gallery-run/v1' }],
  ['a release-gate statement', v => { v[0].verificationResult.statement.predicateType = 'https://harborline.software/attestations/release-gate/v1' }],
  ['another signer workflow', v => { v[0].verificationResult.signature.certificate.buildSignerURI = `https://github.com/${REPO}/.github/workflows/verify.yml@refs/heads/main` }],
  ['another signer revision', v => { v[0].verificationResult.signature.certificate.buildSignerDigest = HARNESS }],
  ['another trigger', v => { v[0].verificationResult.signature.certificate.buildTrigger = 'workflow_dispatch' }],
  ['a self-hosted runner', v => { v[0].verificationResult.signature.certificate.runnerEnvironment = 'self-hosted' }],
  ['no transparency timestamp', v => { v[0].verificationResult.verifiedTimestamps = [] }],
  ['another subject', v => { v[0].verificationResult.statement.subject[0].digest.sha256 = 'a'.repeat(64) }],
  ['an extra predicate field', v => { v[0].verificationResult.statement.predicate.ledger = 'PASS' }],
  ['a predicate for another attempt', v => { v[0].verificationResult.statement.predicate.source.attempt = 1 }],
  ['two statements', v => { v.push(v[0]) }],
]) test(`the slice verifier refuses ${name}`, () => {
  const f = source(), verified = statement(f)
  mutate(verified)
  assert.throws(() => slice.verifyStatement({verified, receiptBytes: f.receiptBytes, signerRevision: SIGNER}), /slice acceptance:/)
})

// ---------------------------------------------------------------------------------------------------------------
// The CLI, as the signer's steps run it: from a checkout at the signer revision only.
function signerCheckout(t) {
  const root = mkdtempSync(resolve(tmpdir(), 'slice-signer-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-q', '-b', 'main')
  writeFileSync(resolve(root, 'signer.txt'), 'signer\n')
  git('add', '.'); git('commit', '-q', '-m', 'signer')
  return {root, revision: git('rev-parse', 'HEAD')}
}

test('observe writes the artifact members, the predicate and the subject digest; verify passes the slice contract to gh', t => {
  const {root, revision} = signerCheckout(t), f = source()
  const out = resolve(root, 'slice-receipt'), output = resolve(root, 'github-output')
  const env = {GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: REPO, SIGNER_REPOSITORY: REPO,
    SIGNER_SHA: revision, SOURCE_RUN_ID: '4242', SOURCE_RUN_ATTEMPT: '2', GITHUB_OUTPUT: output}
  slice.main(['observe', out], {env, root, readApi: f.api, readBytes: f.download, unzip: f.extract})
  assert.deepEqual(readdirSync(out).sort(), ['SHA256SUMS', 'gate', 'mutation', 'predicate.json', 'results', 'slice-acceptance-receipt.json'])
  assert.equal(readFileSync(output, 'utf8'), `digest=sha256:${hash(f.receiptBytes)}\n`)
  assert.deepEqual(JSON.parse(readFileSync(resolve(out, 'predicate.json'), 'utf8')), {...EXPECTED_PREDICATE(f.receiptBytes),
    signer: {repository: REPO, workflow: '.github/workflows/sign-gallery-receipt.yml', revision}})
  writeFileSync(resolve(out, 'receipt.sigstore.json'), '{}')
  const commands = []
  const predicate = JSON.parse(readFileSync(resolve(out, 'predicate.json'), 'utf8'))
  slice.main(['verify', out], {env, root, execute: (command, args) => {
    commands.push([command, args])
    const verified = statement(f, predicate)
    verified[0].verificationResult.signature.certificate.buildSignerDigest = revision
    return JSON.stringify(verified)
  }})
  assert.equal(commands.length, 1)
  assert.equal(commands[0][0], 'gh')
  assert.equal(commands[0][1][commands[0][1].indexOf('--predicate-type') + 1], TYPE)
  assert.equal(commands[0][1][commands[0][1].indexOf('--signer-digest') + 1], revision)
  assert.ok(!commands[0][1].includes('--source-digest'), 'the source digest is open with the owner (decision point 6)')
})

test('the CLI refuses helpers that are not at the signer revision', t => {
  const {root} = signerCheckout(t), f = source()
  const env = {GITHUB_EVENT_NAME: 'workflow_run', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: REPO, SIGNER_REPOSITORY: REPO,
    SIGNER_SHA: SIGNER, SOURCE_RUN_ID: '4242', SOURCE_RUN_ATTEMPT: '2'}
  assert.throws(() => slice.main(['observe', resolve(root, 'out')], {env, root, readApi: f.api, readBytes: f.download, unzip: f.extract}),
    /not checked out at the signer revision/)
  assert.equal(f.calls.length, 0)
})

test('the archive reader refuses a member that climbs out of the directory', () => {
  const zip = members => execFileSync('python3', ['-I', '-c', 'import sys,io,zipfile,json\nb=io.BytesIO()\nz=zipfile.ZipFile(b,"w")\n'
    + 'for n,d in json.loads(sys.argv[1]).items(): z.writestr(n,d)\nz.close()\nsys.stdout.buffer.write(b.getvalue())', JSON.stringify(members)])
  assert.deepEqual([...slice.extract(zip({'a/b.json': '{}', 'SHA256SUMS': ''}))].map(([name, bytes]) => [name, bytes.toString()]),
    [['a/b.json', '{}'], ['SHA256SUMS', '']])
  for (const name of ['../x', 'a/../../x', '/etc/passwd', '.hidden']) assert.throws(() => slice.extract(zip({[name]: 'x'})))
})

// ---------------------------------------------------------------------------------------------------------------
// The workflow texts (items 6, 8, 9, 11, 12, 26, 30, 33, 34 and 37).
const workflowsDirectory = new URL('../../.github/workflows/', import.meta.url)
const readWorkflow = name => readFileSync(new URL(name, workflowsDirectory), 'utf8')
// One entry per step; a comment line above a step stays with the step before it, and the text before the first is dropped.
const steps = text => `\n${text.split('\n    steps:\n')[1]}`.split(/\n      - /).slice(1)
const runScript = step => {
  const block = /\n?\s*run: \|\n((?: {10}.*\n?)+)/.exec(step)
  return block ? block[1].split('\n').map(line => line.slice(10)).join('\n') : /run: (.+)/.exec(step)?.[1]
}
const runGuard = (script, env) => spawnSync('bash', ['-e', '-c', script], {env: {PATH: process.env.PATH, ...env}, encoding: 'utf8'}).status

test('the acceptance run is reusable only, and nothing on main calls it or the new receipt kind', () => {
  const text = readWorkflow('slice-acceptance-run.yml')
  assert.match(text, /\non:\n  workflow_call:\n    inputs:\n      candidate:\n[\s\S]*?\n      slices:\n/)
  assert.deepEqual([...text.split('\non:\n')[1].split('\npermissions:')[0].matchAll(/^  ([a-z_]+):/gm)].map(m => m[1]), ['workflow_call'])
  assert.deepEqual([...text.matchAll(/^      ([a-z-]+):\n        description:/gm)].map(m => m[1]), ['candidate', 'slices'])
  assert.equal(existsSync(new URL('slice-acceptance.yml', workflowsDirectory)), false, 'the thin caller is Step B')
  for (const name of readdirSync(workflowsDirectory)) {
    const other = readWorkflow(name)
    if (name !== 'slice-acceptance-run.yml') assert.doesNotMatch(other, /slice-acceptance-run/, name)
    if (name !== 'sign-gallery-receipt.yml') assert.doesNotMatch(other, /receipt-kind|slice-acceptance-receipt\.mjs/, name)
  }
})

test('the acceptance job is read-only, secret-free, hosted and holds no Control checkout', () => {
  const text = readWorkflow('slice-acceptance-run.yml')
  assert.match(text, /\npermissions: \{\}\n/)
  const job = text.split('\n  slice-acceptance:\n')[1]
  assert.match(job, /\n    runs-on: ubuntu-latest\n/)
  assert.match(job, /\n    permissions:\n      contents: read\n    steps:\n/)
  assert.equal(text.match(/permissions:/g).length, 2)
  assert.doesNotMatch(text, /id-token|attestations|: write|secrets\.[a-zA-Z_]+[^*]|environment:|harborline-control|HARBORLINE_CONTROL|PINS_TOKEN|self-hosted/i)
  assert.doesNotMatch(text, /secrets: inherit|\n {6}token:/)
  for (const step of steps(text).filter(step => /actions\/checkout@/.test(step))) assert.match(step, /persist-credentials: false/)
  const upload = steps(text).find(step => /actions\/upload-artifact@/.test(step))
  assert.match(upload, /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\n/)
  assert.match(upload, /name: slice-acceptance-receipt-\$\{\{ github.run_id \}\}-\$\{\{ github.run_attempt \}\}\n/)
})

test('inputs reach the acceptance scripts only as variables, never inside a script', () => {
  for (const [name, list] of [['slice-acceptance-run.yml', steps(readWorkflow('slice-acceptance-run.yml'))],
    ['sign-gallery-receipt.yml', steps(readWorkflow('sign-gallery-receipt.yml'))]]) {
    for (const step of list) {
      const script = runScript(step)
      if (script !== undefined) assert.doesNotMatch(script, /\$\{\{/, `${name}: ${script}`)
    }
  }
  const run = steps(readWorkflow('slice-acceptance-run.yml')).find(step => /run-slice-acceptance\.mjs/.test(step))
  assert.match(run, /SLICE_ACCEPTANCE_CANDIDATE: \$\{\{ inputs.candidate \}\}\n/)
  assert.match(run, /SLICE_ACCEPTANCE_SLICES: \$\{\{ inputs.slices \}\}\n/)
  assert.match(run, /run: node harness\/tooling\/run-slice-acceptance\.mjs/)
})

test('the acceptance guard runs before any checkout and fails closed (items 11 and 33-34)', () => {
  const list = steps(readWorkflow('slice-acceptance-run.yml'))
  const guard = list.findIndex(step => /Admit only a main dispatch/.test(step))
  assert.equal(guard, 0)
  assert.ok(list.findIndex(step => /actions\/checkout@/.test(step)) > guard)
  assert.match(list[guard], /HARNESS_REPOSITORY: \$\{\{ job.workflow_repository \}\}\n/)
  assert.match(list[guard], /HARNESS_REVISION: \$\{\{ job.workflow_sha \}\}\n/)
  const harness = list.find(step => /path: harness/.test(step))
  assert.match(harness, /repository: \$\{\{ job.workflow_repository \}\}\n/)
  assert.match(harness, /ref: \$\{\{ job.workflow_sha \}\}\n/)
  assert.match(list.find(step => /path: candidate/.test(step)), /ref: \$\{\{ inputs.candidate \}\}\n/)
  const script = runScript(list[guard])
  const env = {GITHUB_REPOSITORY: REPO, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
    HARNESS_REPOSITORY: REPO, HARNESS_REVISION: HARNESS, SLICE_ACCEPTANCE_CANDIDATE: CANDIDATE,
    RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux'}
  assert.equal(runGuard(script, env), 0)
  for (const change of [{GITHUB_REPOSITORY: 'fork/harborline-platform'}, {GITHUB_REF: 'refs/heads/feature'},
    {GITHUB_EVENT_NAME: 'push'}, {HARNESS_REPOSITORY: ''}, {HARNESS_REPOSITORY: 'fork/harborline-platform'},
    {HARNESS_REVISION: ''}, {HARNESS_REVISION: 'abc123'}, {SLICE_ACCEPTANCE_CANDIDATE: 'C'.repeat(40)},
    {SLICE_ACCEPTANCE_CANDIDATE: `${CANDIDATE}$(id)`}, {RUNNER_ENVIRONMENT: 'self-hosted'}, {RUNNER_OS: 'Windows'}])
    assert.notEqual(runGuard(script, {...env, ...change}), 0, JSON.stringify(change))
})

// Item 9 by reference: a workflow that names no secret gets none beyond the job token. CodeQL
// actions/excessive-secrets-exposure (CWE-312) is why the job does not read the secrets context to count it.
test('the acceptance workflow refers to no secret outside its comments (item 9)', () => {
  const text = readWorkflow('slice-acceptance-run.yml')
  assert.doesNotMatch(text.replace(/(^|\s)#.*$/gm, '$1'), /secrets/i)
})

test('the signer slice path: an unknown kind or signer revision fails, and no slice step reads the four inputs (items 33 and 37)', () => {
  const text = readWorkflow('sign-gallery-receipt.yml'), list = steps(text)
  assert.match(text, /\n      receipt-kind:\n        description: [^\n]+\n        type: string\n        required: false\n        default: gallery\n/)
  const guard = list.findIndex(step => /Admit only a known receipt kind/.test(step))
  assert.equal(guard, 0, 'the guard runs before the checkout')
  assert.match(list[guard], /\n        if: inputs.receipt-kind != 'gallery'\n/)
  const script = runScript(list[guard])
  const env = {RECEIPT_KIND: 'slice-acceptance', SIGNER_REPOSITORY: REPO, SIGNER_SHA: SIGNER}
  assert.equal(runGuard(script, env), 0)
  for (const change of [{RECEIPT_KIND: 'release'}, {RECEIPT_KIND: 'Slice-Acceptance'}, {RECEIPT_KIND: ''},
    {SIGNER_REPOSITORY: ''}, {SIGNER_REPOSITORY: 'fork/harborline-platform'}, {SIGNER_SHA: ''}, {SIGNER_SHA: 'main'}])
    assert.notEqual(runGuard(script, {...env, ...change}), 0, JSON.stringify(change))
  const slicePath = list.filter(step => /inputs.receipt-kind == 'slice-acceptance'/.test(step))
  assert.equal(slicePath.length, 5)
  for (const step of [list[guard], ...slicePath]) {
    assert.deepEqual([...step.matchAll(/inputs\.([a-z-]+)/g)].map(m => m[1]).filter(name => name !== 'receipt-kind'), [])
    assert.doesNotMatch(step, /actions\/download-artifact|run-phase-4-gate|pnpm|candidate/i)
  }
  assert.ok(slicePath.some(step => /predicate-type: https:\/\/harborline\.software\/attestations\/slice-acceptance\/v1\n/.test(step)))
  assert.ok(slicePath.some(step => /uses: actions\/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7\n/.test(step)))
  // The slice module reads none of the four inputs' variables either.
  const module = readFileSync(new URL('../gates/slice-acceptance-receipt.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(module, /GALLERY_INPUT|RELEASE_POLICY|POLICY_ENVELOPE|POLICY_SHA256|policy-envelope|gallery-artifact/)
})
