#!/usr/bin/env node
// Hosted slice acceptance, the runner (control T-1358/hosted-acceptance-receipt, Step A; ADR-0221 decisions 1 and 2).
//
// Called by .github/workflows/slice-acceptance-run.yml, from the harness checkout (the acceptance workflow's own
// revision), with the candidate in a separate checkout. Nothing on main calls that workflow yet (Step B).
//
// It refuses, before running any candidate code, unless: the run is a dispatch on refs/heads/main of
// harborline-platform through the slice-acceptance caller; the runner is a standard hosted Linux runner; no Control
// input or checkout reached the job; the candidate is on main and contains the commit that landed this file (so its
// own gate has the ledger switch); and each slice's merge is in the candidate's history with its base as first parent.
//
// Then, in the candidate checkout and always under `/usr/bin/env -i` with exactly PATH, HOME, TMPDIR, DOTNET_ROOT
// and NUGET_PACKAGES (T-594 "Cleared-environment gate evidence", without the Control key):
//   1. builds the pinned app-shell feed the gate requires, restores the solution into the fresh NuGet cache and checks
//      the licence metadata is there (licence preflight);
//   2. runs the candidate's own gate with --without-dependency-ledger (the ledger runs in a main-side job);
//   3. for each slice: its focused tests with result files (TRX, JUnit), its named Stryker.NET mutants, and the
//      provenance check as a merge-parent reconstruction over the paths the slice's merge changed;
// and writes the receipt, its result files and SHA256SUMS. The receipt lists every step, test and mutant that did not
// run or that skipped, with the tool's reason, and can never read as covering one of them.
//
// Inputs reach this script only as data in environment variables (SLICE_ACCEPTANCE_CANDIDATE, SLICE_ACCEPTANCE_SLICES)
// and are checked for form by parseInputs. Control compares the recorded values with the slice records.
import {execFileSync, spawnSync} from 'node:child_process'
import {cpus, homedir} from 'node:os'
import {existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync} from 'node:fs'
import {dirname, isAbsolute, posix, relative, resolve, sep} from 'node:path'
import {isDeepStrictEqual} from 'node:util'

import {LAUNCH_KEYS, LEDGER_STEP, LEDGER_SWITCH, RAN_MUTANT, RECEIPT_FILE, REPOSITORY, SOURCE_EVENT, SOURCE_REF,
  SOURCE_WORKFLOW, canonicalReceipt, parseInputs, parseMutantId, parseTestId, sha256, sha256Sums, testStatus} from './gates/slice-acceptance-receipt.mjs'

const OBJECT_ID = /^[0-9a-f]{40}$/
const DECIMAL = /^[1-9][0-9]{0,15}$/
const SOLUTION = 'Harborline.Platform.slnx'
const LANDING_FILE = 'tooling/run-slice-acceptance.mjs'
const TEST_PROJECT = /Include="(Microsoft\.NET\.Test\.Sdk|xunit|MSTest[\w.]*|NUnit)"/
const refuse = message => { throw new Error(`slice acceptance refused: ${message}`) }
const need = (condition, message) => { if (!condition) refuse(message) }

export const git = (root, ...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
  stdio: ['ignore', 'pipe', 'pipe']}).trim()
const isAncestor = (root, ancestor, descendant) =>
  spawnSync('git', ['merge-base', '--is-ancestor', ancestor, descendant], {cwd: root, stdio: 'ignore'}).status === 0

