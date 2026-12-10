#!/usr/bin/env node

import {assertPhase4SubjectUnchanged, projectPhase4InputEvidence, runPhase4InputAttempt} from './phase4-input-preflight.mjs'
import { execFileSync, spawnSync } from 'node:child_process'
import {existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import { cpus } from 'node:os'
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path'
import { fileURLToPath } from 'node:url'

import {decideStepReuse, evaluateStepStdout, hashStepInputs, loadPreviousPassEvidence} from './gate-step-evidence.mjs'
import { resolveAppshellFeed } from './resolve-appshell-feed.mjs'
import { resolveCommand, runnerEnvironment } from './resolve-command.mjs'
import { resolvePinnedDotnet } from './resolve-dotnet.mjs'
import {galleryReconciliationFailures, headless, recordPhase4Gate, requiredStepIds} from './gate-contract.mjs'
import {acquirePhase4GateLock} from './phase4-gate-lock.mjs'
import {boundedReport, gateErrorDetails, interruptionDetails, reportWasTruncated, runPhase4Step} from './phase4-step-runner.mjs'
import {loadModuleCatalog} from './module-catalog.mjs'
import {createPhase4ExecutionBoundary, mergePhase4ToolingProof, runPhase4HostReceiptProof} from './phase4-execution-boundary.mjs'

const controllerRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = process.env.HARBORLINE_ORCHESTRATION_REVISION && process.env.HARBORLINE_GATE_ROOT
  ? resolve(process.env.HARBORLINE_GATE_ROOT) : controllerRoot
// Importing the step runner must not acquire the gate lock or launch phase 4.
const orchestrationRoots = ['.config', 'scripts', 'tooling']
const orchestrationNames = new Set(['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'npm-shrinkwrap.json',
  'pnpm-workspace.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', '.npmrc', '.pnpmfile.cjs', '.yarnrc', '.yarnrc.yml',
  '.pnp.cjs', '.pnp.loader.mjs', 'global.json', '.node-version', '.nvmrc', '.globalconfig', '.editorconfig',
  'directory.build.props', 'directory.build.targets', 'directory.packages.props', 'nuget.config'])
const isOrchestrationPath = name => orchestrationRoots.some(root => name === root || name.startsWith(`${root}/`))
  || orchestrationNames.has(name.split('/').at(-1).toLowerCase())
  || /(?:\.runsettings|\.slnx|\.rsp)$/i.test(name)
  || /(?:^|\/)tsconfig(?:\.[\w-]+)?\.json$/i.test(name)
  || /(?:^|\/)(?:vite|vitest|playwright|eslint|postcss|tailwind)\.config\.(?:[cm]?[jt]s)$/i.test(name)
const orchestrationDigest = bytes => createHash('sha256').update(bytes).digest('hex')
const orchestrationGit = (root, args, options = {}) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], ...options,
})
const orchestrationAssert = (condition, reason) => {
  if (!condition) throw new Error(`trusted orchestration: ${reason}`)
}

if (import.meta.main && process.argv.includes('--prepare-trusted-orchestration')) {
  const offset = process.argv.indexOf('--prepare-trusted-orchestration')
  const repositoryRoot = resolve(process.argv[offset + 1]), revision = process.argv[offset + 2]
  const inventory = trustedOrchestrationInventory({repositoryRoot, sourceRoot: root, revision})
  applyTrustedOrchestration({repositoryRoot, sourceRoot: root, inventory})
  process.stdout.write(`${JSON.stringify(inventory)}\n`)
} else if (import.meta.main) {
  if (process.argv.includes('--only')) throw new Error('phase-4 gate refuses --only; package evidence must cover every fixture')
  const reentryGrant = await receiveLockReentryGrant()
  await acquirePhase4GateLock({repositoryRoot: root, reentryGrant})
  const inputOutcome = process.env.GITHUB_ACTIONS === 'true' && !process.argv.includes('--phase4-lock-reentry')
    ? await launchGate()
    : await runPhase4InputAttempt({
    repositoryRoot: root,
    kind: 'gate',
    subject: {
      baseHead: process.env.HARBORLINE_BASE_HEAD,
      testedTree: process.env.HARBORLINE_TESTED_TREE,
      mode: process.env.HARBORLINE_TESTED_TREE ? 'exact-staged-tree' : 'current-index',
    },
    inherited: process.argv.includes('--phase4-lock-reentry') ? reentryGrant?.phase4Input ?? {} : undefined,
    launch: launchGate,
  })
  if (inputOutcome.error) {
    process.stderr.write(`${inputOutcome.error.message}\n`)
    process.stderr.write(`${JSON.stringify(inputOutcome.observation, null, 2)}\n`)
  }
  process.exitCode = inputOutcome.exitCode
}

