import {createHash, randomUUID} from 'node:crypto'
import {execFileSync, spawnSync} from 'node:child_process'
import {constants, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {homedir, tmpdir} from 'node:os'
import {basename, dirname, isAbsolute, relative, resolve, sep} from 'node:path'
import {parseReactAggregateContributions} from './package-contribution-policy.mjs'
import {runnerEnvironment} from './resolve-command.mjs'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const immutableImage = image => /^sha256:[0-9a-f]{64}$/.test(image ?? '')
const inside = (parent, file) => file === parent || file.startsWith(parent + sep)

function docker(args) {
  return execFileSync('docker', args, {encoding: 'utf8', maxBuffer: 128 * 1024 * 1024}).trim()
}

function bind(source, target, readOnly) {
  if (!isAbsolute(source) || /[,\r\n]/.test(source + target)) throw new Error('unsupported worker bind path')
  return ['--mount', `type=bind,src=${source},dst=${target},bind-propagation=rprivate${readOnly ? ',readonly,bind-recursive=readonly' : ''}`]
}

// A sealed output can contain ordinary package links. None may be a writable
// mount source or one of its parents, including while preparing the next step.
function ownedOutputDirectory(root, source, create = false) {
  if (source !== resolve(source) || !inside(root, source))
    throw new Error('writable worker mount is outside owned output')
  let directory = root
  if (!lstatSync(root).isDirectory()) throw new Error('worker output must be a real directory')
  if (source === root) return
  for (const part of relative(root, source).split(sep)) {
    directory = resolve(directory, part)
    const stat = lstatSync(directory, {throwIfNoEntry: false})
    if (!stat && create) mkdirSync(directory)
    else if (!stat?.isDirectory()) throw new Error('worker output must be a real directory')
  }
}

function workerRegistry(root) {
  root = resolve(root)
  if (!lstatSync(root).isDirectory()) throw new Error('worker registry must be a controller directory')
  return root
}

function workerState(name) {
  const result = spawnSync('docker', ['inspect', name], {encoding: 'utf8'})
  if (result.status === 0) return JSON.parse(result.stdout)[0]
  if (/No such (?:object|container)/i.test(result.stderr ?? '')) return null
  throw new Error('worker inspection failed during cleanup')
}

function removeOwnedWorker(name, image) {
  let state = workerState(name)
  if (!state) return
  if (state.Name !== '/' + name || state.Config.Image !== image) throw new Error('worker cleanup identity differs')
  if (state.State.Running) docker(['stop', '--time', '10', name])
  state = workerState(name)
  if (state?.State.Running) throw new Error('worker teardown incomplete')
  if (state) docker(['rm', name])
}

// The receipt owns this registry outside every worker mount. Close it before terminating the gate.
export function cleanupPhase4WorkerRegistry(root, stopController = () => true) {
  root = workerRegistry(root)
  writeFileSync(resolve(root, 'closed'), 'closed\n')
  let stopped = false, failure
  try { stopped = stopController() !== false } catch (error) { failure = error }
  for (const file of readdirSync(root)) {
    if (file === 'closed') continue
    if (!/^harborline-phase4-[0-9a-f-]{36}\.json$/.test(file)) throw new Error('worker registry entry differs')
    let entry
    try { entry = JSON.parse(regularFile(resolve(root, file))) }
    catch (error) { if (error.code === 'ENOENT') continue; throw error }
    if (file !== entry.name + '.json' || !immutableImage(entry.image)) throw new Error('worker registry identity differs')
    removeOwnedWorker(entry.name, entry.image)
    rmSync(resolve(root, file), {force: true})
  }
  if (failure) throw failure
  if (!stopped) throw new Error('gate termination unconfirmed; receipt scratch retained')
}

// Lower runtime seam. Production obtains image identity only from preparePhase4WorkerImage below.
export function runPhase4Worker({image, inputRoot, outputRoot, command, mounts = [], env = {}, cwd = '/workspace', registryRoot = process.env.HARBORLINE_PHASE4_WORKER_REGISTRY}) {
  if (!immutableImage(image)) throw new Error('worker requires an immutable image digest')
  inputRoot = resolve(inputRoot); outputRoot = resolve(outputRoot)
  if (inside(inputRoot, outputRoot) || inside(outputRoot, inputRoot)) throw new Error('worker inputs and outputs overlap')
  if (registryRoot) {
    registryRoot = workerRegistry(registryRoot)
    if (inside(inputRoot, registryRoot) || inside(outputRoot, registryRoot)) throw new Error('worker registry cannot be a worker input or output')
    if (existsSync(resolve(registryRoot, 'closed'))) throw new Error('worker registry is closed')
  }
  ownedOutputDirectory(outputRoot, outputRoot)
  for (const mount of mounts) if (!mount.readOnly) ownedOutputDirectory(outputRoot, mount.source)
  const info = JSON.parse(docker(['info', '--format', '{{json .}}']))
  const [major, minor] = String(info.KernelVersion).split('.').map(Number)
  if (info.OSType !== 'linux' || !(major > 5 || major === 5 && minor >= 12))
    throw new Error('worker requires Linux recursive read-only bind support')
  const identity = JSON.parse(docker(['image', 'inspect', image]))[0]
  if (identity.Id !== image || identity.Os !== 'linux') throw new Error('worker image identity differs')
  const user = `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`
  if (user.startsWith('0:')) throw new Error('worker must run without root authority')
  const name = `harborline-phase4-${randomUUID()}`
  const options = ['create', '--name', name, '--read-only', '--cap-drop=ALL',
    '--security-opt=no-new-privileges', '--user', user,
    '--tmpfs', '/tmp:rw,nosuid,nodev,mode=1777', '--tmpfs', '/run:rw,nosuid,nodev,mode=1777',
    '--workdir', cwd, ...bind(inputRoot, '/workspace', true), ...bind(outputRoot, '/outputs', false)]
  for (const mount of mounts) options.push(...bind(mount.source, mount.target, mount.readOnly))
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof value !== 'string') throw new Error('invalid worker environment')
    options.push('--env', `${key}=${value}`)
  }
  const registration = registryRoot && resolve(registryRoot, name + '.json')
  if (registration) writeFileSync(registration, JSON.stringify({name, image}), {flag: 'wx'})
  let child
  try {
    if (registryRoot && existsSync(resolve(registryRoot, 'closed'))) throw new Error('worker registry is closed')
    docker([...options, image, ...command])
    const configured = JSON.parse(docker(['inspect', name]))[0]
    if (!configured.HostConfig.ReadonlyRootfs || configured.HostConfig.Privileged
      || configured.HostConfig.UsernsMode === 'host' || configured.HostConfig.PidMode === 'host'
      || configured.Config.User !== user || configured.HostConfig.CapAdd?.length
      || !configured.HostConfig.CapDrop?.includes('ALL')
      || !configured.HostConfig.SecurityOpt?.some(value => value.startsWith('no-new-privileges')))
      throw new Error('worker runtime configuration differs')
    const expected = [{source: inputRoot, target: '/workspace', readOnly: true},
      {source: outputRoot, target: '/outputs', readOnly: false}, ...mounts]
    for (const mount of expected) {
      const actual = configured.Mounts.find(value => value.Destination === mount.target)
      if (!actual || actual.Type !== 'bind' || actual.RW !== !mount.readOnly
        || (!mount.readOnly && actual.Source !== mount.source))
        throw new Error('worker mount ownership differs')
    }
    if (configured.Mounts.some(mount => !expected.some(value => value.target === mount.Destination)
      && !(mount.Type === 'tmpfs' && ['/tmp', '/run'].includes(mount.Destination))))
      throw new Error('worker has an undeclared mount')
    if (registryRoot && existsSync(resolve(registryRoot, 'closed'))) throw new Error('worker registry is closed')
    child = spawnSync('docker', ['start', '--attach', name],
      {encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, timeout: 2 * 60 * 60 * 1000})
    const state = JSON.parse(docker(['inspect', '--format', '{{json .State}}', name]))
    if (child.error || state.Status !== 'exited' || state.Running || state.OOMKilled || state.Error
      || child.status !== state.ExitCode)
      throw new Error('worker did not complete cleanly', {cause: child.error})
    return {...child, status: state.ExitCode, completed: true, image, outputRoot}
  } finally {
    removeOwnedWorker(name, image)
    if (registration) rmSync(registration, {force: true})
  }
}