// The run's own context, from GitHub's runner variables, and the two inputs. A workflow `if` and the inputs are not
// proof of anything; the signer re-reads the run from GitHub before it attests. This only stops a wrong run early.
export function admit(env, {cpuCount = cpus().length} = {}) {
  need(env.GITHUB_REPOSITORY === REPOSITORY, 'the run is not in harborline-platform')
  need(env.GITHUB_REF === SOURCE_REF, 'the run was not dispatched from refs/heads/main')
  need(env.GITHUB_EVENT_NAME === SOURCE_EVENT, 'the run was not started by workflow_dispatch')
  need(env.GITHUB_WORKFLOW_REF === `${REPOSITORY}/${SOURCE_WORKFLOW}@${SOURCE_REF}`, 'the run was not started by the slice-acceptance caller')
  need(env.HARNESS_REPOSITORY === REPOSITORY && OBJECT_ID.test(env.HARNESS_REVISION ?? ''), 'harness revision missing or malformed')
  need(env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux', 'only a GitHub-hosted Linux runner is admitted')
  // A standard ubuntu-latest runner for a public repository has four processors; a larger runner is billed.
  need(cpuCount <= 4, `a larger runner is refused (${cpuCount} processors)`)
  need(DECIMAL.test(env.GITHUB_RUN_ID ?? '') && DECIMAL.test(env.GITHUB_RUN_ATTEMPT ?? '') && OBJECT_ID.test(env.GITHUB_SHA ?? '')
    && typeof env.GITHUB_ACTOR === 'string' && env.GITHUB_ACTOR.length > 0, 'run identity malformed')
  const control = Object.keys(env).filter(key => /CONTROL|SECRET|PINS_TOKEN|APP_KEY/i.test(key))
  need(!control.length, `a Control input or secret reached the acceptance job: ${control.join(', ')}`)
  const inputs = parseInputs({candidate: env.SLICE_ACCEPTANCE_CANDIDATE, slices: env.SLICE_ACCEPTANCE_SLICES})
  return {
    run: {id: Number(env.GITHUB_RUN_ID), attempt: Number(env.GITHUB_RUN_ATTEMPT), event: env.GITHUB_EVENT_NAME,
      ref: env.GITHUB_REF, actor: env.GITHUB_ACTOR, sha: env.GITHUB_SHA, workflowRef: env.GITHUB_WORKFLOW_REF},
    harness: {repository: env.HARNESS_REPOSITORY, revision: env.HARNESS_REVISION},
    inputs,
  }
}

// ADR-0198 decisions 1 and 2: no job that runs candidate code holds Control. Refuse any checkout of it.
export function refuseControlCheckouts(directories) {
  for (const directory of directories) {
    if (!existsSync(directory)) continue
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      if (!entry.isDirectory()) continue
      const path = resolve(directory, entry.name)
      need(!/harborline-control/i.test(entry.name), `a Control checkout is present: ${entry.name}`)
      if (!existsSync(resolve(path, '.git'))) continue
      const remotes = spawnSync('git', ['config', '--get-regexp', '^remote\\..*\\.url$'], {cwd: path, encoding: 'utf8'}).stdout ?? ''
      need(!/harborline-control/i.test(remotes), `a Control checkout is present: ${entry.name}`)
    }
  }
}

// The commit on main's first-parent history that added this file. A candidate without it has no ledger switch in its
// own gate, so it is refused (slice item 38). Needs the harness checkout's history.
export function landingCommit(harnessRoot, revision) {
  need(git(harnessRoot, 'rev-parse', 'HEAD') === revision, 'harness checkout differs from the harness revision')
  need(git(harnessRoot, 'status', '--porcelain', '--untracked-files=all') === '', 'harness checkout is dirty')
  const added = git(harnessRoot, 'log', '--first-parent', '--diff-filter=A', '--format=%H', revision, '--', LANDING_FILE)
    .split('\n').filter(Boolean)
  need(added.length === 1 && OBJECT_ID.test(added[0]), 'the commit that landed slice acceptance is not identifiable in the harness history')
  return added[0]
}

export function checkCandidate({root, candidate, landing, harnessRevision, dispatch, slices, main = 'refs/remotes/origin/main'}) {
  need(git(root, 'rev-parse', 'HEAD') === candidate, 'candidate checkout differs from the candidate')
  need(spawnSync('git', ['rev-parse', '--verify', '--quiet', main], {cwd: root, stdio: 'ignore'}).status === 0, 'no main history to check against')
  need(isAncestor(root, candidate, main), 'the candidate is not on main')
  // The signer refuses the same at signing. Checking it here stops the run before any candidate code runs.
  need(OBJECT_ID.test(dispatch ?? '') && isAncestor(root, candidate, dispatch), 'the candidate is not an ancestor of the dispatch commit')
  need(isAncestor(root, harnessRevision, main), 'the harness revision is not on main')
  need(isAncestor(root, landing, candidate), 'the candidate does not contain the commit that landed slice acceptance')
  const tree = git(root, 'rev-parse', `${candidate}^{tree}`)
  need(git(root, 'write-tree') === tree, 'the candidate index differs from the candidate tree')
  for (const slice of slices) {
    need(isAncestor(root, slice.merge, candidate), `${slice.id}: the merge is not in the candidate's history`)
    need(git(root, 'rev-parse', `${slice.merge}^1`) === slice.base, `${slice.id}: the base is not the merge's first parent`)
  }
  return {commit: candidate, tree}
}

