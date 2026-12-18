// Oracles: control T-1358/hosted-acceptance-receipt acceptance items 1-5, 8-10, 12-14, 27, 32 and 38; T-594's
// cleared-environment launch (the five keys); the TRX and JUnit formats as `dotnet test --logger trx` and Vitest's
// JUnit reporter write them; sha256sum's text format. Fixture repositories, result files and the gate report are
// written here, and every expected value is a literal or comes from those fixtures through Git, never from the runner.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, resolve} from 'node:path'
import * as runner from '../run-slice-acceptance.mjs'
import {createReusableStepRunner, gateStepIds} from '../run-phase-4-gate.mjs'
import {decideStepReuse} from '../gate-step-evidence.mjs'
import {validateReceipt} from '../gates/slice-acceptance-receipt.mjs'

const REPO = 'Harborline-Software/harborline-platform'
const KEYS = ['DOTNET_ROOT', 'HOME', 'NUGET_PACKAGES', 'PATH', 'TMPDIR']
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const put = (root, path, text) => { mkdirSync(dirname(resolve(root, path)), {recursive: true}); writeFileSync(resolve(root, path), text) }
const gitIn = root => (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
  '-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false', ...args], {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()

// main: A (no runner) - L (lands the runner) - B - M (merges feature S, first parent B) - C. A side commit X is not on main.
function repositories(t) {
  const top = mkdtempSync(resolve(tmpdir(), 'slice-acceptance-'))
  t.after(() => rmSync(top, {recursive: true, force: true}))
  const harnessRoot = resolve(top, 'harness'), candidateRoot = resolve(top, 'candidate')
  mkdirSync(harnessRoot)
  const git = gitIn(harnessRoot)
  git('init', '-q', '-b', 'main')
  put(harnessRoot, 'README.md', 'fixture\n')
  put(harnessRoot, 'Directory.Packages.props', '<Project>\n  <ItemGroup>\n    <PackageVersion Include="Fixture.Licence" Version="1.2.3" />\n'
    + '    <PackageVersion Include="Harborline.Own" Version="1.0.0" />\n    <PackageVersion Include="Floating" Version="$(Floating)" />\n  </ItemGroup>\n</Project>\n')
  put(harnessRoot, 'tests/Harborline.Foo.Tests/Harborline.Foo.Tests.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n'
    + '    <PackageReference Include="Microsoft.NET.Test.Sdk" />\n    <ProjectReference Include="../../src/Harborline.Foo/Harborline.Foo.csproj" />\n  </ItemGroup>\n</Project>\n')
  put(harnessRoot, 'tests/Harborline.Foo.Tests/stryker-config.json', JSON.stringify({'stryker-config': {project: 'Harborline.Foo.csproj',
    since: {enabled: true}, thresholds: {high: 80, low: 60, break: 60}}}, null, 2))
  put(harnessRoot, 'src/Harborline.Foo/Harborline.Foo.csproj', '<Project Sdk="Microsoft.NET.Sdk" />\n')
  put(harnessRoot, 'gallery/tests/package.json', JSON.stringify({devDependencies: {vitest: '3.0.0'}}))
  put(harnessRoot, 'gallery/tests/slice.spec.ts', '// fixture\n')
  git('add', '.'); git('commit', '-q', '-m', 'A')
  const A = git('rev-parse', 'HEAD')
  put(harnessRoot, 'tooling/run-slice-acceptance.mjs', '// landed\n')
  git('add', '.'); git('commit', '-q', '-m', 'L')
  const L = git('rev-parse', 'HEAD')
  put(harnessRoot, 'src/Harborline.Foo/Other.cs', 'class Other {}\n')
  git('add', '.'); git('commit', '-q', '-m', 'B')
  const B = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-b', 'feature')
  put(harnessRoot, 'src/Harborline.Foo/Gate.cs', 'class Gate {}\n')
  put(harnessRoot, 'tooling/removed-by-slice.txt', '')
  git('add', '.'); git('commit', '-q', '-m', 'S')
  const S = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  git('merge', '-q', '--no-ff', '-m', 'M', 'feature')
  const M = git('rev-parse', 'HEAD')
  put(harnessRoot, 'docs/after.md', 'later\n')
  git('add', '.'); git('commit', '-q', '-m', 'C')
  const C = git('rev-parse', 'HEAD')
  git('checkout', '-q', '-b', 'side', A)
  put(harnessRoot, 'side.txt', 'side\n')
  git('add', '.'); git('commit', '-q', '-m', 'X')
  const X = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  execFileSync('git', ['clone', '-q', harnessRoot, candidateRoot])
  const cgit = gitIn(candidateRoot)
  cgit('fetch', '-q', 'origin', 'side')
  cgit('checkout', '-q', '--detach', C)
  return {top, harnessRoot, candidateRoot, git, cgit, A, L, B, S, M, C, X}
}

const SLICE = r => ({id: 'T-1/one', merge: r.M, base: r.B, tests: [], mutants: []})

test('the landing commit is the first-parent commit that added the runner (item 38)', t => {
  const r = repositories(t)
  assert.equal(runner.landingCommit(r.harnessRoot, r.C), r.L)
  r.git('checkout', '-q', '--detach', r.A)
  assert.throws(() => runner.landingCommit(r.harnessRoot, r.A), /not identifiable/)
  assert.throws(() => runner.landingCommit(r.harnessRoot, r.C), /differs from the harness revision/)
  r.git('checkout', '-q', 'main')
  put(r.harnessRoot, 'dirty.txt', 'x')
  assert.throws(() => runner.landingCommit(r.harnessRoot, r.C), /dirty/)
})

test('a candidate on main that contains the landing commit is admitted with its tree (items 1, 3 and 38)', t => {
  const r = repositories(t)
  assert.deepEqual(runner.checkCandidate({root: r.candidateRoot, candidate: r.C, landing: r.L, harnessRevision: r.C, dispatch: r.C, slices: [SLICE(r)]}),
    {commit: r.C, tree: r.cgit('rev-parse', `${r.C}^{tree}`)})
})

for (const [name, change, message] of [
  ['a candidate not on main (item 14)', r => { r.cgit('checkout', '-q', '--detach', r.X); return {candidate: r.X} }, /not on main/],
  // The dispatch commit M precedes the candidate C, and X is a side commit: C is an ancestor of neither.
  ['a candidate newer than the dispatch commit', r => ({dispatch: r.M}), /not an ancestor of the dispatch commit/],
  ['a dispatch commit off the candidate\'s line', r => ({dispatch: r.X}), /not an ancestor of the dispatch commit/],
  ['a dispatch commit the checkout does not hold', r => ({dispatch: 'e'.repeat(40)}), /not an ancestor of the dispatch commit/],
  ['a missing dispatch commit', r => ({dispatch: undefined}), /not an ancestor of the dispatch commit/],
  ['a candidate without the landing commit (item 38)', r => { r.cgit('checkout', '-q', '--detach', r.A); return {candidate: r.A} }, /does not contain the commit that landed/],
  ['an index that differs from the candidate tree (item 3)', r => { put(r.candidateRoot, 'staged.txt', 'x'); r.cgit('add', 'staged.txt'); return {} }, /index differs/],
  ['a merge outside the candidate history', r => ({slices: [{...SLICE(r), merge: r.X, base: r.A}]}), /merge is not in the candidate's history/],
  ['a base that is not the merge\'s first parent', r => ({slices: [{...SLICE(r), base: r.S}]}), /base is not the merge's first parent/],
]) test(`the runner refuses ${name}`, t => {
  const r = repositories(t)
  const args = {root: r.candidateRoot, candidate: r.C, landing: r.L, harnessRevision: r.C, dispatch: r.C, slices: [SLICE(r)]}
  Object.assign(args, change(r))
  assert.throws(() => runner.checkCandidate(args), message)
})
// Refusals that only name another value.
for (const [name, values, message] of [
  ['a harness revision not on main', r => ({harnessRevision: r.X}), /harness revision is not on main/],
  ['a checkout at another commit', r => ({candidate: r.M}), /differs from the candidate/],
]) test(`the runner refuses ${name}`, t => {
  const r = repositories(t)
  assert.throws(() => runner.checkCandidate({root: r.candidateRoot, candidate: r.C, landing: r.L, harnessRevision: r.C, dispatch: r.C, slices: [SLICE(r)], ...values(r)}), message)
})

// Items 8, 9, 11, 12 and 14: the run's own context.
const SLICES_INPUT = JSON.stringify([{id: 'T-1/one', merge: '2'.repeat(40), base: '3'.repeat(40), tests: [], mutants: []}])
const ADMITTED = {GITHUB_REPOSITORY: REPO, GITHUB_REF: 'refs/heads/main', GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_WORKFLOW_REF: `${REPO}/.github/workflows/slice-acceptance.yml@refs/heads/main`, HARNESS_REPOSITORY: REPO,
  HARNESS_REVISION: 'e'.repeat(40), RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Linux', GITHUB_RUN_ID: '4242',
  GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: '1'.repeat(40), GITHUB_ACTOR: 'octo', SLICE_ACCEPTANCE_CANDIDATE: 'c'.repeat(40),
  SLICE_ACCEPTANCE_SLICES: SLICES_INPUT}

test('a main dispatch on a standard hosted runner is admitted, and records its run', () => {
  assert.deepEqual(runner.admit(ADMITTED, {cpuCount: 4}), {
    run: {id: 4242, attempt: 2, event: 'workflow_dispatch', ref: 'refs/heads/main', actor: 'octo', sha: '1'.repeat(40),
      workflowRef: `${REPO}/.github/workflows/slice-acceptance.yml@refs/heads/main`},
    harness: {repository: REPO, revision: 'e'.repeat(40)},
    inputs: {candidate: 'c'.repeat(40), slices: JSON.parse(SLICES_INPUT)}})
})

for (const [name, change, cpuCount = 4] of [
  ['a dispatch from another branch (item 14)', {GITHUB_REF: 'refs/heads/feature'}],
  ['a run in another repository', {GITHUB_REPOSITORY: 'fork/harborline-platform'}],
  ['a run from another event', {GITHUB_EVENT_NAME: 'push'}],
  ['a run from another caller', {GITHUB_WORKFLOW_REF: `${REPO}/.github/workflows/other.yml@refs/heads/main`}],
  ['a malformed harness revision', {HARNESS_REVISION: 'main'}],
  ['a self-hosted runner (item 8)', {RUNNER_ENVIRONMENT: 'self-hosted'}],
  ['a non-Linux runner', {RUNNER_OS: 'macOS'}],
  ['a larger runner (item 8)', {}, 16],
  ['a Control checkout path (item 9)', {HARBORLINE_CONTROL_REPO: '/w/control'}],
  ['an App key (item 9)', {GALLERY_RECEIPT_APP_KEY: 'x'}],
  ['a pins token (item 9)', {HARBORLINE_PINS_TOKEN: 'x'}],
  ['any secret by name (item 9)', {SOME_SECRET: 'x'}],
  ['a malformed candidate (item 12)', {SLICE_ACCEPTANCE_CANDIDATE: 'HEAD'}],
  ['malformed slices (item 12)', {SLICE_ACCEPTANCE_SLICES: '[{"id":"T-1"}]'}],
]) test(`the runner refuses ${name}`, () => {
  assert.throws(() => runner.admit({...ADMITTED, ...change}, {cpuCount}), /refused|slice acceptance:/)
})

test('a Control checkout anywhere in the job\'s directories is refused (item 9)', t => {
  const top = mkdtempSync(resolve(tmpdir(), 'slice-workspace-'))
  t.after(() => rmSync(top, {recursive: true, force: true}))
  mkdirSync(resolve(top, 'candidate'))
  runner.refuseControlCheckouts([top, resolve(top, 'missing')])
  mkdirSync(resolve(top, 'mirror'))
  gitIn(resolve(top, 'mirror'))('init', '-q')
  gitIn(resolve(top, 'mirror'))('remote', 'add', 'origin', 'https://github.com/Harborline-Software/harborline-control.git')
  assert.throws(() => runner.refuseControlCheckouts([top]), /Control checkout is present: mirror/)
  rmSync(resolve(top, 'mirror'), {recursive: true})
  mkdirSync(resolve(top, 'harborline-control'))
  assert.throws(() => runner.refuseControlCheckouts([top]), /Control checkout is present: harborline-control/)
})

// Item 2: exactly five keys, never a checkout path, and the command is env -i with them.
test('the cleared launch holds exactly the five keys', t => {
  const top = mkdtempSync(resolve(tmpdir(), 'slice-launch-'))
  t.after(() => rmSync(top, {recursive: true, force: true}))
  put(top, 'dotnet/dotnet', '')
  const values = {home: resolve(top, 'home'), tmpdir: resolve(top, 'tmp'), dotnetRoot: resolve(top, 'dotnet'),
    nugetPackages: resolve(top, 'nuget'), nodePath: '/opt/node/bin/node', pnpmPath: '/opt/pnpm/bin/pnpm', checkouts: [resolve(top, 'candidate')]}
  const env = runner.clearedEnvironment(values)
  assert.deepEqual(env, {DOTNET_ROOT: resolve(top, 'dotnet'), HOME: resolve(top, 'home'), NUGET_PACKAGES: resolve(top, 'nuget'),
    PATH: `/opt/node/bin:/opt/pnpm/bin:${resolve(top, 'dotnet')}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`, TMPDIR: resolve(top, 'tmp')})
  assert.deepEqual(runner.clearedCommand(env, ['node', 'gate.mjs', '--without-dependency-ledger']), ['/usr/bin/env', '-i',
    `DOTNET_ROOT=${env.DOTNET_ROOT}`, `HOME=${env.HOME}`, `NUGET_PACKAGES=${env.NUGET_PACKAGES}`, `PATH=${env.PATH}`, `TMPDIR=${env.TMPDIR}`,
    'node', 'gate.mjs', '--without-dependency-ledger'])
  assert.throws(() => runner.clearedEnvironment({...values, home: resolve(top, 'candidate', 'home')}), /launch directory refused/)
  assert.throws(() => runner.clearedEnvironment({...values, nodePath: resolve(top, 'candidate/node_modules/.bin/node')}), /launch directory refused/)
  assert.throws(() => runner.clearedEnvironment({...values, tmpdir: 'tmp'}), /must be absolute/)
  assert.throws(() => runner.clearedEnvironment({...values, dotnetRoot: resolve(top, 'home')}), /holds no dotnet/)
  for (const extra of [{HARBORLINE_GATE_ROOT: '/x'}, {GITHUB_ACTIONS: 'true'}, {HARBORLINE_CONTROL_REPO: '/c'}])
    assert.throws(() => runner.clearedCommand({...env, ...extra}, ['node']), /exactly DOTNET_ROOT, HOME, NUGET_PACKAGES, PATH, TMPDIR/)
  assert.throws(() => runner.clearedCommand({...env, HOME: 'a\nb'}, ['node']), /HOME malformed/)
})

// NuGet's global packages folder lowercases the id folder, the version folder and the nuspec file name, while the props
// file keeps the id's case. This sandbox's own cache shows it: microsoft.net.test.sdk/18.12.0/microsoft.net.test.sdk.nuspec.
// On a case-sensitive file system a lookup that keeps the id's case finds nothing.
test('the licence preflight requires each fixed external pin\'s nuspec in the launch cache, in NuGet\'s lowercase layout', t => {
  const top = mkdtempSync(resolve(tmpdir(), 'slice-licence-'))
  t.after(() => rmSync(top, {recursive: true, force: true}))
  put(top, 'repo/Directory.Packages.props', '<PackageVersion Include="Fixture.Licence" Version="1.2.3" />\n<PackageVersion Include="Harborline.Own" Version="1.0.0" />\n'
    + '<PackageVersion Include="Floating" Version="$(Floating)" />\n<PackageVersion Include="Other.Pin" Version="2.0.0-Beta" />\n')
  const args = {root: resolve(top, 'repo'), nugetPackages: resolve(top, 'nuget'), home: resolve(top, 'home')}
  assert.deepEqual(runner.licencePreflight(args), {checked: 2, missing: ['Fixture.Licence 1.2.3', 'Other.Pin 2.0.0-Beta']})
  put(top, 'nuget/fixture.licence/1.2.3/fixture.licence.nuspec', '<package/>')
  put(top, 'home/.nuget/packages/other.pin/2.0.0-beta/other.pin.nuspec', '<package/>')
  assert.deepEqual(runner.licencePreflight(args), {checked: 2, missing: []})
})

// Item 10: entries come from the result files the tools wrote.
test('TRX results join each result to its test method, and keep the outcome as written', () => {
  const trx = `<?xml version="1.0" encoding="utf-8"?>
<TestRun xmlns="http://microsoft.com/schemas/VisualStudio/TeamTest/2010">
  <Results>
    <UnitTestResult testId="aaa" testName="Refuses_unknown_kind" outcome="Passed" />
    <UnitTestResult testId="bbb" testName="Needs_control" outcome="NotExecuted"><Output><ErrorInfo><Message>Skipped: needs &lt;control&gt;</Message></ErrorInfo></Output></UnitTestResult>
    <UnitTestResult testId="ccc" testName="Theory(x: 1)" outcome="Failed" />
  </Results>
  <TestDefinitions>
    <UnitTest name="Refuses_unknown_kind" id="aaa"><TestMethod className="Harborline.Foo.Tests.BarTests" name="Refuses_unknown_kind" /></UnitTest>
    <UnitTest name="Needs_control" id="bbb"><TestMethod className="Harborline.Foo.Tests.BarTests" name="Needs_control" /></UnitTest>
    <UnitTest name="Theory" id="ccc"><TestMethod className="Harborline.Foo.Tests.BarTests" name="Harborline.Foo.Tests.BarTests.Theory" /></UnitTest>
  </TestDefinitions>
</TestRun>`
  assert.deepEqual(runner.trxEntries(trx), [
    {name: 'Harborline.Foo.Tests.BarTests.Refuses_unknown_kind', outcome: 'passed', message: undefined},
    {name: 'Harborline.Foo.Tests.BarTests.Needs_control', outcome: 'notexecuted', message: 'Skipped: needs <control>'},
    {name: 'Harborline.Foo.Tests.BarTests.Theory', outcome: 'failed', message: undefined}])
})

test('JUnit results keep skipped and failed cases apart from passes', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites name="vitest tests" tests="3">
  <testsuite name="slice.spec.ts" tests="3">
    <testcase classname="slice.spec.ts" name="slice &gt; passes" time="0.01"></testcase>
    <testcase classname="slice.spec.ts" name="slice &gt; skips without control" time="0"><skipped message="needs control"/></testcase>
    <testcase classname="slice.spec.ts" name="slice &gt; fails" time="0"><failure message="boom">x</failure></testcase>
    <testcase classname="slice.spec.ts" name="slice &gt; bare"/>
  </testsuite>
</testsuites>`
  assert.deepEqual(runner.junitEntries(xml), [
    {file: 'slice.spec.ts', name: 'slice > passes', outcome: 'passed', message: undefined},
    {file: 'slice.spec.ts', name: 'slice > skips without control', outcome: 'skipped', message: 'needs control'},
    {file: 'slice.spec.ts', name: 'slice > fails', outcome: 'failed', message: undefined},
    {file: 'slice.spec.ts', name: 'slice > bare', outcome: 'passed', message: undefined}])
})

// ---------------------------------------------------------------------------------------------------------------
// The whole run, with every candidate command answered by a fixture double that writes what the real tool writes.
const VITEST_NAME = 'slice > quotes "and" $(id) stay data'
const DOTNET = 'dotnet:Harborline.Foo.Tests.BarTests.Refuses_unknown_kind'
const SKIPPED = 'vitest:gallery/tests/slice.spec.ts::slice > skips without control'
const ODD = `vitest:gallery/tests/slice.spec.ts::${VITEST_NAME}`
const MUTANT = 'src/Harborline.Foo/Gate.cs:1:Equality mutation'
const NOT_RUN_MUTANT = 'gallery/tests/slice.spec.ts:1:String mutation'
// The gate's steps without the ledger, as a literal (gate-contract.mjs at 16a3e783, full mode).
const GATE_STEPS = ['root-clean-install', 'npm-clean-install', 'forms-contracts-clean-install',
  'rule-runtime-clean-install', 'rule-authoring-clean-install', 'copilot-contracts-clean-install', 'dotnet-restore',
  'generation-smoke', 'ui-spec-authority', 'catalog-preflight', 'tooling-selftests', 'sibling-package-origins',
  'prop-vocabulary', 'ui-gate-model', 'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers',
  'gallery-gate', 'release-receipt', 'catalog-final']
const AFTER_NPM = GATE_STEPS.slice(GATE_STEPS.indexOf('npm-clean-install') + 1)
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

function acceptance(t, {report = tree => ({status: 'PASS_WITHOUT_DEPENDENCY_LEDGER', subject: {testedTree: tree},
  results: GATE_STEPS.map(id => ({id, passed: true, exitCode: 0}))}), restoreWritesNuspec = true, toolRestoreStatus = 0} = {}) {
  const r = repositories(t)
  const temp = resolve(r.top, 'runner-temp'), home = resolve(r.top, 'home'), dotnetRoot = resolve(r.top, 'dotnet')
  mkdirSync(temp); mkdirSync(home); put(dotnetRoot, 'dotnet', '')
  const tree = r.cgit('rev-parse', `${r.C}^{tree}`)
  const slices = [{id: 'T-1/one', merge: r.M, base: r.B, tests: [DOTNET, SKIPPED, ODD], mutants: [MUTANT, NOT_RUN_MUTANT]}]
  const env = {...ADMITTED, GITHUB_SHA: r.C, HARNESS_REVISION: r.C, SLICE_ACCEPTANCE_CANDIDATE: r.C, SLICE_ACCEPTANCE_SLICES: JSON.stringify(slices),
    RUNNER_TEMP: temp, DOTNET_ROOT: dotnetRoot}
  const calls = []
  const exec = (argv, {cwd}) => {
    calls.push({argv, cwd})
    const command = argv.slice(7), launch = Object.fromEntries(argv.slice(2, 7).map(word => word.split(/=(.*)/s).slice(0, 2)))
    const flag = name => command[command.indexOf(name) + 1]
    if (command[0] === 'dotnet' && command[1] === 'restore') {
      if (restoreWritesNuspec) put(launch.NUGET_PACKAGES, 'fixture.licence/1.2.3/fixture.licence.nuspec', '<package/>')
      return {status: 0, stdout: '', stderr: ''}
    }
    if (command[0] === 'dotnet' && command[1] === 'tool' && command[2] === 'restore') return {status: toolRestoreStatus, stdout: '', stderr: ''}
    if (command.includes('tooling/run-phase-4-gate.mjs')) return {status: 0, stdout: `${JSON.stringify(report(tree), null, 2)}\n`, stderr: ''}
    if (command[0] === 'dotnet' && command[1] === 'test') {
      put(flag('--results-directory'), 'run.trx', `<TestRun><Results><UnitTestResult testId="a" outcome="Passed" /></Results><TestDefinitions>
<UnitTest id="a"><TestMethod className="Harborline.Foo.Tests.BarTests" name="Refuses_unknown_kind" /></UnitTest></TestDefinitions></TestRun>`)
      return {status: 0, stdout: '', stderr: ''}
    }
    if (command[0] === 'pnpm' && command[1] === 'exec') {
      const name = command[command.indexOf('-t') + 1]
      const cases = name.includes('skips') ? `<testcase classname="slice.spec.ts" name="slice &gt; skips without control"><skipped/></testcase>`
        : `<testcase classname="slice.spec.ts" name="${escape(VITEST_NAME)}"></testcase>`
      writeFileSync(command.find(word => word.startsWith('--outputFile=')).slice(13), `<testsuites>${cases}</testsuites>`)
      return {status: 0, stdout: '', stderr: ''}
    }
    if (command[0] === 'dotnet' && command[1] === 'stryker') {
      const config = JSON.parse(readFileSync(flag('--config-file'), 'utf8'))['stryker-config']
      assert.deepEqual(config.mutate, ['Gate.cs'])
      assert.deepEqual(config.since, {enabled: false})
      assert.equal(config.thresholds.break, 0)
      put(flag('--output'), 'reports/mutation-report.json', JSON.stringify({files: {'/w/candidate/src/Harborline.Foo/Gate.cs': {mutants: [
        {id: '1', mutatorName: 'Equality mutation', status: 'Killed', killedBy: ['t1'], location: {start: {line: 1}}},
        {id: '2', mutatorName: 'Boolean mutation', status: 'Survived', location: {start: {line: 1}}}]}},
        testFiles: {'x': {tests: [{id: 't1', name: 'Harborline.Foo.Tests.BarTests.Refuses_unknown_kind'}]}}}))
      return {status: 0, stdout: '', stderr: ''}
    }
    if (command.includes('tooling/refresh-provenance-hashes.mjs')) return {status: 0, stdout: '0 record(s) read, 0 stale hash(es)\n', stderr: ''}
    return {status: 0, stdout: '', stderr: ''}
  }
  const out = resolve(temp, 'slice-acceptance-receipt')
  const run = () => runner.runAcceptance({env, candidateRoot: r.candidateRoot, harnessRoot: r.harnessRoot, out, workspaces: [r.top], exec,
    cpuCount: 4, nodePath: '/opt/node/bin/node', pnpmPath: '/opt/pnpm/bin/pnpm', home})
  return {...r, run, calls, out, tree, temp, home}
}

test('a run writes a receipt that records what ran, what did not, and nothing more (items 2-5, 13 and 27)', t => {
  const f = acceptance(t)
  const receipt = f.run()
  assert.equal(validateReceipt(receipt), receipt)
  // Item 2: every candidate command ran under env -i with exactly the five keys, and the gate got the switch.
  for (const {argv} of f.calls) {
    assert.deepEqual(argv.slice(0, 2), ['/usr/bin/env', '-i'])
    assert.deepEqual(argv.slice(2, 7).map(word => word.split('=')[0]), KEYS)
    assert.ok(!argv.slice(7).some(word => /^[A-Z_]+=/.test(word)))
  }
  // The feed and the restore come first, from the candidate, under the same launch.
  assert.deepEqual(f.calls.slice(0, 3).map(call => [call.argv.slice(7), call.cwd]), [
    [['/opt/node/bin/node', 'tooling/resolve-appshell-feed.mjs'], f.candidateRoot],
    [['dotnet', 'restore', 'Harborline.Platform.slnx'], f.candidateRoot],
    [['/opt/node/bin/node', 'tooling/run-phase-4-gate.mjs', '--without-dependency-ledger'], f.candidateRoot]])
  const gate = f.calls.find(call => call.argv.includes('tooling/run-phase-4-gate.mjs'))
  assert.deepEqual(gate.argv.slice(7), ['/opt/node/bin/node', 'tooling/run-phase-4-gate.mjs', '--without-dependency-ledger'])
  assert.equal(gate.cwd, f.candidateRoot)
  assert.deepEqual(receipt.launch.environmentKeys, KEYS)
  assert.deepEqual(receipt.licencePreflight, {checked: 1, missing: []})
  // Item 3.
  assert.deepEqual(receipt.candidate, {commit: f.C, tree: f.tree})
  assert.deepEqual(receipt.gate, {status: 'PASS_WITHOUT_DEPENDENCY_LEDGER', exitCode: 0, testedTree: f.tree, report: 'gate/phase4.json',
    steps: GATE_STEPS.map(id => ({id, passed: true}))})
  // Item 13.
  assert.deepEqual(receipt.run, {id: 4242, attempt: 2, event: 'workflow_dispatch', ref: 'refs/heads/main', actor: 'octo', sha: f.C,
    workflowRef: `${REPO}/.github/workflows/slice-acceptance.yml@refs/heads/main`})
  assert.deepEqual(receipt.harness, {repository: REPO, revision: f.C, landingCommit: f.L})
  // Items 4 and 10: entries from the result files; item 12: the odd name went to Vitest as one argument.
  const [result] = receipt.slices
  assert.equal(result.commitTested, f.C)
  assert.deepEqual(result.tests.map(test => [test.id, test.status]), [[DOTNET, 'passed'], [SKIPPED, 'not-run'], [ODD, 'passed']])
  assert.deepEqual(result.tests[0].entries, [{file: 'results/0/dotnet-1/run.trx', name: 'Harborline.Foo.Tests.BarTests.Refuses_unknown_kind', outcome: 'passed'}])
  // Vitest's -t matches the suite and test names joined by a space, as a regular expression, so the name is escaped.
  assert.ok(f.calls.some(call => call.argv.includes('slice quotes "and" \\$\\(id\\) stay data')))
  assert.deepEqual(result.mutants, [
    {id: MUTANT, status: 'Killed', killedBy: ['Harborline.Foo.Tests.BarTests.Refuses_unknown_kind'], report: 'mutation/0-1.json'},
    {id: NOT_RUN_MUTANT, status: 'NotRun', killedBy: [], report: null}])
  // Item 5: the merge-parent reconstruction over the paths the merge changed.
  assert.deepEqual(result.provenance, {base: f.B, merge: f.M, paths: ['src/Harborline.Foo/Gate.cs', 'tooling/removed-by-slice.txt'],
    command: ['/opt/node/bin/node', 'tooling/refresh-provenance-hashes.mjs', '--changed-from', f.B, '--check'], exitCode: 0,
    output: '0 record(s) read, 0 stale hash(es)\n'})
  const provenance = f.calls.find(call => call.argv.includes('tooling/refresh-provenance-hashes.mjs'))
  assert.notEqual(provenance.cwd, f.candidateRoot)
  assert.equal(f.cgit('worktree', 'list').split('\n').length, 1, 'the reconstruction worktree is removed')
  // Item 27: every absence, by name and reason.
  assert.deepEqual(receipt.notCovered.map(row => [row.scope, row.slice ?? null, row.name]), [
    ['gate-step', null, 'dependency-ledger'],
    ...GATE_STEPS.map(id => ['gate-step-tests', null, id]),
    ['test', 'T-1/one', SKIPPED],
    ['mutant', 'T-1/one', NOT_RUN_MUTANT]])
  assert.ok(receipt.notCovered.every(row => row.reason.length > 0))
  // The artifact: receipt, census and SHA256SUMS in sha256sum's format.
  const members = []
  const walk = (directory, prefix = '') => { for (const entry of readdirSync(directory, {withFileTypes: true})) {
    if (entry.isDirectory()) walk(resolve(directory, entry.name), `${prefix}${entry.name}/`); else members.push(`${prefix}${entry.name}`) } }
  walk(f.out)
  assert.deepEqual(members.sort(), ['SHA256SUMS', 'gate/phase4.json', 'mutation/0-1.json', 'results/0/dotnet-1/run.trx',
    'results/0/vitest-1.xml', 'results/0/vitest-2.xml', 'slice-acceptance-receipt.json'])
  assert.equal(readFileSync(resolve(f.out, 'SHA256SUMS'), 'utf8'), members.filter(name => name !== 'SHA256SUMS').sort()
    .map(name => `${hash(readFileSync(resolve(f.out, name)))}  ${name}\n`).join(''))
  assert.deepEqual(JSON.parse(readFileSync(resolve(f.out, 'slice-acceptance-receipt.json'), 'utf8')), receipt)
})

test('a failing gate step is recorded as not covered, never as a pass', t => {
  const f = acceptance(t, {report: tree => ({status: 'FAIL', subject: {testedTree: tree}, results: [{id: 'root-clean-install', passed: true},
    {id: 'npm-clean-install', passed: false, exitCode: 1}], stoppedAt: 'npm-clean-install', unreachedRequiredStepIds: [...AFTER_NPM, 'dependency-ledger']})})
  const receipt = f.run()
  assert.equal(receipt.gate.status, 'FAIL')
  assert.deepEqual(receipt.notCovered.filter(row => row.scope === 'gate-step').map(row => row.name), ['dependency-ledger', 'npm-clean-install', ...AFTER_NPM])
})

// phase4-step-runner.mjs interruptionDetails: the step the gate stopped at is in stoppedAt and not in
// unreachedRequiredStepIds. Without a result it still gets a row.
test('a step the gate stopped at without a result is recorded as not covered', t => {
  const f = acceptance(t, {report: tree => ({status: 'FAIL', subject: {testedTree: tree}, results: [{id: 'root-clean-install', passed: true, exitCode: 0}],
    stoppedAt: 'npm-clean-install', unreachedRequiredStepIds: AFTER_NPM})})
  const receipt = f.run()
  const rows = receipt.notCovered.filter(row => row.scope === 'gate-step')
  assert.deepEqual(rows.map(row => row.name), ['dependency-ledger', 'npm-clean-install', ...AFTER_NPM])
  assert.equal(rows[1].reason, 'the gate stopped at this step and recorded no result')
})

// defaultExec reports a nonzero exit and does not throw. A failed tool restore leaves the mutants NotRun, with its reason.
test('a failed dotnet tool restore runs no mutant and says why', t => {
  const f = acceptance(t, {toolRestoreStatus: 1})
  const receipt = f.run()
  assert.ok(!f.calls.some(call => call.argv.slice(7, 9).join(' ') === 'dotnet stryker'))
  assert.deepEqual(receipt.slices[0].mutants.find(mutant => mutant.id === MUTANT), {id: MUTANT, status: 'NotRun', killedBy: [], report: null})
  assert.deepEqual(receipt.notCovered.find(row => row.scope === 'mutant' && row.name === MUTANT),
    {scope: 'mutant', slice: 'T-1/one', name: MUTANT, reason: 'dotnet tool restore exited 1'})
  assert.equal(runner.defaultExec([process.execPath, '-e', 'process.exit(3)'], {cwd: f.top}).status, 3)
})

for (const [name, options, message] of [
  ['a gate that claims the full gate', {report: tree => ({status: 'PASS', subject: {testedTree: tree}, results: []})}, /full PASS/],
  ['a gate that tested another tree', {report: () => ({status: 'PASS_WITHOUT_DEPENDENCY_LEDGER', subject: {testedTree: 'a'.repeat(40)}, results: []})}, /another tree/],
  ['a gate that ran the ledger', {report: tree => ({status: 'FAIL', subject: {testedTree: tree}, results: [{id: 'dependency-ledger', passed: true}]})}, /ran the dependency-ledger step/],
  // A reused step did not run in this job, even if it passed before (run-phase-4-gate.mjs createReusableStepRunner).
  ['a gate that reused a step', {report: tree => ({status: 'PASS_WITHOUT_DEPENDENCY_LEDGER', subject: {testedTree: tree},
    results: [{id: 'root-clean-install', passed: true, exitCode: 0},
      {id: 'build', passed: true, exitCode: 0, durationMs: 0, reusedFrom: {evidence: 'docs/evidence/phase-4/gate.json', testedTree: 'b'.repeat(40), inputHash: 'c'.repeat(64)}}]})},
  /reused a step from recorded evidence/],
  ['missing licence metadata', {restoreWritesNuspec: false}, /licence preflight/],
]) test(`a run refuses ${name}`, t => {
  const f = acceptance(t, options)
  assert.throws(() => f.run(), message)
})

test('a run refuses a receipt directory that is not empty', t => {
  const f = acceptance(t)
  put(f.out, 'planted.json', '{}')
  assert.throws(() => f.run(), /must start empty/)
})

// Item 32: the switch is off by default, and nothing passes it but this runner. The step lists are literals from the
// record: gate-contract.mjs's comment says a headless gate neither runs nor requires the browser step gallery-gate.
const ALL_STEPS = ['root-clean-install', 'dependency-ledger', 'npm-clean-install', 'forms-contracts-clean-install',
  'rule-runtime-clean-install', 'rule-authoring-clean-install', 'copilot-contracts-clean-install', 'dotnet-restore',
  'generation-smoke', 'ui-spec-authority', 'catalog-preflight', 'tooling-selftests', 'sibling-package-origins',
  'prop-vocabulary', 'ui-gate-model', 'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers',
  'gallery-gate', 'release-receipt', 'catalog-final']
const HEADLESS_STEPS = ['root-clean-install', 'dependency-ledger', 'npm-clean-install', 'forms-contracts-clean-install',
  'rule-runtime-clean-install', 'rule-authoring-clean-install', 'copilot-contracts-clean-install', 'dotnet-restore',
  'generation-smoke', 'ui-spec-authority', 'catalog-preflight', 'tooling-selftests', 'sibling-package-origins',
  'prop-vocabulary', 'ui-gate-model', 'build', 'native-tests', 'perf-budgets', 'ui-shared-conformance', 'package-consumers',
  'release-receipt', 'catalog-final']

// gate-contract.mjs reads HARBORLINE_GATE_HEADLESS once, at import. A child process fixes the mode for each case.
const stepIdsWhen = headless => {
  const env = {...process.env}
  delete env.HARBORLINE_GATE_HEADLESS
  if (headless !== undefined) env.HARBORLINE_GATE_HEADLESS = headless
  const script = `const {gateStepIds} = await import(${JSON.stringify(new URL('../run-phase-4-gate.mjs', import.meta.url).href)})
const lists = [[], ['--phase4-lock-reentry'], ['--without-dependency-ledger']].map(extra => gateStepIds(['node', 'tooling/run-phase-4-gate.mjs', ...extra]))
process.stdout.write('\\n' + JSON.stringify(lists))`
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {env, encoding: 'utf8'}).split('\n').at(-1))
}

test('without the switch the gate requires every step, the ledger included; with it, every step but the ledger', () => {
  for (const [mode, steps] of [[undefined, ALL_STEPS], ['0', ALL_STEPS], ['1', HEADLESS_STEPS]]) {
    const [plain, reentry, switched] = stepIdsWhen(mode)
    assert.deepEqual(plain, steps, `HARBORLINE_GATE_HEADLESS=${mode}`)
    assert.deepEqual(reentry, steps, `HARBORLINE_GATE_HEADLESS=${mode}`)
    assert.deepEqual(switched, steps.filter(id => id !== 'dependency-ledger'), `HARBORLINE_GATE_HEADLESS=${mode}`)
  }
  // In this process the mode is whatever the environment set, and the export agrees with one of the two lists.
  assert.ok([ALL_STEPS, HEADLESS_STEPS].some(steps => JSON.stringify(gateStepIds(['node'])) === JSON.stringify(steps)))
  const gate = readFileSync(new URL('../run-phase-4-gate.mjs', import.meta.url), 'utf8')
  assert.equal(gate.match(/run\('dependency-ledger'/g).length, 1)
  assert.match(gate, /\n {6}if \(!withoutLedger\) run\('dependency-ledger', process\.execPath, \['tooling\/dependency-ledger\.mjs'\], root\)\n/)
  assert.match(gate, /status: passed \? \(withoutLedger \? 'PASS_WITHOUT_DEPENDENCY_LEDGER' : 'PASS'\) : 'FAIL',/)
  // With the switch no step is reused. The choice sits inside the gate's main, so only its text can pin it here. The
  // behaviour of a null previous pass is the next test.
  assert.equal(gate.match(/= createReusableStepRunner\(\{/g).length, 1)
  assert.match(gate, /\n {8}testedTree, previousPass: executionBoundary \|\| withoutLedger \? null : previousPass, results, reports, run\}\)\n/)
  const workflows = new URL('../../.github/workflows/', import.meta.url)
  for (const name of readdirSync(workflows)) assert.doesNotMatch(readFileSync(new URL(name, workflows), 'utf8'), /without-dependency-ledger/, name)
})

// The gate's reuse policy, run for real: a matching recorded pass is reused, and the null previous pass the switch
// selects runs the step fresh. The reports are distinct literals, so the path taken is visible.
test('with no previous pass the gate runs a step fresh, even when recorded evidence would match', () => {
  const recorded = {gate: {schemaVersion: 3, phase: 4, status: 'PASS', subject: {testedTree: 'prior-tree'},
    results: [{id: 'build', passed: true, exitCode: 0, durationMs: 9, inputHash: 'same-inputs', report: {fresh: false}}]}}
  const runWith = previousPass => {
    const results = [], reports = new Map(), ran = []
    const run = id => { ran.push(id); results.push({id, passed: true, exitCode: 0, report: {fresh: true}}); return {fresh: true} }
    const runReusable = createReusableStepRunner({env: {}, repositoryRoot: '/fixture', testedTree: 'current-tree', previousPass,
      results, reports, run, hashInputs: () => 'same-inputs', decideReuse: decideStepReuse})
    return {report: runReusable('build', 'node', ['build']), ran, results}
  }
  const reused = runWith(recorded)
  assert.deepEqual(reused.report, {fresh: false})
  assert.deepEqual(reused.ran, [])
  assert.equal(reused.results[0].durationMs, 0)
  assert.equal(reused.results[0].reusedFrom.testedTree, 'prior-tree')
  const fresh = runWith(null)
  assert.deepEqual(fresh.report, {fresh: true})
  assert.deepEqual(fresh.ran, ['build'])
  // The gate writes its report as JSON, where the fresh step carries no reusedFrom key at all.
  assert.ok(JSON.parse(JSON.stringify(fresh.results)).every(result => !Object.hasOwn(result, 'reusedFrom')))
  assert.ok(Object.hasOwn(JSON.parse(JSON.stringify(reused.results))[0], 'reusedFrom'))
})