export function emptyDerivedDirectory(directory) {
  mkdirSync(directory, {recursive: true})
  if (!lstatSync(directory).isDirectory()) throw new Error('generated output must be a directory')
  // The directory itself can be a fixed worker mount point.
  for (const entry of readdirSync(directory)) rmSync(resolve(directory, entry), {recursive: true, force: true})
}

export function readUiGateModelInput({repositoryRoot, file, sha256: expected}) {
  const explicit = file !== undefined || expected !== undefined
  if (explicit && (!file || !/^[0-9a-f]{64}$/.test(expected ?? '')))
    throw new Error('explicit UI model requires a file and SHA-256 digest')
  const input = file ?? resolve(repositoryRoot, 'docs/evidence/gate-model/ui-gate-model.json')
  if (!explicit && !existsSync(input)) return null
  const bytes = readFileSync(input)
  if (explicit && sha256(bytes) !== expected) throw new Error('UI model digest differs from sealed output')
  const model = JSON.parse(bytes)
  if (explicit && (model.schemaVersion !== 1 || !Array.isArray(model.modules)
    || model.modules.some(row => typeof row.moduleId !== 'string')
    || new Set(model.modules.map(row => row.moduleId)).size !== model.modules.length))
    throw new Error('sealed UI model has an invalid module inventory')
  return Object.fromEntries((model.modules ?? []).map(row => [row.moduleId, row]))
}


const git = (root, ...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 128 * 1024 * 1024}).trim()

export function runPhase4HostReceiptProof({sourceRoot, evidencePath, execute = spawnSync, env = process.env}) {
  const name = 'release.main-orchestration-inputs: actual receipt internal checkout runs main fresh steps (positive passes)'
  const childEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TEMP', 'TMP', 'DOCKER_HOST', 'DOCKER_CONTEXT']
    .filter(key => env[key] !== undefined).map(key => [key, env[key]]))
  Object.assign(childEnv, {CI: runnerEnvironment.CI, NO_COLOR: runnerEnvironment.NO_COLOR})
  const result = execute(process.execPath, ['--test', '--test-reporter=tap',
    '--test-name-pattern=^' + RegExp.escape(name) + '$',
    resolve(sourceRoot, 'tooling/tests/release-gate-evidence.test.mjs')],
  {cwd: sourceRoot, encoding: 'utf8', env: childEnv, timeout: 900000, maxBuffer: 128 * 1024 * 1024})
  if (evidencePath) {
    mkdirSync(dirname(evidencePath), {recursive: true})
    writeFileSync(evidencePath, (result.stdout ?? '') + (result.stderr ?? ''))
  }
  const counts = Object.fromEntries(['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']
    .map(key => [key, Number(new RegExp('^# ' + key + ' (\\d+)$', 'm').exec(result.stdout ?? '')?.[1] ?? NaN)]))
  const line = (result.stdout ?? '').split('\n').find(line => line.startsWith('# {"kind":"benign-internal-receipt-conformance"'))
  if (result.error || result.status !== 0 || counts.tests !== 1 || counts.pass !== 1
    || counts.fail !== 0 || counts.cancelled !== 0 || counts.skipped !== 0 || counts.todo !== 0 || !line) {
    const error = new Error('trusted host receipt test did not pass completely')
    error.result = result
    throw error
  }
  return {sourceRevision: git(sourceRoot, 'rev-parse', 'HEAD'), counts,
    transcriptSha256: sha256((result.stdout ?? '') + (result.stderr ?? '')),
    fixture: JSON.parse(line.slice(2))}
}

export function mergePhase4ToolingProof(report, hostProof) {
  const keys = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo']
  if (!report?.counts || !hostProof?.counts
    || keys.some(key => !Number.isSafeInteger(report.counts[key]) || report.counts[key] < 0
      || !Number.isSafeInteger(hostProof.counts[key]) || hostProof.counts[key] < 0))
    throw new Error('worker tooling counts are incomplete')
  return {...report, workerReportedCounts: report.counts, trustedHostTests: hostProof,
    counts: Object.fromEntries(keys.map(key => [key, report.counts[key] + hostProof.counts[key]]))}
}

const workerSettings = ['NODE_ENV', 'HARBORLINE_GATE_HEADLESS', 'HARBORLINE_PERF_RUNS',
  'HARBORLINE_PERF_QUIET_BUDGET', 'HARBORLINE_NATIVE_CONCURRENCY', 'HARBORLINE_SHARED_CONCURRENCY',
  'HARBORLINE_SHARED_SCHEDULE', 'HARBORLINE_GATE_COVERAGE', 'HARBORLINE_CI_GALLERY',
  'HARBORLINE_UI_PERFORMANCE', 'HARBORLINE_GALLERY_STEP_BUDGET_MS',
  'HARBORLINE_GALLERY_FIXTURES_BUDGET_MS', 'HARBORLINE_FORBID_GLOBAL_BUILD_SERVER_SHUTDOWN',
  'HARBORLINE_SHARED_SKIP_BUILD', 'HARBORLINE_GALLERY_BLEND_PORT',
  'HARBORLINE_GALLERY_REACT_PORT', 'HARBORLINE_GALLERY_BLAZOR_PORT', 'HARBORLINE_CAPTURE_GALLERY',
  'HARBORLINE_GALLERY_RUN_ID', 'HARBORLINE_BASE_HEAD', 'HARBORLINE_TESTED_TREE', 'HARBORLINE_API_REVISION',
  'GALLERY_GREP', 'GALLERY_SHARDS', 'PW_WORKERS', 'GITHUB_ACTIONS', 'GITHUB_RUN_ID', 'GITHUB_RUN_ATTEMPT',
  'GITHUB_SHA', 'GITHUB_REF', 'GITHUB_BASE_REF', 'GITHUB_HEAD_REF', 'GITHUB_EVENT_NAME', 'GITHUB_REPOSITORY']