const inside = (path, root) => { const within = relative(root, path); return within === '' || (!within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within)) }

// Exactly the five keys, built deliberately: never the caller's PATH, never a directory inside either checkout.
export function clearedEnvironment({home, tmpdir, dotnetRoot, nugetPackages, nodePath, pnpmPath, checkouts}) {
  for (const value of [home, tmpdir, dotnetRoot, nugetPackages, nodePath, pnpmPath]) need(isAbsolute(value ?? ''), 'launch paths must be absolute')
  const path = [...new Set([dirname(nodePath), dirname(pnpmPath), dotnetRoot,
    '/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin'])]
  for (const directory of [...path, home, tmpdir, nugetPackages]) {
    need(isAbsolute(directory ?? '') && !checkouts.some(root => inside(directory, root)), `launch directory refused: ${directory}`)
  }
  need(existsSync(resolve(dotnetRoot, 'dotnet')), 'DOTNET_ROOT holds no dotnet')
  return assertCleared({DOTNET_ROOT: dotnetRoot, HOME: home, NUGET_PACKAGES: nugetPackages, PATH: path.join(':'), TMPDIR: tmpdir})
}

export function assertCleared(env) {
  need(isDeepStrictEqual(Object.keys(env).sort(), LAUNCH_KEYS), `the launch environment must hold exactly ${LAUNCH_KEYS.join(', ')}`)
  for (const key of LAUNCH_KEYS) need(typeof env[key] === 'string' && env[key].length > 0 && !/[\0\r\n]/.test(env[key]), `${key} malformed`)
  return env
}

export const clearedCommand = (env, argv) => ['/usr/bin/env', '-i', ...LAUNCH_KEYS.map(key => `${key}=${assertCleared(env)[key]}`), ...argv]

const attribute = (text, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(text)?.[1]
const unescape = value => value?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

// Every statically versioned external central pin must already have its nuspec in the launch cache before the gate
// (T-594; ADR-0086 decision 5). The pins are read as data from the candidate's Directory.Packages.props. NuGet's
// global packages folder lowercases the id folder, the version folder and the nuspec file name.
export function licencePreflight({root, nugetPackages, home}) {
  const props = readFileSync(resolve(root, 'Directory.Packages.props'), 'utf8')
  const pins = (props.match(/<PackageVersion\b[^>]*\/>/g) ?? []).map(line => ({id: attribute(line, 'Include'), version: attribute(line, 'Version')}))
    .filter(pin => pin.id && pin.version && !pin.id.startsWith('Harborline.') && !pin.version.includes('$'))
  const missing = pins.filter(pin => ![nugetPackages, resolve(home, '.nuget', 'packages')]
    .some(base => existsSync(resolve(base, pin.id.toLowerCase(), pin.version.toLowerCase(), `${pin.id.toLowerCase()}.nuspec`))))
    .map(pin => `${pin.id} ${pin.version}`)
  return {checked: pins.length, missing}
}

// TRX: each UnitTestResult joined to its UnitTest definition's TestMethod className and name.
export function trxEntries(xml) {
  const methods = new Map()
  for (const match of xml.matchAll(/<UnitTest\b([^>]*)>([\s\S]*?)<\/UnitTest>/g)) {
    const method = /<TestMethod\b([^>]*)\/?>/.exec(match[2])?.[1] ?? ''
    const className = unescape(attribute(method, 'className')), name = unescape(attribute(method, 'name'))
    methods.set(attribute(match[1], 'id'), name?.startsWith(`${className}.`) ? name : `${className}.${name}`)
  }
  return [...xml.matchAll(/<UnitTestResult\b([^>]*?)(?:\/>|>([\s\S]*?)<\/UnitTestResult>)/g)].map(match => ({
    name: methods.get(attribute(match[1], 'testId')) ?? '',
    outcome: String(attribute(match[1], 'outcome') ?? 'missing').toLowerCase(),
    message: unescape(/<Message>([\s\S]*?)<\/Message>/.exec(match[2] ?? '')?.[1]?.trim()),
  }))
}

// JUnit as Vitest writes it: classname is the file relative to the package, name is the full test name.
export function junitEntries(xml) {
  return [...xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)].map(match => {
    const body = match[2] ?? ''
    const skipped = /<skipped\b([^>]*)\/?>/.exec(body), failure = /<(?:failure|error)\b/.test(body)
    return {file: unescape(attribute(match[1], 'classname')), name: unescape(attribute(match[1], 'name')),
      outcome: failure ? 'failed' : skipped ? 'skipped' : 'passed', message: unescape(skipped ? attribute(skipped[1], 'message') : undefined)}
  })
}