function orchestrationTree(root, revision) {
  return orchestrationGit(root, ['ls-tree', '-r', '-z', '--full-tree', revision]).split('\0').filter(Boolean).map(line => {
    const match = /^(\d{6}) (blob|commit) ([0-9a-f]{40})\t([\s\S]+)$/.exec(line)
    orchestrationAssert(match, 'unreadable Git inventory')
    const [, mode, type, blob, path] = match
    orchestrationAssert(!path.startsWith('/') && !path.includes('\\') && !path.split('/').includes('..'), 'unsafe Git path')
    return {path, mode, type, blob}
  }).sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
}

// A pure inventory can also be recomputed by the data-only signer. It names the original tested
// tree separately from main's overlay; copying files never stages or relabels that Git tree.
export function trustedOrchestrationInventory({repositoryRoot, sourceRoot = root, revision}) {
  orchestrationAssert(/^[0-9a-f]{40}$/.test(revision ?? ''), 'full main revision required')
  orchestrationAssert(orchestrationGit(sourceRoot, ['rev-parse', 'HEAD']).trim() === revision, 'main checkout revision differs')
  orchestrationAssert(orchestrationGit(sourceRoot, ['status', '--porcelain', '--untracked-files=all']).trim() === '', 'main checkout is dirty')
  const testedCommit = orchestrationGit(repositoryRoot, ['rev-parse', 'HEAD']).trim()
  const testedTree = orchestrationGit(repositoryRoot, ['write-tree']).trim()
  const source = orchestrationTree(sourceRoot, revision), candidate = orchestrationTree(repositoryRoot, testedTree)
  // Replacing changed product configuration would test main while naming the candidate tree.
  for (const [directory, label] of [['projections/', 'projection'], ['gallery/', 'gallery']]) {
    const productConfig = entry => entry.path.startsWith(directory) && isOrchestrationPath(entry.path)
    const sourceConfigs = source.filter(productConfig), candidateConfigs = candidate.filter(productConfig)
    orchestrationAssert(JSON.stringify(sourceConfigs) === JSON.stringify(candidateConfigs),
      `candidate ${label} configuration differs; evaluation under trusted orchestration is unavailable`)
  }
  const files = source.filter(entry => isOrchestrationPath(entry.path)).map(({path, mode, type, blob}) => {
    orchestrationAssert(type === 'blob' && ['100644', '100755'].includes(mode), 'main footprint requires regular files')
    return {path, mode, blob, sha256: orchestrationDigest(orchestrationGit(sourceRoot, ['cat-file', 'blob', blob], {encoding: 'buffer'}))}
  })
  const names = new Set(files.map(file => file.path))
  const deletedPaths = candidate.filter(entry => isOrchestrationPath(entry.path) && !names.has(entry.path)).map(entry => entry.path)
  const subjectInputs = candidate.filter(entry => !isOrchestrationPath(entry.path))
  const data = name => JSON.parse(orchestrationGit(sourceRoot, ['show', `${revision}:${name}`]))
  const packageManager = data('package.json').packageManager, dotnetSdk = data('global.json').sdk?.version
  orchestrationAssert(typeof packageManager === 'string' && /^pnpm@\d+\.\d+\.\d+(?:\+\S+)?$/.test(packageManager), 'main pnpm pin required')
  orchestrationAssert(typeof dotnetSdk === 'string' && /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(dotnetSdk), 'main SDK pin required')
  const workflowSources = source.filter(entry => entry.path.startsWith('.github/workflows/')).map(({path, mode, type, blob}) => {
    orchestrationAssert(type === 'blob' && ['100644', '100755'].includes(mode), 'workflow source requires regular files')
    return {path, mode, blob, sha256: orchestrationDigest(orchestrationGit(sourceRoot, ['cat-file', 'blob', blob], {encoding: 'buffer'}))}
  })
  const inventory = {schemaVersion: 1, revision, testedCommit, testedTree, files, deletedPaths, subjectInputs, workflowSources,
    toolchain: {packageManager, dotnetSdk}}
  return {...inventory, sha256: orchestrationDigest(JSON.stringify(inventory))}
}