const controllerSettings = new Set(['HARBORLINE_ORCHESTRATION_REVISION', 'HARBORLINE_GATE_ROOT',
  'HARBORLINE_SUBJECT_ROOT', 'HARBORLINE_RECEIPT_RUN', 'HARBORLINE_TEST_SYFT',
  'HARBORLINE_API_REPO', 'HARBORLINE_CONTROL_REPO', 'HARBORLINE_PHASE4_WORKER_REGISTRY', 'HARBORLINE_GALLERY_SHARD_REPORTS',
  'HARBORLINE_GALLERY_CAPTURE_DIR', 'HARBORLINE_FEED_CACHE'])

export function phase4WorkerEnvironment(env) {
  for (const key of Object.keys(env)) if (key.startsWith('HARBORLINE_')
    && !workerSettings.includes(key) && !controllerSettings.has(key))
    throw new Error(`unhandled worker configuration: ${key}`)
  for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'REACT_GALLERY_URL', 'BLAZOR_GALLERY_URL',
    'PLAYWRIGHT_JSON_OUTPUT_NAME', 'GALLERY_BASELINE_CAPTURE_DIR'])
    if (env[key]) throw new Error(`unhandled worker configuration: ${key}`)
  return Object.fromEntries(workerSettings.filter(key => env[key] !== undefined).map(key => [key, env[key]]))
}

function regularFile(file) {
  if (!lstatSync(file).isFile()) throw new Error('worker data must be a regular file')
  return readFileSync(file)
}

export function preparePhase4AppshellFeed({sourceRoot, env = process.env, platform = process.platform}) {
  sourceRoot = resolve(sourceRoot)
  const manifest = JSON.parse(regularFile(resolve(sourceRoot, 'tooling/appshell-feed-provenance.json')))
  const configured = env[manifest.cache.pathEnv], fallback = manifest.cache.defaultPath
  const cache = resolve(configured || (fallback.startsWith('~/') ? resolve(homedir(), fallback.slice(2)) : fallback))
  const quote = value => "'" + value.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'"
  const settings = {[manifest.cache.pathEnv]: cache,
    ...(env.HARBORLINE_API_REPO ? {HARBORLINE_API_REPO: resolve(env.HARBORLINE_API_REPO)} : {})}
  const buildCommand = platform === 'win32'
    ? `Set-Location -LiteralPath ${quote(sourceRoot)}; if (-not $?) { throw 'Unable to change directory' }; `
      + Object.entries(settings).map(([key, value]) => `$env:${key}=${quote(value)}; `).join('')
      + 'node tooling/resolve-appshell-feed.mjs'
    : `cd ${quote(sourceRoot)} && ` + Object.entries(settings).map(([key, value]) => `${key}=${quote(value)} `).join('')
      + 'node tooling/resolve-appshell-feed.mjs'
  const refuse = reason => { throw new Error(`appshell feed: ${reason}\nGate prerequisite: build the pinned feed on the host, then rerun the gate.\n${buildCommand}`) }
  const hostEnvironment = {}, workerEnvironment = {}
  const files = manifest.artifacts.map(artifact => {
    if (!/^[0-9a-f]{64}$/.test(artifact.sha256)) refuse(`${artifact.id} has no valid SHA-256 pin`)
    const name = artifact.sha256 + '.tgz', file = resolve(cache, name)
    let bytes
    try { bytes = regularFile(file) } catch { refuse(`${artifact.id} missing or unreadable tarball: ${file}`) }
    const actual = sha256(bytes)
    if (actual !== artifact.sha256) refuse(`${artifact.id} SHA-256 mismatch: ${file}; expected ${artifact.sha256}, actual ${actual}`)
    hostEnvironment[artifact.env] = file
    workerEnvironment[artifact.env] = '/previous/home/.harborline/feed-cache/' + name
    return {name, bytes}
  })
  return {hostEnvironment, workerEnvironment, stage: directory => {
    const destination = resolve(directory, 'home/.harborline/feed-cache')
    mkdirSync(destination, {recursive: true})
    for (const {name, bytes} of files) writeFileSync(resolve(destination, name), bytes, {flag: 'wx'})
  }}
}

function regularTreeFile(root, path) {
  if (!inside(root, resolve(root, path))) throw new Error('worker data path escapes its root')
  const parts = path.split('/')
  for (let count = 1; count < parts.length; count++)
    if (!lstatSync(resolve(root, ...parts.slice(0, count))).isDirectory())
      throw new Error('worker report parent is not a directory')
  return regularFile(resolve(root, path))
}


// The owner-designated directory holds only this invocation's built .NET consumers and restore state.
export function packageConsumerScratch(env = process.env) {
  const path = env.HARBORLINE_PACKAGE_CONSUMER_SCRATCH
  if (path === undefined && env.HARBORLINE_PHASE4_WORKER !== '1') return null
  if (path !== '/outputs/package-consumer-scratch') throw new Error('package-consumer scratch requires the designated output path')
  const stat = lstatSync(path, {throwIfNoEntry: false})
  if (!stat?.isDirectory() || stat.isSymbolicLink() || realpathSync(path) !== path || readdirSync(path).length)
    throw new Error('package-consumer scratch must exist as a new empty output directory')
  return path
}

export function assertPackageConsumerAssets(assets) {
  for (const target of Object.values(assets.targets)) for (const library of Object.values(target)) {
    if (Object.keys(library.native ?? {}).length || Object.values(library.runtimeTargets ?? {}).some(asset => asset.assetType === 'native'))
      throw new Error('native restored-package execution requires a separate owner decision')
  }
}

export function sealPhase4Output(directory) {
  if (lstatSync(resolve(directory, 'package-consumer-scratch'), {throwIfNoEntry: false}))
    throw new Error('package-consumer scratch must be removed before sealing')
  const entries = []
  function walk(folder) {
    for (const name of readdirSync(folder).sort()) {
      const file = resolve(folder, name), stat = lstatSync(file), path = relative(directory, file).split(sep).join('/')
      if (stat.isDirectory()) { entries.push({path, type: 'directory'}); walk(file) }
      else if (stat.isFile()) entries.push({path, type: 'file', mode: stat.mode & 0o777, sha256: sha256(readFileSync(file))})
      else if (stat.isSymbolicLink()) entries.push({path, type: 'link', target: readlinkSync(file)})
      else throw new Error('worker output contains an unsupported file type')
    }
  }
  walk(directory)
  return {sha256: sha256(JSON.stringify(entries)), entries}
}