const files = (root, pattern) => git(root, 'ls-files', '-z', `:(glob)${pattern}`).split('\0').filter(Boolean)
const walk = directory => readdirSync(directory, {withFileTypes: true}).flatMap(entry =>
  entry.isDirectory() ? walk(resolve(directory, entry.name)) : [resolve(directory, entry.name)])
const regexEscape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function dotnetGroups(root, tests) {
  const projects = files(root, '**/*.csproj').filter(path => TEST_PROJECT.test(readFileSync(resolve(root, path), 'utf8')))
  const groups = new Map()
  for (const test of tests) {
    const name = parseTestId(test).name
    const owner = projects.filter(path => name.startsWith(`${posix.basename(path, '.csproj')}.`))
      .sort((a, b) => posix.basename(b).length - posix.basename(a).length)[0] ?? SOLUTION
    groups.set(owner, [...(groups.get(owner) ?? []), test])
  }
  return groups
}

function vitestPackage(root, file) {
  for (let directory = posix.dirname(file); directory !== '.'; directory = posix.dirname(directory)) {
    const manifest = resolve(root, directory, 'package.json')
    if (!existsSync(manifest)) continue
    const json = JSON.parse(readFileSync(manifest, 'utf8'))
    if (json.devDependencies?.vitest || json.dependencies?.vitest) return directory
  }
  return undefined
}