export function applyTrustedOrchestration({repositoryRoot, sourceRoot = root, inventory}) {
  const destination = realpathSync(repositoryRoot)
  const expected = trustedOrchestrationInventory({repositoryRoot, sourceRoot, revision: inventory?.revision})
  orchestrationAssert(JSON.stringify(expected) === JSON.stringify(inventory), 'inventory differs from main or tested Git inputs')
  orchestrationAssert(realpathSync(sourceRoot) !== destination, 'trusted source must be separate from tested checkout')
  const target = name => {
    const result = resolve(destination, ...name.split('/')), within = relative(destination, result)
    orchestrationAssert(within && !within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within), 'target escaped tested checkout')
    return result
  }
  const parents = (name, create) => {
    const components = name.split('/').slice(0, -1)
    for (let i = 1; i <= components.length; i++) {
      const directory = target(components.slice(0, i).join('/'))
      if (existsSync(directory)) {
        const stat = lstatSync(directory)
        orchestrationAssert(stat.isDirectory() && !stat.isSymbolicLink(), 'candidate parent redirects trusted inputs')
      } else if (create) mkdirSync(directory)
    }
  }
  const paths = [...inventory.files.map(file => file.path), ...inventory.deletedPaths]
  const remove = name => {
    const path = target(name)
    let stat
    try { stat = lstatSync(path) } catch (error) { if (error.code === 'ENOENT') return; throw error }
    if (stat.isSymbolicLink()) unlinkSync(path)
    else rmSync(path, {recursive: true, force: true})
  }
  for (const name of paths) {
    if (!orchestrationRoots.some(root => name === root || name.startsWith(`${root}/`))) parents(name, false)
  }
  // Remove complete controlled directories, including tests, newly added helpers and symlinks.
  // rm removes a symlink itself; no candidate directory or parent link is followed for copying.
  for (const directory of orchestrationRoots) remove(directory)
  for (const name of paths) {
    if (!orchestrationRoots.some(root => name === root || name.startsWith(`${root}/`)))
      remove(name)
  }
  for (const file of inventory.files) {
    parents(file.path, true)
    const bytes = orchestrationGit(sourceRoot, ['cat-file', 'blob', file.blob], {encoding: 'buffer'})
    orchestrationAssert(orchestrationDigest(bytes) === file.sha256, 'main blob digest differs')
    writeFileSync(target(file.path), bytes, {mode: file.mode === '100755' ? 0o755 : 0o644})
  }
  orchestrationAssert(orchestrationGit(repositoryRoot, ['rev-parse', 'HEAD']).trim() === inventory.testedCommit
    && orchestrationGit(repositoryRoot, ['write-tree']).trim() === inventory.testedTree, 'tested Git identity changed during preparation')
}

// These checks are diagnostics in the candidate-executing job. Authoritative inventory and
// receipt fields are recomputed on a separate runner that never executes candidate code.
export function assertOriginalSubjectInputs({repositoryRoot, inventory}) {
  // This is a fail-closed observation in the untrusted execution job, not proof of test honesty.
  // Checked subject identity in the separate data job must still come from Git objects.
  for (const file of inventory.subjectInputs) {
    // Explicit generated reports: recordPhase4Gate and run-ui-gate-model.mjs:124-126.
    if (['docs/evidence/phase-4/gate.json', 'docs/evidence/gate-model/ui-gate-model.json'].includes(file.path)) continue
    if (file.type !== 'blob') throw new Error('subject input is not a regular blob')
    const parts = file.path.split('/')
    for (let i = 1; i <= parts.length; i++) {
      const stat = lstatSync(resolve(repositoryRoot, ...parts.slice(0, i)))
      orchestrationAssert(!stat.isSymbolicLink() && (i === parts.length ? stat.isFile() : stat.isDirectory()),
        `subject input redirected: ${file.path}`)
    }
    const expected = orchestrationGit(repositoryRoot, ['cat-file', 'blob', file.blob], {encoding: 'buffer'})
    orchestrationAssert(readFileSync(resolve(repositoryRoot, file.path)).equals(expected),
      `subject input changed: ${file.path}`)
  }
}