const nugetInputPaths = ['Directory.Packages.props', 'NuGet.Config', 'global.json']
const nugetRestoreCommand = ['dotnet', 'restore', '/outputs/setup/Cache.csproj',
  '--configfile', '/workspace/NuGet.Config', '--packages', '/home/worker/.nuget/packages',
  '--force', '--no-cache', '-v:minimal']
const nugetSetupScript = String.raw`
import pathlib, re, subprocess, sys, xml.etree.ElementTree as xml
cache = pathlib.Path('/home/worker/.nuget/packages')
if cache.exists() and any(cache.iterdir()):
    raise RuntimeError('NuGet setup requires an empty invocation-private cache')
source = xml.parse('/workspace/Directory.Packages.props').getroot()
if source.tag != 'Project' or any('Condition' in row.attrib or row.tag == 'Import' for row in source.iter()):
    raise RuntimeError('unsupported central NuGet pin layout')
project = xml.Element('Project', Sdk='Microsoft.NET.Sdk')
properties = xml.SubElement(project, 'PropertyGroup')
xml.SubElement(properties, 'TargetFramework').text = 'net11.0'
items = xml.SubElement(project, 'ItemGroup')
seen = set()
for row in source.iter('PackageVersion'):
    name, version = row.get('Include', ''), row.get('Version', '')
    if name.startswith('Harborline.'):
        continue
    # The unchanged ledger checks literal pins; MSBuild property pins belong to ordinary project restore.
    if re.fullmatch(r'\$\([A-Za-z_][A-Za-z0-9_]*\)', version):
        continue
    if not re.fullmatch(r'[A-Za-z0-9_.-]+', name) or not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', version) or name.lower() in seen:
        raise RuntimeError('NuGet setup requires unique exact central pins')
    seen.add(name.lower())
    xml.SubElement(items, 'PackageDownload', Include=name, Version='[' + version + ']')
manifest = pathlib.Path('/outputs/setup/Cache.csproj')
manifest.parent.mkdir()
xml.ElementTree(project).write(manifest, encoding='utf-8', xml_declaration=True)
subprocess.run(sys.argv[1:], check=True)
for row in items:
    name = row.get('Include')
    version = row.get('Version')[1:-1]
    if not (cache / name.lower() / version.lower() / (name.lower() + '.nuspec')).is_file():
        raise RuntimeError('NuGet setup did not supply exact pin ' + name + ' ' + version)
print('NuGet setup supplied ' + str(len(seen)) + ' exact central pins', flush=True)
`

export function measureNugetSetupInputs(root) {
  return Object.fromEntries(nugetInputPaths.map(path => [path, sha256(regularTreeFile(root, path))]))
}

export function assertPhase4ExecutionReceipt(receipt, {testedTree, revision, requiredStepIds, nugetSetupInputs}) {
  if (receipt?.schemaVersion !== 1 || receipt.completed !== true || receipt.testedTree !== testedTree || receipt.sourceRevision !== revision
    || !immutableImage(receipt.image) || !/^[0-9a-f]{64}$/.test(receipt.dockerfileSha256 ?? '')
    || receipt.steps?.length !== requiredStepIds.length
    || !requiredStepIds.every((id, index) => receipt.steps[index]?.id === id
      && receipt.steps[index].status === 0 && receipt.steps[index].completed === true
      && /^[0-9a-f]{64}$/.test(receipt.steps[index].outputSha256 ?? '')))
    throw new Error('isolated execution receipt does not bind the complete exact-tree run')
  const setup = receipt.nugetSetup
  if (!setup || setup.completed !== true || setup.exitCode !== 0 || setup.initiallyEmpty !== true
    || setup.image !== receipt.image || setup.dockerfileSha256 !== receipt.dockerfileSha256
    || setup.testedTree !== testedTree || setup.sourceRevision !== revision
    || JSON.stringify(setup.command) !== JSON.stringify(nugetRestoreCommand)
    || setup.preparerSha256 !== sha256(nugetSetupScript)
    || !/^[0-9a-f]{64}$/.test(setup.outputSha256 ?? '')
    || setup.successorInputSha256 !== setup.outputSha256 || setup.consumedBy !== requiredStepIds[0]
    || !nugetSetupInputs || Object.keys(setup.inputs ?? {}).length !== nugetInputPaths.length
    || nugetInputPaths.some(path => !/^[0-9a-f]{64}$/.test(nugetSetupInputs[path] ?? '')
      || setup.inputs[path] !== nugetSetupInputs[path]))
    throw new Error('NuGet setup does not bind the exact invocation and checked successor')
}

export function preparePhase4WorkerImage({sourceRoot, revision, scratch}) {
  if (!/^[0-9a-f]{40}$/.test(revision ?? '') || git(sourceRoot, 'rev-parse', 'HEAD') !== revision)
    throw new Error('worker image requires the exact trusted source revision')
  const recipe = execFileSync('git', ['cat-file', 'blob', `${revision}:tooling/phase4-execution.Dockerfile`], {cwd: sourceRoot})
  const from = recipe.toString('utf8').split('\n').filter(line => /^FROM /i.test(line))
  if (from.length === 0 || from.some(line => !/^FROM [\w./-]+@sha256:[0-9a-f]{64}(?: AS \w+)?$/i.test(line)))
    throw new Error('worker recipe must pin every base image')
  const context = resolve(scratch, 'image')
  mkdirSync(context)
  writeFileSync(resolve(context, 'Dockerfile'), recipe)
  const iidfile = resolve(scratch, 'image-id')
  docker(['build', '--iidfile', iidfile, '--label', `software.harborline.source=${revision}`,
    '--label', `software.harborline.recipe=${sha256(recipe)}`, context])
  const image = readFileSync(iidfile, 'utf8').trim()
  if (!immutableImage(image)) throw new Error('worker image build did not return an immutable identity')
  const inspect = JSON.parse(docker(['image', 'inspect', image]))[0]
  if (inspect.Id !== image || inspect.Config.Labels?.['software.harborline.source'] !== revision
    || inspect.Config.Labels?.['software.harborline.recipe'] !== sha256(recipe))
    throw new Error('worker image provenance differs from the trusted build')
  return {image, sourceRevision: revision, dockerfileSha256: sha256(recipe)}
}

function trackedPaths(repositoryRoot) {
  return execFileSync('git', ['ls-files', '-z'], {cwd: repositoryRoot, encoding: 'utf8'}).split('\0').filter(Boolean)
}

export function phase4InputFiles(repositoryRoot, inventory) {
  const deleted = new Set(inventory.deletedPaths ?? [])
  const subject = inventory.subjectInputs?.map(file => file.path) ?? trackedPaths(repositoryRoot)
  return [...new Set([...subject, ...inventory.files.map(file => file.path)])].filter(file => !deleted.has(file)).sort()
}