// One slice's focused tests. Entries come only from the result files the tools wrote in this run.
function focusedTests({root, slice, index, out, launch, exec}) {
  const results = new Map(slice.tests.map(test => [test, {entries: [], reason: 'no result entry for this test in the result files'}]))
  const record = (test, entry, file) => results.get(test).entries.push({file, name: entry.name, outcome: entry.outcome,
    ...(entry.message ? {message: entry.message} : {})})
  const dotnet = slice.tests.filter(test => parseTestId(test).runner === 'dotnet')
  let group = 0
  for (const [project, tests] of dotnetGroups(root, dotnet)) {
    const directory = resolve(out, 'results', String(index), `dotnet-${group += 1}`)
    mkdirSync(directory, {recursive: true})
    const filter = tests.map(test => `FullyQualifiedName=${parseTestId(test).name}`).join('|')
    exec(clearedCommand(launch, ['dotnet', 'test', project, '--filter', filter, '--logger', 'trx', '--results-directory', directory]), {cwd: root})
    for (const path of walk(directory).filter(path => path.endsWith('.trx'))) {
      const relativePath = relative(out, path).split(sep).join('/')
      for (const entry of trxEntries(readFileSync(path, 'utf8'))) {
        const test = tests.find(candidate => parseTestId(candidate).name === entry.name.replace(/\(.*$/s, ''))
        if (test) record(test, entry, relativePath)
      }
    }
  }
  slice.tests.filter(test => parseTestId(test).runner === 'vitest').forEach((test, position) => {
    const {file, name} = parseTestId(test)
    const owner = vitestPackage(root, file)
    if (!owner) { results.get(test).reason = 'no Vitest package owns the test file'; return }
    const packageRoot = resolve(root, owner), output = resolve(out, 'results', String(index), `vitest-${position + 1}.xml`)
    mkdirSync(dirname(output), {recursive: true})
    if (!existsSync(resolve(packageRoot, 'node_modules'))) exec(clearedCommand(launch, ['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts']), {cwd: packageRoot})
    exec(clearedCommand(launch, ['pnpm', 'exec', 'vitest', 'run', posix.relative(owner, file), '-t', regexEscape(name.split(' > ').join(' ')),
      '--reporter=junit', `--outputFile=${output}`]), {cwd: packageRoot})
    if (!existsSync(output)) { results.get(test).reason = 'Vitest wrote no result file'; return }
    for (const entry of junitEntries(readFileSync(output, 'utf8'))) {
      if (entry.file === posix.relative(owner, file) && entry.name === name) record(test, entry, relative(out, output).split(sep).join('/'))
    }
  })
  return slice.tests.map(test => {
    const {entries, reason} = results.get(test)
    const status = testStatus(entries)
    const why = entries.find(entry => entry.outcome !== 'passed' && entry.outcome !== 'failed')
    return {id: test, status, entries: entries.map(({file, name, outcome}) => ({file, name, outcome})),
      reason: status !== 'not-run' ? undefined : why ? `${why.outcome}${why.message ? `: ${why.message}` : ''}` : reason}
  })
}

function owningProject(root, file) {
  const tracked = files(root, '**/*.csproj')
  for (let directory = posix.dirname(file); directory !== '.'; directory = posix.dirname(directory)) {
    const here = tracked.filter(path => posix.dirname(path) === directory)
    if (here.length === 1) return here[0]
    if (here.length > 1) return undefined
  }
  return undefined
}

function strykerTarget(root, project) {
  const configs = files(root, '**/stryker-config.json').filter(path => !path.startsWith('docs/'))
  const tracked = files(root, '**/*.csproj')
  const matches = configs.flatMap(path => {
    const config = JSON.parse(readFileSync(resolve(root, path), 'utf8'))['stryker-config'] ?? {}
    const test = tracked.filter(candidate => posix.dirname(candidate) === posix.dirname(path))
    if (config.project !== posix.basename(project) || test.length !== 1) return []
    const references = [...readFileSync(resolve(root, test[0]), 'utf8').matchAll(/<ProjectReference\s+Include="([^"]+)"/g)]
      .map(match => posix.normalize(`${posix.dirname(test[0])}/${match[1].replaceAll('\\', '/')}`))
    return references.includes(project) ? [{test: test[0], config}] : []
  })
  return matches.length === 1 ? matches[0] : undefined
}

// One slice's named mutants, Stryker.NET only, each project run once over the named files, as
// tooling/stryker.mjs mutateProject runs a project: its own config, `since` off, an explicit mutate list, break 0.
function namedMutants({root, slice, index, out, launch, exec, tmpdir, toolsRestored}) {
  const rows = new Map(slice.mutants.map(mutant => [mutant, {status: 'NotRun', killedBy: [], report: null,
    reason: 'this runner runs Stryker.NET mutants in .cs files only'}]))
  const byProject = new Map()
  for (const mutant of slice.mutants) {
    const {file} = parseMutantId(mutant)
    if (!file.endsWith('.cs')) continue
    const project = owningProject(root, file), target = project && strykerTarget(root, project)
    if (!target) { rows.get(mutant).reason = 'no single stryker-config.json mutates the project that owns the file'; continue }
    byProject.set(target.test, {...target, project, mutants: [...(byProject.get(target.test)?.mutants ?? []), mutant]})
  }
  let run = 0
  for (const {test, config, project, mutants} of byProject.values()) {
    // exec reports a nonzero exit and does not throw, so a failed restore leaves these mutants NotRun with its reason.
    if (!toolsRestored.done) {
      const restored = exec(clearedCommand(launch, ['dotnet', 'tool', 'restore']), {cwd: root})
      toolsRestored.done = restored.status === 0
      if (!toolsRestored.done) {
        for (const mutant of mutants) rows.get(mutant).reason = `dotnet tool restore exited ${restored.status ?? 'without a status'}`
        continue
      }
    }
    const work = resolve(tmpdir, `stryker-${index}-${run += 1}`), output = resolve(work, 'output')
    mkdirSync(output, {recursive: true})
    const mutate = [...new Set(mutants.map(mutant => posix.relative(posix.dirname(project), parseMutantId(mutant).file)))]
    writeFileSync(resolve(work, 'stryker-config.json'), JSON.stringify({'stryker-config': {...config, since: {enabled: false},
      mutate, reporters: ['json'], thresholds: {...config.thresholds, break: 0}}}, null, 2))
    exec(clearedCommand(launch, ['dotnet', 'stryker', '--config-file', resolve(work, 'stryker-config.json'), '--output', output]),
      {cwd: resolve(root, posix.dirname(test))})
    const reportPath = resolve(output, 'reports', 'mutation-report.json')
    if (!existsSync(reportPath)) { for (const mutant of mutants) rows.get(mutant).reason = 'Stryker wrote no report'; continue }
    const kept = `mutation/${index}-${run}.json`
    mkdirSync(resolve(out, 'mutation'), {recursive: true})
    writeFileSync(resolve(out, kept), readFileSync(reportPath))
    const report = JSON.parse(readFileSync(reportPath, 'utf8'))
    const names = new Map(Object.values(report.testFiles ?? {}).flatMap(file => file.tests ?? []).map(test => [test.id, test.name]))
    for (const mutant of mutants) {
      const {file, line, mutator} = parseMutantId(mutant)
      const found = Object.entries(report.files ?? {}).filter(([path]) => `/${path.replaceAll('\\', '/')}`.endsWith(`/${file}`))
        .flatMap(([, entry]) => entry.mutants ?? []).filter(row => row.location?.start?.line === line && row.mutatorName === mutator)
      const statuses = [...new Set(found.map(row => row.status))]
      const row = rows.get(mutant)
      row.report = kept
      if (!found.length) { row.status = 'NotFound'; row.reason = 'no mutant at this file, line and mutator in the report'; continue }
      if (statuses.length > 1) { row.status = 'Ambiguous'; row.reason = `${found.length} mutants match, with statuses ${statuses.join(', ')}`; continue }
      row.status = statuses[0]
      row.killedBy = ['Killed', 'Timeout'].includes(row.status) ? [...new Set(found.flatMap(item => item.killedBy ?? []).map(id => names.get(id) ?? id))].sort() : []
      row.reason = RAN_MUTANT.includes(row.status) ? undefined : (found.find(item => item.statusReason)?.statusReason ?? row.status)
    }
  }
  return slice.mutants.map(mutant => ({id: mutant, ...rows.get(mutant)}))
}

// The slice's changed paths staged on its merge parent, then the provenance check over them: the merge-parent
// reconstruction T-730/blazor-promotion-refusal-pointers and T-601/terminal-census-proof recorded. It does not
// check paths that later commits changed.
function provenance({root, slice, index, launch, exec, tmpdir, node}) {
  const paths = git(root, 'diff', '--name-only', '-z', '--no-renames', slice.base, slice.merge).split('\0').filter(Boolean)
  const work = resolve(tmpdir, `provenance-${index}`)
  git(root, 'worktree', 'add', '--detach', '--quiet', work, slice.base)
  try {
    const present = new Set(paths.length ? git(root, 'ls-tree', '-r', '-z', '--name-only', slice.merge, '--', ...paths).split('\0').filter(Boolean) : [])
    const kept = paths.filter(path => present.has(path)), removed = paths.filter(path => !present.has(path))
    if (kept.length) git(work, 'checkout', slice.merge, '--', ...kept)
    if (removed.length) git(work, 'rm', '-q', '--ignore-unmatch', '--', ...removed)
    const command = [node, 'tooling/refresh-provenance-hashes.mjs', '--changed-from', slice.base, '--check']
    const result = exec(clearedCommand(launch, command), {cwd: work})
    return {base: slice.base, merge: slice.merge, paths, command, exitCode: result.status ?? 1,
      output: `${result.stdout ?? ''}${result.stderr ?? ''}`.slice(-65536)}
  } finally {
    git(root, 'worktree', 'remove', '--force', work)
  }
}

export function defaultExec(argv, {cwd}) {
  const result = spawnSync(argv[0], argv.slice(1), {cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024})
  return {status: result.error ? 1 : result.status, stdout: result.stdout ?? '', stderr: `${result.stderr ?? ''}${result.error?.message ?? ''}`}
}

// The whole run. `exec` runs every candidate command, each already wrapped in the cleared launch.
export function runAcceptance({env, candidateRoot, harnessRoot, out, workspaces = [], exec = defaultExec, cpuCount,
  nodePath = process.execPath, pnpmPath, home = homedir()}) {
  const context = admit(env, {cpuCount})
  refuseControlCheckouts(workspaces)
  const landing = landingCommit(harnessRoot, context.harness.revision)
  const {candidate, slices} = context.inputs
  const subject = checkCandidate({root: candidateRoot, candidate, landing, harnessRevision: context.harness.revision,
    dispatch: context.run.sha, slices})
  mkdirSync(out, {recursive: true})
  need(readdirSync(out).length === 0, 'receipt directory must start empty')
  const temp = env.RUNNER_TEMP
  need(isAbsolute(temp ?? ''), 'RUNNER_TEMP missing')
  const tmpdir = mkdtempSync(resolve(temp, 'slice-acceptance-tmp-')), nugetPackages = mkdtempSync(resolve(temp, 'slice-acceptance-nuget-'))
  const launch = clearedEnvironment({home, tmpdir, dotnetRoot: env.DOTNET_ROOT, nugetPackages, nodePath,
    pnpmPath, checkouts: [candidateRoot, harnessRoot]})
  // The gate's host prerequisite: the pinned app-shell feed in HOME's cache. The gate refuses to start without it and
  // names this command; it runs here from the candidate, under the same cleared launch.
  exec(clearedCommand(launch, [nodePath, 'tooling/resolve-appshell-feed.mjs']), {cwd: candidateRoot})
  exec(clearedCommand(launch, ['dotnet', 'restore', SOLUTION]), {cwd: candidateRoot})
  const licence = licencePreflight({root: candidateRoot, nugetPackages, home})
  need(licence.missing.length === 0, `licence preflight: nuspec metadata missing for ${licence.missing.join(', ')}`)
  const gateCommand = clearedCommand(launch, [nodePath, 'tooling/run-phase-4-gate.mjs', LEDGER_SWITCH])
  const gateRun = exec(gateCommand, {cwd: candidateRoot})
  let report
  try { report = JSON.parse(gateRun.stdout) } catch { refuse('the gate wrote no report, so the tested tree is unknown') }
  need(report?.subject?.testedTree === subject.tree, 'the gate tested another tree')
  need(report.status !== 'PASS', 'the gate reported a full PASS, so it did not honour the ledger switch')
  need(!(report.results ?? []).some(step => step.id === LEDGER_STEP), 'the gate ran the dependency-ledger step')
  need(!(report.results ?? []).some(step => Object.hasOwn(step ?? {}, 'reusedFrom')),
    'the gate reused a step from recorded evidence, so that step did not run in this job')
  mkdirSync(resolve(out, 'gate'), {recursive: true})
  writeFileSync(resolve(out, 'gate', 'phase4.json'), gateRun.stdout)
  const steps = (report.results ?? []).map(step => ({id: step.id, passed: step.passed === true}))
  const notCovered = [{scope: 'gate-step', name: LEDGER_STEP,
    reason: `not run in the acceptance job: the gate ran with ${LEDGER_SWITCH}, and the ledger belongs to a main-side job`}]
  for (const step of (report.results ?? []).filter(step => step.passed !== true))
    notCovered.push({scope: 'gate-step', name: step.id, reason: `did not pass (exit ${step.exitCode ?? 'unknown'})`})
  // The gate names the step it stopped at in stoppedAt and leaves it out of unreachedRequiredStepIds
  // (phase4-step-runner.mjs interruptionDetails). A step there without a result gets its own row.
  if (typeof report.stoppedAt === 'string' && report.stoppedAt !== LEDGER_STEP && !steps.some(step => step.id === report.stoppedAt))
    notCovered.push({scope: 'gate-step', name: report.stoppedAt, reason: 'the gate stopped at this step and recorded no result'})
  for (const id of report.unreachedRequiredStepIds ?? []) if (id !== LEDGER_STEP && !steps.some(step => step.id === id))
    notCovered.push({scope: 'gate-step', name: id, reason: 'not reached'})
  for (const step of steps) notCovered.push({scope: 'gate-step-tests', name: step.id,
    reason: 'per-test outcomes not recorded: the runner reads no result files from this step'})
  const toolsRestored = {done: false}
  const sliceResults = slices.map((slice, index) => {
    const tests = focusedTests({root: candidateRoot, slice, index, out, launch, exec})
    const mutants = namedMutants({root: candidateRoot, slice, index, out, launch, exec, tmpdir, toolsRestored})
    for (const test of tests) if (test.status === 'not-run') notCovered.push({scope: 'test', slice: slice.id, name: test.id, reason: test.reason})
    for (const mutant of mutants) if (!RAN_MUTANT.includes(mutant.status)) notCovered.push({scope: 'mutant', slice: slice.id, name: mutant.id, reason: mutant.reason})
    return {id: slice.id, merge: slice.merge, base: slice.base, commitTested: candidate,
      tests: tests.map(({id, status, entries}) => ({id, status, entries})),
      mutants: mutants.map(({id, status, killedBy, report: kept}) => ({id, status, killedBy, report: kept})),
      provenance: provenance({root: candidateRoot, slice, index, launch, exec, tmpdir, node: nodePath})}
  })
  need(git(candidateRoot, 'rev-parse', 'HEAD') === candidate && git(candidateRoot, 'write-tree') === subject.tree,
    'the candidate checkout changed its commit or index during the run')
  const bytes = new Map(walk(out).map(path => [relative(out, path).split(sep).join('/'), readFileSync(path)]))
  const receipt = {schemaVersion: 1, kind: 'slice-acceptance', repository: REPOSITORY, run: context.run,
    harness: {...context.harness, landingCommit: landing}, candidate: subject, inputs: context.inputs,
    launch: {environmentKeys: LAUNCH_KEYS, environment: launch, command: gateCommand}, licencePreflight: licence,
    gate: {status: gateRun.status === 0 && report.status === 'PASS_WITHOUT_DEPENDENCY_LEDGER' ? report.status : 'FAIL',
      exitCode: gateRun.status ?? 1, testedTree: report.subject.testedTree, report: 'gate/phase4.json', steps},
    slices: sliceResults, notCovered,
    files: [...bytes].map(([path, content]) => ({path, sha256: sha256(content)})).sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))}
  const text = canonicalReceipt(receipt)
  writeFileSync(resolve(out, RECEIPT_FILE), text)
  bytes.set(RECEIPT_FILE, Buffer.from(text))
  writeFileSync(resolve(out, 'SHA256SUMS'), sha256Sums(bytes))
  return receipt
}

if (import.meta.main) {
  try {
    const workspace = process.env.GITHUB_WORKSPACE
    need(isAbsolute(workspace ?? ''), 'GITHUB_WORKSPACE missing')
    const pnpm = spawnSync('bash', ['-c', 'command -v pnpm'], {encoding: 'utf8'}).stdout.trim()
    need(isAbsolute(pnpm) && lstatSync(pnpm), 'pnpm not found')
    const receipt = runAcceptance({env: process.env, candidateRoot: resolve(workspace, 'candidate'), harnessRoot: resolve(workspace, 'harness'),
      out: resolve(process.env.RUNNER_TEMP, 'slice-acceptance-receipt'), workspaces: [workspace, process.env.RUNNER_TEMP],
      nodePath: realpathSync(process.execPath), pnpmPath: pnpm})
    process.stdout.write(`${JSON.stringify({gate: receipt.gate.status, slices: receipt.slices.map(slice => slice.id),
      notCovered: receipt.notCovered.length})}\n`)
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exitCode = 1
  }
}