// shortcut: digests observe step boundaries, use isolated execution before claiming candidate-write isolation.
export function createTrustedStepExecutor({repositoryRoot, inventory, execute}) {
  const files = inventory.files.map(file => ({...file}))
  const deletedPaths = [...inventory.deletedPaths]
  const controlledPaths = new Set(files.map(file => file.path))
  // SDK 11 default outputs for the two main-pinned solution tools; never exempt tracked inputs.
  const dotnetProjects = ['tooling/content-kind-export/ContentKindExport.csproj',
    'tooling/content-kind-export.tests/ContentKindExport.Tests.csproj']
    .filter(path => controlledPaths.has(path))
    .map(path => ({directory: path.slice(0, path.lastIndexOf('/')), project: path.split('/').at(-1).slice(0, -7)}))
  // Restore owns these inputs. Their authoritative seal lives in the controller, not the subject.
  const restoreInputs = dotnetProjects.flatMap(({directory, project}) => [
    'project.assets.json', 'project.nuget.cache', `${project}.csproj.nuget.dgspec.json`,
    `${project}.csproj.nuget.g.props`, `${project}.csproj.nuget.g.targets`,
  ].map(file => `${directory}/obj/${file}`))
  let ownedOutputs = []
  const generatedDotnetOutput = name => !controlledPaths.has(name) && dotnetProjects.some(({directory, project}) => {
    if (restoreInputs.includes(name)) return true
    const output = name.slice(directory.length + 1)
    if (!name.startsWith(`${directory}/`) || !/^(?:obj|bin)\/(?:Debug|Release)\/net\d+\.\d+(?:-[\w.-]+)?\//.test(output)) return false
    const file = name.split('/').at(-1)
    return /\.(?:dll|pdb|exe|so|dylib|xml|resources)$/.test(file)
      || /\.(?:deps|runtimeconfig(?:\.dev)?)\.json$/.test(file)
      || [`${project}.assets.cache`,
        `${project}.AssemblyInfoInputs.cache`, `${project}.genruntimeconfig.cache`,
        `${project}.csproj.AssemblyReference.cache`, `${project}.csproj.CoreCompileInputs.cache`,
        `${project}.csproj.FileListAbsolute.txt`, `${project}.GeneratedMSBuildEditorConfig.editorconfig`,
        `${project}.AssemblyInfo.cs`, `${project}.GlobalUsings.g.cs`, `${project}.csproj.BuildWithSkipAnalyzers`,
        `${project}.csproj.CopyComplete`, project, 'apphost'].includes(file)
      || (file.startsWith(`${project.slice(0, 8)}.`) && /^[^.]+\.[A-F0-9]{8}\.Up2Date$/.test(file))
      || /^\.NETCoreApp,Version=v\d+\.\d+\.AssemblyAttributes\.cs$/.test(file)
  })
  const check = () => {
    const names = []
    const walk = name => {
      const path = resolve(repositoryRoot, name), stat = lstatSync(path)
      orchestrationAssert(!stat.isSymbolicLink(), `runtime link: ${name}`)
      if (stat.isDirectory()) for (const child of readdirSync(path)) walk(`${name}/${child}`)
      else { orchestrationAssert(stat.isFile(), `runtime non-file: ${name}`); names.push(name) }
    }
    for (const directory of orchestrationRoots) if (existsSync(resolve(repositoryRoot, directory))) walk(directory)
    orchestrationAssert(JSON.stringify(names.filter(name => !generatedDotnetOutput(name)).sort()) === JSON.stringify(files.map(file => file.path)
      .filter(name => orchestrationRoots.some(directory => name.startsWith(`${directory}/`))).sort()), 'runtime closure paths changed')
    for (const name of deletedPaths) orchestrationAssert(!existsSync(resolve(repositoryRoot, name)), `runtime deleted input returned: ${name}`)
    for (const file of files) {
      const parts = file.path.split('/')
      for (let i = 1; i <= parts.length; i++) {
        const stat = lstatSync(resolve(repositoryRoot, ...parts.slice(0, i)))
        orchestrationAssert(!stat.isSymbolicLink() && (i === parts.length ? stat.isFile() : stat.isDirectory()), `runtime input redirected: ${file.path}`)
      }
      orchestrationAssert(orchestrationDigest(readFileSync(resolve(repositoryRoot, file.path))) === file.sha256,
        `runtime input changed: ${file.path}`)
    }
    return names.filter(generatedDotnetOutput).sort().map(name =>
      [name, orchestrationDigest(readFileSync(resolve(repositoryRoot, name)))])
  }
  return (...args) => {
    const id = args[1]?.id
    const before = check()
    if (id) orchestrationAssert(JSON.stringify(before) === JSON.stringify(ownedOutputs), 'generated SDK outputs changed before consumption')
    const result = execute(...args)
    const after = check()
    if (id) {
      const owns = ([name]) => id === 'dotnet-restore' ? restoreInputs.includes(name)
        : id === 'build' && !restoreInputs.includes(name)
      orchestrationAssert(JSON.stringify(after.filter(row => !owns(row))) === JSON.stringify(ownedOutputs.filter(row => !owns(row))),
        'generated SDK outputs changed outside owning step')
      ownedOutputs = after
    }
    return result
  }
}

// Production and bounded integration drivers share this dispatch boundary. The injected
// commands change the workload, never the integrity wrapper or report evaluation.
export function createPhase4StepDispatcher({repositoryRoot, sourceRoot = controllerRoot,
  revision = process.env.HARBORLINE_ORCHESTRATION_REVISION, results, reports,
  failureEvidenceDirectory = resolve(repositoryRoot, '.claude/gate-evidence'), env = process.env, executionBoundary, hostSelftests}) {
  const executeTrustedStep = revision
    ? createTrustedStepExecutor({repositoryRoot,
        inventory: trustedOrchestrationInventory({repositoryRoot, sourceRoot, revision}), execute: callback => callback()})
    : callback => callback()
  // stepEnvironment is deliberately NOT recorded in the step entry: it carries absolute machine
  // paths, and the entry is hashed into reportSha256, which the pre-commit receipt check compares.
  return function run(id, executable, args, cwd = repositoryRoot, json = false, stepEnvironment = {}) {
    const report = runPhase4Step({
      results,
      id,
      executable,
      args,
      cwd,
      json,
      env: { ...env, ...runnerEnvironment, ...stepEnvironment },
      failureEvidence: {
        filePath: resolve(failureEvidenceDirectory, `${id}.log`),
        reportPath: `.claude/gate-evidence/${id}.log`,
      },
      execute: () => {
        let childResult
        try {
          return executeTrustedStep(() => {
            if (executionBoundary) {
              const hostProof = id === 'tooling-selftests' && hostSelftests ? hostSelftests() : undefined
              const result = executionBoundary.execute({id, executable, args, cwd, stepEnvironment})
              childResult = result
              if (result.error) return {result}
              const outcome = evaluateStepStdout({stepId: id, json, status: result.status, stdout: result.stdout})
              if (hostProof && outcome.status === 0) outcome.report = mergePhase4ToolingProof(outcome.report, hostProof)
              return {result, outcome}
            }
            const resolved = resolveCommand(executable, args)
            const result = spawnSync(resolved.executable, resolved.args, {
              cwd,
              encoding: 'utf8',
              maxBuffer: 128 * 1024 * 1024,
              env: { ...env, ...runnerEnvironment, ...stepEnvironment },
            })
            childResult = result
            if (result.error) return {result}
            return {result, outcome: evaluateStepStdout({stepId: id, json, status: result.status, stdout: result.stdout})}
          }, {id})
        } catch (error) {
          childResult ??= error.result
          if (!childResult) throw error
          return {result: {...childResult, error}}
        }
      },
    })
    reports.set(id, report)
    return report
  }
}

async function launchGate(inputAttempt) {
    const actualSubject = {
      head: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim(),
      testedTree: execFileSync('git', ['write-tree'], {cwd: root, encoding: 'utf8'}).trim(),
    }
    const reactRoot = resolve(root, 'projections/react/ui/hlp.ui.button')
    const formsContractsRoot = resolve(root, 'projections/typescript/contracts/hlp.contracts.forms')
    const ruleRuntimeRoot = resolve(root, 'projections/typescript/foundation/hlp.foundation.rule-runtime')
    const ruleAuthoringRoot = resolve(root, 'projections/typescript/foundation/hlp.foundation.rule-authoring')
    const copilotContractsRoot = resolve(root, 'projections/typescript/application/hlp.copilot.contracts')
    const dotnet = resolvePinnedDotnet(root)
    const results = []
    const reports = new Map()
    const baseHead = process.env.HARBORLINE_BASE_HEAD
      ?? execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim()
    const testedTree = process.env.HARBORLINE_TESTED_TREE
      ?? execFileSync('git', ['write-tree'], {cwd: root, encoding: 'utf8'}).trim()
    const gateEvidencePath = resolve(root, 'docs/evidence/phase-4/gate.json')
    const failureEvidenceDirectory = resolve(root, '.claude/gate-evidence')
    const previousPass = loadPreviousPassEvidence(gateEvidencePath)
    const moduleCatalog = loadModuleCatalog(root)
    const generationSmokeModuleIds = Object.entries(moduleCatalog.modules)
      .filter(([moduleId, module]) => moduleId.startsWith('hlp.ui.') && module.presentation?.disposition === 'visual')
      .map(([moduleId]) => moduleId)
      .sort()
    const moduleIds = Object.entries(moduleCatalog.modules)
      .filter(([moduleId, module]) => moduleId.startsWith('hlp.ui.')
        && Object.values(module.projections ?? {}).some(projection => projection.conformanceRunner))
      .map(([moduleId]) => moduleId)
      .sort()
    const expectedSharedResults = moduleIds.reduce((total, moduleId) => {
      const fixture = JSON.parse(readFileSync(resolve(root, `conformance/${moduleId}/fixtures.yaml`), 'utf8'))
      // A runner delegating to run-ui-module-shared records the React suite ONCE (honesty fix for
      // wave-1 finding platform-appshell-2); a custom per-case runner (button, context-menu drive
      // vitest with -t per fixture id) genuinely produces one React result per case and stays *2.
      const runner = readFileSync(resolve(root, `conformance/${moduleId}/runners/run-shared.mjs`), 'utf8')
      const perCaseReact = !runner.includes('run-ui-module-shared')
      return total + (perCaseReact ? fixture.cases.length * 2 : fixture.cases.length + 1)
    }, 0)

    const revision = process.env.HARBORLINE_ORCHESTRATION_REVISION
    const executionBoundary = revision ? createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: controllerRoot,
      revision, inventory: trustedOrchestrationInventory({repositoryRoot: root, sourceRoot: controllerRoot, revision}),
      env: process.env}) : undefined
    const run = createPhase4StepDispatcher({repositoryRoot: root, results, reports, failureEvidenceDirectory, executionBoundary,
      hostSelftests: executionBoundary ? () => runPhase4HostReceiptProof({sourceRoot: controllerRoot,
        evidencePath: resolve(failureEvidenceDirectory, 'tooling-host-receipt.tap')}) : undefined})

    const runReusable = createReusableStepRunner({env: process.env, repositoryRoot: root,
      testedTree, previousPass: executionBoundary ? null : previousPass, results, reports, run})

    // The app-shell fixture stages two cross-repo tarballs from explicit environment paths and
    // verifies their sha256 itself. Resolving them is a PRE-step, not a gate step: adding a step id
    // would invalidate every existing receipt (requiredStepIds is asserted in run-phase-4-gate.mjs,
    // validate-repository.mjs and verify-phase4-receipt.mjs alike). A resolution failure is recorded
    // against the step that needs it, so the cause is named rather than surfacing as an absent step.
    function resolveFeedForPackageConsumers() {
      try {
        if (executionBoundary) {
          const result = executionBoundary.execute({id: 'appshell-feed', executable: process.execPath,
            args: ['tooling/resolve-appshell-feed.mjs'],
            auxiliary: true})
          if (result.status !== 0) throw new Error('isolated app-shell feed resolution failed')
          const allowed = new Set(JSON.parse(readFileSync(resolve(controllerRoot, 'tooling/appshell-feed-provenance.json'), 'utf8'))
            .artifacts.map(artifact => artifact.env))
          const environment = {}
          for (const line of result.stdout.trim().split(/\r?\n/)) {
            const equal = line.indexOf('='), key = line.slice(0, equal), value = line.slice(equal + 1)
            if (equal < 1 || !allowed.has(key) || Object.hasOwn(environment, key) || !value.startsWith('/home/worker/'))
              throw new Error('isolated app-shell feed returned an unexpected output')
            environment[key] = value
          }
          if (Object.keys(environment).length !== allowed.size) throw new Error('isolated app-shell feed output is incomplete')
          return environment
        }
        return resolveAppshellFeed()
      } catch (error) {
        results.push({
          id: 'package-consumers',
          command: ['tooling/resolve-appshell-feed.mjs'],
          exitCode: 1,
          durationMs: 0,
          passed: false,
          failureOutput: error instanceof Error ? error.message : String(error),
        })
        throw error
      }
    }

    // Ticket 098 phase 3: Playwright --shard, sized to the machine rather than pinned. Measured on this
    // sixteen-core host: unsharded 9.0 min, four shards sharing eight workers 5.6 min with 437 expected,
    // 0 unexpected and 0 flaky. Four shards at the config's FOUR workers each was faster still (5.2 min)
    // and produced fourteen flaky tests and a failure that did not reproduce alone -- shards divide a
    // worker budget, they do not multiply one, and a gate that buys wall-clock with reliability has
    // traded away the thing it exists to provide.
    //
    // Derived from cores so the future two-core CI runner gets 1 shard rather than eight workers on two
    // cores. Overridable with GALLERY_SHARDS for measurement.
    const galleryShards = Number(process.env.GALLERY_SHARDS)
      || Math.max(1, Math.min(4, Math.floor(cpus().length / 4)))
    // T-349: the directory of per-shard reports produced by a MATRIX of ubuntu jobs. Unset for every
    // local run, so the gate on a developer's machine is byte-for-byte what it was.
    const galleryShardReports = process.env.HARBORLINE_GALLERY_SHARD_REPORTS

    try {
    let caughtGateError
    inputAttempt?.recheck()
    try {
      executionBoundary?.prepareNuget()
      // The root has its own devDependency (typescript, the parser tooling/gates/render-digest.mjs
      // uses) and nothing installed it: the five sub-project installs below all target
      // subdirectories. A lane worktree has a root node_modules left over from earlier work, so the
      // tooling self-tests passed there and failed in the receipt's detached tested tree, where the
      // five files that reach render-digest.mjs could not resolve 'typescript' (ticket 138 s3).
      run('root-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], root)
      run('dependency-ledger', process.execPath, ['tooling/dependency-ledger.mjs'], root)
      run('npm-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], reactRoot)
      run('forms-contracts-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], formsContractsRoot)
      run('rule-runtime-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], ruleRuntimeRoot)
      run('rule-authoring-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], ruleAuthoringRoot)
      run('copilot-contracts-clean-install', 'pnpm', ['install', '--frozen-lockfile', '--ignore-scripts'], copilotContractsRoot)
      run('dotnet-restore', dotnet.executable, ['restore', 'Harborline.Platform.slnx', '--force', '--no-cache', '-v:minimal'])
      run('generation-smoke', process.execPath, ['tooling/generate-blazor-smoke.mjs', ...generationSmokeModuleIds.flatMap(moduleId => ['--module', moduleId])], root, true)
      run('ui-spec-authority', process.execPath, ['tooling/sync-ui-spec-authority.mjs', '--check'], root, true)
      run('catalog-preflight', process.execPath, ['tooling/validate-repository.mjs', '--allow-stale-gate'], root, true)
      run('tooling-selftests', process.execPath, ['tooling/run-tooling-selftests.mjs'], root, true)
      run('sibling-package-origins', process.execPath, ['tooling/gates/scan-sibling-package-origins.mjs', '--json'], root, true)
      run('prop-vocabulary', process.execPath, ['tooling/gates/scan-prop-vocabulary.mjs', '--json'], root, true)
      // A static sweep over source, so it belongs with the cheap checks rather than behind the
      // thirty-eight-minute half. Its design-review block is recorded in gate.json and refuses the
      // R1 release while any catalogued module's review is not current (T-1317); on a pull request
      // it reports. Other unfinished gates remain a recorded worklist.
      run('ui-gate-model', process.execPath, ['tooling/gates/run-ui-gate-model.mjs', '--json'], root, true)
      run('build', process.execPath, ['tooling/run-native.mjs', '--build'], root, true)
      runReusable('native-tests', process.execPath, ['tooling/run-native.mjs'], root, true)
      // Ticket 268: the budgeted performance rows run ONCE MORE here, alone. Inside `native-tests` they
      // share the box with thirty-one concurrent suites and only the loose ceilings can hold; this step
      // is serial in the gate by construction, so when the box also measures quiet the tests apply the
      // tight ceilings. Not reusable: a reused measurement is not a measurement.
      run('perf-budgets', process.execPath, ['tooling/run-perf-budgets.mjs'], root, true)
      runReusable('ui-shared-conformance', process.execPath, ['tooling/run-shared.mjs'], root, true)
      run('package-consumers', process.execPath, ['tooling/verify-package-fixtures.mjs', '--phase-4-gate'], root, true, resolveFeedForPackageConsumers())
      // Skipped under HARBORLINE_GATE_HEADLESS: the MVP is headless, so a browser parity suite does not
      // decide whether a headless change may land. The scheduled cross-platform job still runs it.
      if (!headless) {
        // T-349. With HARBORLINE_GALLERY_SHARD_REPORTS set, the browser suite has already run on a
        // matrix of separate hosted runners and this step only collects them: same step id, same
        // report shape, so the counts, reconciliations and receipt below cannot tell the two apart.
        // Not reusable in that mode -- the shard artifacts belong to THIS run, and reusing a previous
        // pass's gallery report against a fresh matrix would be a receipt for a run that did not happen.
        if (galleryShardReports) {
          run('gallery-gate', process.execPath, ['tooling/run-gallery-gate.mjs', `--merge=${galleryShardReports}`], root, true)
        } else {
          runReusable('gallery-gate', process.execPath, ['tooling/run-gallery-gate.mjs', '--packages-ready'], root, true,
            { GALLERY_SHARDS: String(galleryShards) })
        }
      }
      // T-671. Emits the release receipt from the live repository and checks every field against
      // its referent in git. There is no checked-in receipt for this to be pointed at by mistake.
      run('release-receipt', process.execPath, ['tooling/release-receipt.mjs'], root, true)
      run('catalog-final', process.execPath, ['tooling/validate-repository.mjs', '--allow-stale-gate'], root, true)
    } catch (error) {
      caughtGateError = error
    }

    const byId = Object.fromEntries(reports)
    const sharedResults = byId['ui-shared-conformance']?.counts?.passedResults ?? 0
    const galleryCounts = byId['gallery-gate']?.counts ?? {}
    const interruption = interruptionDetails(results, requiredStepIds)
    const passed = results.length === requiredStepIds.length
      && requiredStepIds.every((id, index) => results[index]?.id === id && results[index].passed)
      && byId['ui-shared-conformance']?.counts?.expectedModules === moduleIds.length
      && sharedResults === expectedSharedResults
      && byId['generation-smoke']?.modules === generationSmokeModuleIds.length
      && byId['generation-smoke']?.scenarios > 0
      // The scenario reconciliation compares generation-smoke's count against the gallery's. With the
      // gallery not run there is nothing to reconcile against, and asserting it would fail the gate for
      // the absence of a step the gate deliberately skipped.
      && (headless || galleryReconciliationFailures(byId['gallery-gate'], byId['generation-smoke']?.scenarios).length === 0)
    const report = {
      schemaVersion: 3,
      phase: 4,
      scope: 'HLF-052 App-essential UI modules registered in the Platform catalog',
      subject: {
        repository: 'harborline-platform',
        baseHead,
        testedTree,
        mode: process.env.HARBORLINE_TESTED_TREE ? 'exact-staged-tree' : 'current-index',
      },
      ...(inputAttempt ? {inputPreflight: projectPhase4InputEvidence(inputAttempt.preflight)} : {}),
      moduleIds,
      requiredStepIds,
      status: passed ? 'PASS' : 'FAIL',
      ...(caughtGateError ? {gateError: gateErrorDetails(caughtGateError)} : {}),
      ...interruption,
      designReview: byId['ui-gate-model']?.designReview,
      dotnetSdk: dotnet.version,
      counts: {
        sharedResults,
        generationSmokeModules: byId['generation-smoke']?.modules ?? 0,
        generationSmokeScenarios: byId['generation-smoke']?.scenarios ?? 0,
        nativeTests: byId['native-tests']?.counts?.total ?? 0,
        cleanConsumers: byId['package-consumers']?.fixtures?.length ?? 0,
        declaredArtifacts: byId['catalog-final']?.counts?.artifacts ?? 0,
        galleryScenarios: galleryCounts.scenarios ?? 0,
        qualityCases: galleryCounts.qualityCases ?? 0,
        browserTests: galleryCounts.browserTests ?? 0,
        scenarioBrowserTests: galleryCounts.scenarioBrowserTests ?? 0,
        nonScenarioBrowserTests: galleryCounts.nonScenarioBrowserTests ?? 0,
        // Every gallery check family, as recorded by the assertion that ran it. Carried whole so a newly
        // instrumented family reaches the receipt without a second edit here.
        galleryChecks: galleryCounts.checks ?? {},
      },
      // Observations and catalog-derived expectations are carried separately, and labelled, so a reader
      // of a receipt cannot take one for the other (control ticket 100).
      browserOutcomes: byId['gallery-gate']?.browserOutcomes,
      scenarioReconciliation: byId['gallery-gate']?.scenarioReconciliation,
      checkReconciliation: byId['gallery-gate']?.checkReconciliation,
      galleryExpected: byId['gallery-gate']?.expected,
      invariants: {
        expectedSharedResults,
        expectedGenerationSmokeModules: generationSmokeModuleIds.length,
        generationSmokeClaim: 'spec-only-compilation-sufficiency; not visual or behavioral parity',
        prohibitedDependencies: byId['catalog-final']?.checks?.legacyOrSiblingSourceDependencies ?? null,
        configuredRemotes: byId['catalog-final']?.checks?.configuredRemotes ?? null,
        publishableGalleryArtifacts: byId['catalog-final']?.checks?.publishableGalleryArtifacts ?? null,
        packageIdentityAuthorityChanged: false,
        distributionAuthorityRepository: null,
      },
      results,
      ...(executionBoundary ? {executionBoundary: executionBoundary.receipt()} : {}),
    }
    assertPhase4SubjectUnchanged(root, actualSubject)
    executionBoundary?.exportReports(failureEvidenceDirectory)
    recordPhase4Gate(resolve(root, 'docs/evidence/phase-4/gate.json'), report, {headless})
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    process.exitCode = passed ? 0 : 1
    return {status: report.status, exitCode: passed ? 0 : 1, headless}
    } finally {
      executionBoundary?.close()
    }
}

// Keep the existing reuse policy and evidence bookkeeping; inject effects for behaviour tests.
export function createReusableStepRunner({env, repositoryRoot, testedTree, previousPass, results, reports, run,
  hashInputs = hashStepInputs, decideReuse = decideStepReuse}) {
  return function runReusable(id, executable, args, cwd = repositoryRoot, json = false, stepEnvironment = {}) {
    // Candidate receipts report a fresh invocation, never a cached PASS from another run.
    if (env.HARBORLINE_RECEIPT_RUN === '1') return run(id, executable, args, cwd, json, stepEnvironment)
    let inputHash
    let reuseRefusal
    try {
      inputHash = hashInputs({repositoryRoot, testedTree, stepId: id})
      const decision = decideReuse({stepId: id, inputHash, previousPass})
      if (decision.mode === 'reuse' && !reportWasTruncated(decision.previous.report)) {
        const report = decision.previous.report
        const entry = {
          ...decision.previous,
          report: boundedReport(report),
          durationMs: 0,
          inputHash,
          reuseRefusal: undefined,
          reusedFrom: {
            evidence: 'docs/evidence/phase-4/gate.json',
            testedTree: previousPass.gate.subject.testedTree,
            inputHash: decision.previous.inputHash,
          },
        }
        results.push(entry)
        reports.set(id, report)
        return report
      }
      reuseRefusal = decision.mode === 'reuse'
        ? 'previous step report was truncated'
        : decision.reason
    } catch (error) {
      reuseRefusal = `input hashing failed: ${error instanceof Error ? error.message : String(error)}`
    }

    try {
      return run(id, executable, args, cwd, json, stepEnvironment)
    } finally {
      const entry = results.at(-1)
      if (entry?.id === id) {
        entry.inputHash = inputHash
        entry.reuseRefusal = reuseRefusal
        entry.reusedFrom = undefined
      }
    }
  }
}

function receiveLockReentryGrant() {
  if (!process.argv.includes('--phase4-lock-reentry')) return undefined
  if (!process.connected) throw new Error('phase-4 gate lock: re-entry requires the receipt parent IPC channel')
  return new Promise((resolvePromise, rejectPromise) => {
    const timeout = setTimeout(() => finish(new Error('phase-4 gate lock: timed out waiting for re-entry grant')), 5_000)
    const onMessage = message => finish(undefined, message)
    const onDisconnect = () => finish(new Error('phase-4 gate lock: receipt parent disconnected before granting re-entry'))
    process.once('message', onMessage)
    process.once('disconnect', onDisconnect)
    function finish(error, message) {
      clearTimeout(timeout)
      process.removeListener('message', onMessage)
      process.removeListener('disconnect', onDisconnect)
      if (error) rejectPromise(error)
      else if (message?.type !== 'phase4-lock-reentry') rejectPromise(new Error('phase-4 gate lock: invalid re-entry grant'))
      else resolvePromise(message)
    }
  })
}