// Copy only measured source. Private Git config, hooks and credentials are not inputs.
function inputView(repositoryRoot, destination, files, objectTarget = '/git-objects', repository = 'harborline-platform', revision, modes) {
  for (const file of files) {
    const target = resolve(destination, file)
    if (!inside(destination, target)) throw new Error('worker input path escapes its root')
    mkdirSync(dirname(target), {recursive: true})
    const bytes = revision ? execFileSync('git', ['cat-file', 'blob', `${revision}:${file}`], {cwd: repositoryRoot, maxBuffer: 128 * 1024 * 1024})
      : regularTreeFile(repositoryRoot, file)
    writeFileSync(target, bytes, {mode: revision ? modes.get(file) : lstatSync(resolve(repositoryRoot, file)).mode & 0o777})
  }
  const dotgit = resolve(destination, '.git')
  mkdirSync(resolve(dotgit, 'objects/info'), {recursive: true})
  mkdirSync(resolve(dotgit, 'refs'))
  writeFileSync(resolve(dotgit, 'HEAD'), (revision ?? git(repositoryRoot, 'rev-parse', 'HEAD')) + '\n')
  writeFileSync(resolve(dotgit, 'config'), '[core]\nrepositoryformatversion = 0\nbare = false\n[remote "origin"]\nurl = https://github.com/Harborline-Software/' + repository + '\n')
  writeFileSync(resolve(dotgit, 'packed-refs'), git(repositoryRoot, 'show-ref') + '\n')
  writeFileSync(resolve(dotgit, 'objects/info/alternates'), objectTarget + '\n')
  if (revision) execFileSync('git', ['read-tree', revision], {cwd: repositoryRoot,
    env: {...process.env, GIT_INDEX_FILE: resolve(dotgit, 'index')}})
  else copyFileSync(resolve(repositoryRoot, git(repositoryRoot, 'rev-parse', '--git-path', 'index')), resolve(dotgit, 'index'))
}

export function materializePhase4ApiInput(source, destination, revision) {
  if (!/^[0-9a-f]{40}$/.test(revision ?? '') || git(source, 'rev-parse', `${revision}^{commit}`) !== revision)
    throw new Error('worker API input requires an exact available commit')
  const rows = execFileSync('git', ['ls-tree', '-r', '-z', '--full-tree', revision], {cwd: source, encoding: 'utf8'})
    .split('\0').filter(Boolean).map(row => {
      const match = /^(100644|100755) blob [0-9a-f]{40}\t([\s\S]+)$/.exec(row)
      if (!match) throw new Error('worker API input requires regular Git blobs')
      return {path: match[2], mode: parseInt(match[1], 8) & 0o777}
    })
  inputView(source, destination, rows.map(row => row.path), '/api-objects', 'harborline-api', revision,
    new Map(rows.map(row => [row.path, row.mode])))
}

// Match the ledger-data producer: only these canonical metadata lines cross the boundary.
// A local Control checkout is projected too; its Git metadata and prose are never worker inputs.
export function stagePhase4ControlLedger(source, destination) {
  source = resolve(source); destination = resolve(destination)
  if (!lstatSync(source).isDirectory() || !lstatSync(destination).isDirectory()
    || inside(source, destination) || inside(destination, source))
    throw new Error('control ledger requires separate real directory roots')
  for (const [directory, field, leaf] of [['research', 'reach-platform', 'note.md'], ['tickets', 'status', 'ticket.md']]) {
    const folder = resolve(source, directory)
    if (!existsSync(folder)) continue
    if (!lstatSync(folder).isDirectory()) throw new Error('control ledger input must be a real directory')
    for (const name of readdirSync(folder)) {
      if (!/^[RT]-\d+-[a-z0-9-]+$/.test(name)) continue
      if (!lstatSync(resolve(folder, name)).isDirectory()) throw new Error('control ledger record must be a real directory')
      const file = `${directory}/${name}/${leaf}`
      if (!existsSync(resolve(source, file))) continue
      const text = regularTreeFile(source, file).toString('utf8')
      const value = new RegExp(`^${field}:\\s*(.*)$`, 'm').exec(text)?.[1]
        ?? (directory === 'research' ? /^reach:\s*(.*)$/m.exec(text)?.[1] : undefined)
      if (!value || !/^[A-Za-z0-9 ._:/-]{1,300}$/.test(value)) continue
      const output = resolve(destination, directory, name)
      mkdirSync(output, {recursive: true})
      writeFileSync(resolve(output, leaf), `${field}: ${value}\n`)
    }
  }
}

const shardMount = '/external/shards'
export function galleryWorkerArguments(args, reports) {
  return args.map(arg => {
    if (!arg.startsWith('--merge=')) return arg
    if (!reports || arg !== '--merge=' + reports) throw new Error('undeclared gallery merge directory')
    return '--merge=' + shardMount
  })
}

const installOutputs = {
  'root-clean-install': 'node_modules',
  'npm-clean-install': 'projections/react/ui/hlp.ui.button/node_modules',
  'forms-contracts-clean-install': 'projections/typescript/contracts/hlp.contracts.forms/node_modules',
  'rule-runtime-clean-install': 'projections/typescript/foundation/hlp.foundation.rule-runtime/node_modules',
  'rule-authoring-clean-install': 'projections/typescript/foundation/hlp.foundation.rule-authoring/node_modules',
  'copilot-contracts-clean-install': 'projections/typescript/application/hlp.copilot.contracts/node_modules',
}

// Ownership is selected by the checked step, never by its command or requested environment.
export function phase4StepOwnsOutput(id, path, declarations = new Set()) {
  const installed = installOutputs[id]
  if (installed && (path === installed || path.startsWith(installed + '/'))) return true
  if (path === 'home/.nuget/packages')
    return ['nuget-setup', 'dotnet-restore', 'ui-shared-conformance', 'package-consumers'].includes(id)
  if (/(?:^|\/)node_modules(?:\/|$)/.test(path)) {
    if (id === 'package-consumers' && path.startsWith(installOutputs['copilot-contracts-clean-install'])) return true
    if (id === 'gallery-gate' && path.startsWith('gallery/')) return true
    return false
  }
  if (path === 'artifacts/packages') return id === 'package-consumers'
  if (path === 'artifacts/quality/coverage') return id === 'native-tests'
  if (path === 'artifacts/gallery-screenshots' || path === '.packages' || path.startsWith('gallery/'))
    return id === 'gallery-gate'
  if (path === '.claude/gate-evidence') return id === 'ui-shared-conformance'
  if (/(?:^|\/)obj$/.test(path)) return ['dotnet-restore', 'build', 'native-tests', 'ui-shared-conformance', 'package-consumers'].includes(id)
  if (/(?:^|\/)bin$/.test(path)) return ['build', 'native-tests', 'ui-shared-conformance', 'package-consumers'].includes(id)
  if (/(?:^|\/)TestResults$/.test(path)) return ['native-tests', 'perf-budgets', 'ui-shared-conformance'].includes(id)
  // Remaining paths are measured TypeScript/React declaration outputs from the producer census.
  return declarations.has(path) && ['build', 'ui-shared-conformance', 'package-consumers'].includes(id)
}

// Follow supported test scripts without executing them; caches belong only to the step using that config.
export function phase4ViteOutputs(root, files) {
  const measured = new Set(files), outputs = new Map()
  const add = (path, id) => {
    if (!inside(root, resolve(root, path)) || measured.has(path)
      || files.some(file => file.startsWith(path + '/')))
      throw new Error('Vite derived output overlaps measured inputs')
    if (!outputs.has(path)) outputs.set(path, new Set())
    outputs.get(path).add(id)
  }
  const packageAt = path => measured.has(path + '/package.json')
    ? JSON.parse(regularTreeFile(root, path + '/package.json')) : null
  const ui = 'projections/react/ui/hlp.ui.button'
  const uiPackage = packageAt(ui)
  function command(id, text, cwd, scripts, active = new Set()) {
    for (const part of text.split('&&')) {
      const script = part.trim().match(/^npm run ([\w:-]+)$/)?.[1]
      if (script) {
        if (active.has(script) || typeof scripts[script] !== 'string') throw new Error('unsupported Vite script closure')
        command(id, scripts[script], cwd, scripts, new Set([...active, script]))
      } else if (/^\s*vitest run(?:\s|$)/.test(part)) {
        const loader = part.match(/--configLoader\s+([^\s]+)/)?.[1]
        if (loader && !['bundle', 'runner'].includes(loader)) throw new Error('unsupported Vite config loader')
        const config = part.match(/--config\s+([^\s]+)/)?.[1]
        const configPath = relative(root, resolve(root, cwd, config ?? 'vitest.config.ts')).split(sep).join('/')
        const configText = measured.has(configPath) ? regularTreeFile(root, configPath).toString('utf8') : ''
        if (config && !measured.has(configPath)) throw new Error('Vite config is not a measured input')
        const testRoot = relative(root, resolve(root, cwd, part.match(/--root\s+([^\s]+)/)?.[1] ?? '.')).split(sep).join('/')
        let packageRoot = testRoot
        while (packageRoot && !measured.has(packageRoot + '/package.json')) {
          const parent = dirname(packageRoot)
          packageRoot = parent === '.' ? '' : parent
        }
        if (/\bcacheDir\s*:/.test(configText)) {
          if (!/cacheDir\s*:\s*resolve\(import\.meta\.dirname,\s*['"]\.vite['"]\)/.test(configText))
            throw new Error('unsupported Vite cache location')
          add(dirname(configPath) + '/.vite', id)
        } else add((packageRoot ? packageRoot + '/' : '') + 'node_modules/.vite', id)
        // The output census already creates config-local node_modules. Keep that supported location.
        if (configText && loader !== 'runner')
          add(dirname(configPath) + '/node_modules/.vite-temp', id)
      }
    }
  }
  if (uiPackage) {
    command('native-tests', uiPackage.scripts['test:native'], ui, uiPackage.scripts)
    for (const file of files.filter(file => /^catalog\/modules\/hlp\.ui\.[^/]+\.json$/.test(file))) {
      const record = JSON.parse(regularTreeFile(root, file))
      if (!Object.values(record.module?.projections ?? {}).some(projection => projection.conformanceRunner)) continue
      const slug = record.moduleId.slice('hlp.ui.'.length)
      const script = slug === 'button' ? 'test:conformance' : 'test:' + slug
      if (typeof uiPackage.scripts[script] !== 'string') throw new Error('shared Vite script is not supported')
      command('ui-shared-conformance', uiPackage.scripts[script], ui, uiPackage.scripts)
    }
    for (const slug of ['data-grid', 'app-shell', 'app-layout', 'scheduler', 'schema-form'])
      command('perf-budgets', `vitest run --config ../hlp.ui.${slug}/vitest.config.ts --root ../hlp.ui.${slug}`, ui, {})
  }
  if (measured.has('tests/blazor-browser/vitest.config.ts'))
    command('native-tests', 'vitest run --config vitest.config.ts', 'tests/blazor-browser', {})
  for (const slug of ['rule-runtime', 'rule-authoring']) {
    const path = 'projections/typescript/foundation/hlp.foundation.' + slug, pkg = packageAt(path)
    if (pkg) command('native-tests', pkg.scripts.test, path, pkg.scripts)
  }
  return [...outputs].map(([path, steps]) => ({path, steps: [...steps].sort()})).sort((a, b) => a.path.localeCompare(b.path))
}

export function createPhase4ExecutionBoundary({repositoryRoot, sourceRoot, revision, inventory, env}) {
  // Snapshot checked host bytes before image preparation or any worker can start.
  const appshellFeed = preparePhase4AppshellFeed({sourceRoot, env})
  const apiRevision = env.HARBORLINE_API_REPO
    ? env.HARBORLINE_API_REVISION ?? git(env.HARBORLINE_API_REPO, 'rev-parse', 'HEAD') : undefined
  const selectedEnv = phase4WorkerEnvironment(env)
  const scratch = mkdtempSync(resolve(tmpdir(), 'harborline-phase4-workers-'))
  let state, model, sharedSchedule, nugetSetup, setupLog, failed = false
  try {
    const provenance = preparePhase4WorkerImage({sourceRoot, revision, scratch})
    const files = phase4InputFiles(repositoryRoot, inventory)
    const view = resolve(scratch, 'inputs')
    inputView(repositoryRoot, view, files)
    const objects = resolve(repositoryRoot, git(repositoryRoot, 'rev-parse', '--git-path', 'objects'))
    const declarations = new Set()
    const viteOutputs = phase4ViteOutputs(view, files)
    const viteResources = viteOutputs.map(cache => {
      const parent = dirname(cache.path)
      // A config-only node_modules contains no installed dependencies; own that empty output directly.
      const path = cache.path.endsWith('/.vite-temp') && !files.includes(dirname(parent) + '/package.json')
        ? parent : cache.path
      return {...cache, path}
    })
    const outputs = new Set(['node_modules', 'artifacts/packages', 'artifacts/quality/coverage',
      'artifacts/gallery-screenshots', '.packages', 'gallery/blueprint/generated',
      'gallery/tests/test-results', 'gallery/tests/playwright-report', '.claude/gate-evidence'])
    for (const file of files) {
      const parent = dirname(file)
      if (file.endsWith('.csproj')) for (const leaf of ['bin', 'obj', 'TestResults']) outputs.add(`${parent}/${leaf}`)
      if (/\/package.json$/.test(file) && !file.startsWith('tests/package-consumers/')) outputs.add(`${parent}/node_modules`)
      if (/(?:^|\/)vitest.config\.[^/]+$/.test(file)) {
        outputs.add(`${parent}/node_modules`)
      }
      if (/(?:^|\/)tsconfig(?:\.[\w-]+)?\.json$/.test(file)) {
        const out = regularFile(resolve(view, file)).toString('utf8').match(/"outDir"\s*:\s*"([^"]+)"/)?.[1]
        if (out) {
          const path = relative(view, resolve(view, parent, out)).split(sep).join('/')
          outputs.add(path); declarations.add(path)
        }
      }
    }
    const reactProducer = 'projections/react/ui/hlp.ui.button/scripts/build.mjs'
    if (files.includes(reactProducer)) {
      for (const moduleId of parseReactAggregateContributions(regularTreeFile(view, reactProducer).toString('utf8'))) {
        if (!/^hlp\.ui\.[a-z0-9-]+$/.test(moduleId)) throw new Error('unsupported React producer output module')
        const path = `projections/react/ui/${moduleId}/dist`
        outputs.add(path); declarations.add(path)
      }
    }
    outputs.add('gallery/projections/react/dist')
    for (const {path} of viteOutputs) outputs.add(path)
    const paths = [...outputs].sort().filter((path, _, all) => !all.some(other => other !== path && path.startsWith(other + '/')))
    for (const path of paths) {
      if (!inside(view, resolve(view, path)) || files.some(file => file === path || file.startsWith(path + '/')))
        throw new Error(`worker output overlaps a measured input: ${path}`)
      mkdirSync(resolve(view, path), {recursive: true})
    }
    const prerequisites = resolve(scratch, 'prerequisites')
    mkdirSync(prerequisites)
    const feedDirectory = resolve(prerequisites, 'feed')
    appshellFeed.stage(feedDirectory)
    const feedSeal = sealPhase4Output(feedDirectory)
    const resources = [
      ...paths.filter(path => !viteResources.some(cache => cache.path === path)).map(path => ({key: 'tree/' + path, path, target: '/workspace/' + path,
        initial: resolve(view, path), ...(path === '.packages'
          || path.startsWith('gallery/') && path.endsWith('/node_modules') ? {readers: []} : {})})),
      ...viteResources.map(({path, steps}) => ({key: 'tree/' + path, path, steps, fresh: true,
        target: '/workspace/' + path, initial: resolve(prerequisites, 'empty', path)})),
      {key: 'home/.nuget/packages', path: 'home/.nuget/packages', target: '/home/worker/.nuget/packages',
        initial: resolve(prerequisites, 'home/.nuget/packages'),
        readers: ['dependency-ledger', 'build', 'native-tests', 'perf-budgets']},
    ]
    for (const resource of resources) mkdirSync(resource.initial, {recursive: true})
    for (const {path} of viteOutputs) mkdirSync(resolve(view, path), {recursive: true})
    const owners = new Map()
    const steps = []
    const mapPath = value => typeof value === 'string' && inside(repositoryRoot, value)
      ? '/workspace/' + relative(repositoryRoot, value).split(sep).join('/')
      : typeof value === 'string' && inside(sourceRoot, value)
        ? '/workspace/' + relative(sourceRoot, value).split(sep).join('/') : value
    const baseEnv = {...selectedEnv}
    Object.assign(baseEnv, runnerEnvironment, {HOME: '/home/worker', TMPDIR: '/tmp',
      GIT_OPTIONAL_LOCKS: '0', DOTNET_CLI_HOME: '/home/worker',
      PNPM_CONFIG_STORE_DIR: '/home/worker/.local/share/pnpm/store',
      NUGET_PACKAGES: '/home/worker/.nuget/packages', PLAYWRIGHT_BROWSERS_PATH: '/home/worker/.cache/ms-playwright',
      HARBORLINE_TEST_SYFT: '/usr/local/bin/syft'})
    baseEnv.HARBORLINE_PHASE4_WORKER = '1'
    if (env.HARBORLINE_GALLERY_CAPTURE_DIR) {
      const capture = mapPath(resolve(env.HARBORLINE_GALLERY_CAPTURE_DIR))
      if (!capture.startsWith('/workspace/artifacts/gallery-screenshots/'))
        throw new Error('unhandled gallery capture output location')
      baseEnv.HARBORLINE_GALLERY_CAPTURE_DIR = capture
    }
    if (env.GITHUB_WORKSPACE) baseEnv.GITHUB_WORKSPACE = '/workspace'
    const external = []
    if (env.GITHUB_EVENT_PATH) {
      const file = resolve(scratch, 'event.json')
      writeFileSync(file, regularFile(resolve(env.GITHUB_EVENT_PATH)))
      external.push({source: file, target: '/external/event.json', readOnly: true})
      baseEnv.GITHUB_EVENT_PATH = '/external/event.json'
    }
    const shardReports = env.HARBORLINE_GALLERY_SHARD_REPORTS
    for (const [key, target] of [['HARBORLINE_CONTROL_REPO', '/external/control'],
      ['HARBORLINE_API_REPO', '/external/api'], ['HARBORLINE_GALLERY_SHARD_REPORTS', shardMount]]) {
      if (!env[key]) continue
      if (key === 'HARBORLINE_GALLERY_SHARD_REPORTS') {
        external.push({source: resolve(env[key]), target, readOnly: true})
      } else if (key === 'HARBORLINE_CONTROL_REPO') {
        const destination = resolve(scratch, 'control')
        mkdirSync(destination)
        stagePhase4ControlLedger(env[key], destination)
        external.push({source: destination, target, readOnly: true})
      } else {
        const destination = resolve(scratch, basename(target))
        mkdirSync(destination)
        materializePhase4ApiInput(env[key], destination, apiRevision)
        external.push({source: resolve(env[key], git(env[key], 'rev-parse', '--git-path', 'objects')),
          target: '/api-objects', readOnly: true})
        baseEnv.HARBORLINE_API_REVISION = apiRevision
        external.push({source: destination, target, readOnly: true})
      }
      baseEnv[key] = target
    }
    function execute({id, executable, args, cwd = repositoryRoot, stepEnvironment = {}, auxiliary = false}) {
      if (failed) throw new Error('isolated execution already failed')
      if (id !== 'nuget-setup' && !nugetSetup?.completed) throw new Error('complete NuGet setup required before checked execution')
      if (nugetSetup && steps.length === 0 && auxiliary) throw new Error('checked execution must consume NuGet setup first')
      let result
      try {
        if (Object.hasOwn(stepEnvironment, 'HARBORLINE_PACKAGE_CONSUMER_SCRATCH'))
          throw new Error('package-consumer scratch is selected only by the boundary')
        if (state && sealPhase4Output(state.directory).sha256 !== state.seal.sha256)
          throw new Error('sealed predecessor output changed')
        if (sealPhase4Output(feedDirectory).sha256 !== feedSeal.sha256)
          throw new Error('sealed pinned feed changed')
        if (nugetSetup && steps.length === 0) {
          nugetSetup.successorInputSha256 = state.seal.sha256
          nugetSetup.consumedBy = id
        }
        const directory = resolve(scratch, `output-${steps.length}-${id}`)
        mkdirSync(directory)
        ownedOutputDirectory(directory, resolve(directory, 'home'), true)
        // Only authorized successors receive a writable copy. All other reads stay with the last owner.
        const mergingGallery = id === 'gallery-gate' && args.some(arg => arg.startsWith('--merge='))
        const owns = resource => !mergingGallery && (resource.steps ? resource.steps.includes(id)
          : phase4StepOwnsOutput(id, resource.path, declarations))
        const visible = resources.filter(resource => resource.steps ? owns(resource)
          : !resource.readers || owns(resource) || resource.readers.includes(id))
        const writable = visible.filter(owns)
        for (const owner of new Set(owners.values()))
          if (sealPhase4Output(owner.directory).sha256 !== owner.seal.sha256)
            throw new Error('sealed dependency owner output changed')
        for (const resource of writable) {
          const destination = resolve(directory, resource.key), owner = !resource.fresh && owners.get(resource.key)
          ownedOutputDirectory(directory, dirname(destination), true)
          if (owner) {
            ownedOutputDirectory(owner.directory, resolve(owner.directory, resource.key))
            rmSync(destination, {recursive: true, force: true})
            cpSync(resolve(owner.directory, resource.key), destination,
              {recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true})
          } else ownedOutputDirectory(directory, destination, true)
        }
        mkdirSync(resolve(directory, 'reports'), {recursive: true})
        let command = [executable === process.execPath ? 'node' : basename(executable) === 'dotnet' ? 'dotnet' : executable,
          ...(id === 'gallery-gate' ? galleryWorkerArguments(args, shardReports) : args).map(mapPath)]
        if (id === 'ui-gate-model') command.push('--output=/outputs/reports/ui-gate-model.json')
        if (id === 'catalog-final') {
          if (!model) throw new Error('fresh UI model output is absent')
          command.push('--ui-gate-model-report=/sealed/ui-gate-model.json', `--ui-gate-model-sha256=${model.sha256}`)
        }
        const mounts = [{source: objects, target: '/git-objects', readOnly: true},
          {source: resolve(directory, 'home'), target: '/home/worker', readOnly: false},
          ...visible.filter(resource => !(owns(resource) && resource.target.startsWith('/home/worker/'))
            && !writable.some(parent => parent !== resource
            && resource.target.startsWith(parent.target + '/'))).map(resource => ({
              source: owns(resource) ? resolve(directory, resource.key)
                : owners.has(resource.key) ? resolve(owners.get(resource.key).directory, resource.key) : resource.initial,
              target: resource.target, readOnly: !owns(resource)})),
          ...external,
          ...(id === 'package-consumers' ? [{source: feedDirectory, target: '/previous', readOnly: true}] : []),
          ...(model ? [{source: model.file, target: '/sealed/ui-gate-model.json', readOnly: true}] : [])]
        const consumerScratch = id === 'package-consumers' ? resolve(directory, 'package-consumer-scratch') : null
        if (consumerScratch) mkdirSync(consumerScratch)
        const workerEnv = {...baseEnv, ...stepEnvironment,
          ...(consumerScratch ? {HARBORLINE_PACKAGE_CONSUMER_SCRATCH: '/outputs/package-consumer-scratch'} : {})}
        try {
          result = runPhase4Worker({image: provenance.image, inputRoot: view, outputRoot: directory, command,
            mounts, cwd: mapPath(cwd), env: workerEnv, registryRoot: env.HARBORLINE_PHASE4_WORKER_REGISTRY})
        } finally {
          if (consumerScratch) rmSync(consumerScratch, {recursive: true, force: true})
        }
        if (result.status !== 0) { failed = true; return result }
        // Installed dependencies retain empty mount points, never a later test's writable cache.
        for (const resource of writable.filter(resource => /(?:^|\/)node_modules$/.test(resource.path)))
          for (const cache of viteOutputs.filter(cache => cache.path.startsWith(resource.path + '/')))
            ownedOutputDirectory(directory, resolve(directory, 'tree', cache.path), true)
        const seal = sealPhase4Output(directory)
        const owner = {directory, seal}
        for (const resource of writable.filter(resource => !resource.fresh)) owners.set(resource.key, owner)
        if (id === 'ui-gate-model') {
          const file = resolve(directory, 'reports/ui-gate-model.json'), bytes = regularTreeFile(directory, 'reports/ui-gate-model.json')
          if (JSON.stringify(JSON.parse(bytes)) !== JSON.stringify(JSON.parse(result.stdout)))
            throw new Error('UI model file differs from its step report')
          model = {file, sha256: sha256(bytes)}
        }
        if (id === 'ui-shared-conformance')
          sharedSchedule = regularTreeFile(directory, 'tree/.claude/gate-evidence/ui-shared-schedule.json')
        state = {directory, seal}
        if (!auxiliary) steps.push({id, status: result.status, completed: result.completed, outputSha256: seal.sha256})
        return result
      } catch (error) {
        failed = true
        if (result) return {...result, error}
        throw error
      }
    }
    return {execute, appshellFeedEnvironment: () => ({...appshellFeed.workerEnvironment}),
      prepareNuget: () => {
        if (state || nugetSetup) throw new Error('NuGet setup must start from fresh invocation state')
        const inputs = measureNugetSetupInputs(view)
        const result = execute({id: 'nuget-setup', executable: 'python3',
          args: ['-c', nugetSetupScript, ...nugetRestoreCommand], auxiliary: true})
        setupLog = (result.stdout ?? '') + (result.stderr ?? '')
        nugetSetup = {command: nugetRestoreCommand, preparerSha256: sha256(nugetSetupScript), inputs,
          ...provenance, testedTree: inventory.testedTree, initiallyEmpty: true,
          completed: result.status === 0 && result.completed === true && !result.error,
          exitCode: result.status, outputSha256: state?.seal.sha256}
        if (!nugetSetup.completed) throw new Error('isolated NuGet setup failed')
        return nugetSetup
      },
      receipt: () => ({schemaVersion: 1, completed: !failed && nugetSetup?.completed === true,
        testedTree: inventory.testedTree, ...provenance, steps, nugetSetup}),
      exportReports: directory => {
        if (setupLog !== undefined) {
          mkdirSync(directory, {recursive: true})
          writeFileSync(resolve(directory, 'nuget-setup.log'), setupLog)
        }
        if (sharedSchedule) {
          mkdirSync(directory, {recursive: true})
          writeFileSync(resolve(directory, 'ui-shared-schedule.json'), sharedSchedule)
        }
      },
      close: () => rmSync(scratch, {recursive: true, force: true})}
  } catch (error) {
    rmSync(scratch, {recursive: true, force: true})
    throw error
  }
}
