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

// Only these fixed gallery-owned data roots travel to the controller; dependencies never do.
function galleryReportSeals(outputRoot) {
  return Object.fromEntries(['test-results', 'playwright-report'].map(name => {
    const root = resolve(outputRoot, 'tree/gallery/tests', name)
    ownedOutputDirectory(outputRoot, root)
    const seal = sealPhase4Output(root)
    if (seal.entries.some(entry => entry.type === 'link')) throw new Error('gallery report data must not contain links')
    return [name, seal]
  }))
}
export function collectPhase4GalleryReports({outputRoot, destination, seals}) {
  const current = galleryReportSeals(outputRoot)
  if (JSON.stringify(current) !== JSON.stringify(seals)) throw new Error('completed gallery report data changed')
  destination = resolve(destination)
  if (inside(outputRoot, destination) || inside(destination, outputRoot)) throw new Error('gallery collection overlaps worker output')
  ownedOutputDirectory(dirname(destination), dirname(destination))
  if (existsSync(destination)) throw new Error('gallery collection destination must be fresh')
  mkdirSync(destination)
  const collected = {}
  for (const name of ['test-results', 'playwright-report']) {
    const target = resolve(destination, name)
    cpSync(resolve(outputRoot, 'tree/gallery/tests', name), target, {recursive: true, errorOnExist: true, force: false})
    collected[name] = sealPhase4Output(target)
    // Report data must match; a controller umask may remove group-write from copied viewer assets.
    const data = seal => seal.entries.map(({mode, ...entry}) => entry)
    if (JSON.stringify(data(collected[name])) !== JSON.stringify(data(current[name])))
      throw new Error('collected gallery report data differs')
  }
  return {directory: destination, seals: collected, sourceSeals: current}
}

export function assertPhase4QualificationIdentity({expectedPullRequest, repository, eventName, event, head, base}) {
  const pr = event?.pull_request
  if (typeof repository !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(repository)
    || !Number.isSafeInteger(expectedPullRequest) || expectedPullRequest <= 0 || eventName !== 'pull_request'
    || event?.number !== expectedPullRequest || pr?.number !== expectedPullRequest || pr.draft !== false
    || pr.head?.repo?.full_name !== repository || pr.base?.repo?.full_name !== repository
    || !/^[0-9a-f]{40}$/.test(head ?? '') || !/^[0-9a-f]{40}$/.test(base ?? '')
    || pr.head.sha !== head || pr.base.sha !== base) throw new Error('unsigned qualification identity mismatch')
}

// Project and feed declarations are data. Only the pinned SDK imports participate in setup restore.
const nugetPlanScript = String.raw`
import pathlib, xml.etree.ElementTree as xml, json, re, hashlib, posixpath, sys, collections
root, output = map(pathlib.Path, sys.argv[1:])
inputs = {}
def read(path):
    if path != posixpath.normpath(path) or path.startswith('/') or '..' in path.split('/') or ':' in path:
        raise RuntimeError('unsupported restore declaration path')
    file = root
    for part in path.split('/'):
        file = file / part
        if file.is_symlink():
            raise RuntimeError('linked restore declaration refused: ' + path)
    data = file.read_bytes()
    inputs[path] = hashlib.sha256(data).hexdigest()
    return data

def element(path):
    return xml.fromstring(read(path))

def write(path, node):
    file = output / path
    file.parent.mkdir(parents=True, exist_ok=True)
    xml.ElementTree(node).write(file, encoding='utf-8', xml_declaration=True)

def version(value):
    if not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', value):
        raise RuntimeError('restore requires an exact declared package version')
    return value

sdk_bytes = read('global.json')
global_config = json.loads(sdk_bytes)
sdk = global_config['sdk']
if set(global_config) != {'sdk'} or set(sdk) - {'version', 'rollForward'} or sdk.get('rollForward', 'disable') != 'disable':
    raise RuntimeError('unsupported SDK selection policy')
version(sdk['version'])
config_bytes = read('NuGet.Config')
config = xml.fromstring(config_bytes)
sources = config.find('packageSources')
if config.tag != 'configuration' or any(e.tag not in ['packageSources', 'config'] for e in config) or any(e.tag != 'add' or e.attrib != {'key': 'signatureValidationMode', 'value': 'accept'} for group in config.findall('config') for e in group):
    raise RuntimeError('unsupported NuGet source policy')
if sources is None or [e.tag for e in sources] not in [['clear'], ['clear', 'add']] or config.find('packageSourceCredentials') is not None:
    raise RuntimeError('unsupported NuGet source policy')
if len(sources) == 2 and sources[1].attrib != {'key': 'nuget.org', 'value': 'https://api.nuget.org/v3/index.json', 'protocolVersion': '3'}:
    raise RuntimeError('unsupported NuGet source policy')
central_xml = element('Directory.Packages.props')
if central_xml.tag != 'Project' or any(e.tag in ['Import', 'Target', 'UsingTask', 'Choose', 'When', 'Otherwise', 'PackageReference', 'PackageDownload', 'ProjectReference', 'FrameworkReference', 'Sdk'] or 'Condition' in e.attrib for e in central_xml.iter()):
    raise RuntimeError('unsupported central NuGet pin layout')
properties = {}
for group in central_xml:
    if group.tag == 'PropertyGroup':
        for row in group:
            if list(row):
                raise RuntimeError('unsupported central NuGet property')
            properties[row.tag] = row.text or ''

def value(text):
    match = re.fullmatch(r'\$\(([A-Za-z_][A-Za-z0-9_]*)\)', text)
    return properties.get(match[1]) if match else text

central, ledger = {}, []
for row in central_xml.iter('PackageVersion'):
    name, text = row.get('Include', ''), row.get('Version', '')
    if row.attrib.keys() - {'Include', 'Version', 'Justification'} or not re.fullmatch(r'[A-Za-z0-9_.-]+', name) or name.lower() in {n.lower() for n in central}:
        raise RuntimeError('NuGet setup requires unique exact central pins')
    if name.startswith('Harborline.'):
        continue
    central[name] = value(text)
    if '$(' not in text:
        ledger.append({'id': name, 'version': version(text)})

roots, records, overrides, additions = [], [], {}, []
if (root / 'Harborline.Platform.slnx').exists():
    solution = element('Harborline.Platform.slnx')
    roots = [e.attrib['Path'] for e in solution.iter('Project')]
    build = element('Directory.Build.props')
    for row in build.iter():
        if row.tag in ['Target', 'UsingTask', 'Choose', 'When', 'Otherwise', 'PackageReference', 'PackageVersion', 'ProjectReference', 'FrameworkReference', 'PackageDownload', 'Sdk']:
            raise RuntimeError('unsupported shared restore logic')
        if row.tag == 'Import' and row.attrib != {'Project': '$(MSBuildThisFileDirectory)artifacts/packages/nuget/packed-version.props', 'Condition': "Exists('$(MSBuildThisFileDirectory)artifacts/packages/nuget/packed-version.props')"}:
            raise RuntimeError('unsupported shared restore import')
    for group in build:
        if group.tag == 'PropertyGroup' and not group.attrib:
            for row in group:
                if not row.attrib and not list(row):
                    properties[row.tag] = row.text or ''
    if properties.get('TargetFramework') != 'net11.0' or properties.get('HarborlineLibraryTargetFramework') != 'net10.0' or properties.get('TreatWarningsAsErrors') != 'true':
        raise RuntimeError('unsupported declared restore framework or warning policy')
    library = element('projections/dotnet/Harborline.PackageTargetFramework.props')
    condition = "'$(IsPackable)' == 'true' and $(PackageId.StartsWith('Harborline.'))"
    for group in library:
        if group.attrib != {'Condition': condition}:
            raise RuntimeError('unsupported library restore rule')
        for row in group:
            if row.tag == 'TargetFramework' and row.text == '$(HarborlineLibraryTargetFramework)':
                continue
            if row.tag == 'PackageVersion' and set(row.attrib) == {'Update', 'Version'}:
                for name in row.attrib['Update'].split(';'):
                    overrides[name] = version(value(row.attrib['Version']) or '')
            elif row.tag == 'PackageReference' and set(row.attrib) == {'Include', 'Condition'}:
                names = re.findall(r"'\$\(PackageId\)' == '([A-Za-z0-9_.-]+)'", row.attrib['Condition'])
                rest = re.sub(r"'\$\(PackageId\)' == '[A-Za-z0-9_.-]+'", '', row.attrib['Condition'])
                if not names or re.sub(r'\bor\b|\s+', '', rest):
                    raise RuntimeError('unsupported library restore dependency')
                additions.append({'id': row.attrib['Include'], 'packageIds': names})
            else:
                raise RuntimeError('unsupported library restore declaration')
    targets = element('Directory.Build.targets')
    if any(e.tag in ['Import', 'Target', 'UsingTask', 'Choose', 'When', 'Otherwise'] for e in targets.iter()):
        raise RuntimeError('unsupported shared restore logic')
    groups = [g for g in targets if g.tag == 'ItemGroup']
    if len(groups) != 1 or groups[0].attrib != {'Condition': "$([System.String]::Copy('$(MSBuildProjectName)').EndsWith('.Tests'))"} or len(groups[0]) != 1 or groups[0][0].attrib != {'Include': 'coverlet.collector', 'PrivateAssets': 'all'}:
        raise RuntimeError('unsupported implicit test dependency')
    pending, projects = list(roots), {}
    while pending:
        path = pending.pop()
        if path in projects:
            continue
        project = element(path)
        if set(project.attrib) != {'Sdk'} or project.attrib.get('Sdk') not in ['Microsoft.NET.Sdk', 'Microsoft.NET.Sdk.Razor'] or any(e.tag in ['Import', 'Target', 'UsingTask', 'Choose', 'When', 'Otherwise', 'Sdk', 'PackageDownload', 'FrameworkReference'] or 'Condition' in e.attrib for e in project.iter()):
            raise RuntimeError('unsupported project restore logic: ' + path)
        projects[path] = project
        for ref in project.iter('ProjectReference'):
            pending.append(posixpath.normpath(posixpath.join(posixpath.dirname(path), ref.attrib['Include'].replace('\\', '/'))))
    for path, project in sorted(projects.items()):
        own = {e.tag: e.text or '' for g in project if g.tag == 'PropertyGroup' for e in g}
        if any(name in own for name in ['TargetFrameworks', 'RuntimeIdentifier', 'RuntimeIdentifiers', 'RuntimeFrameworkVersion', 'RestoreSources', 'RestoreAdditionalProjectSources', 'ManagePackageVersionsCentrally']) or 'RestorePackagesPath' in own and own['RestorePackagesPath'] != '$(MSBuildThisFileDirectory)../../../.packages/gallery':
            raise RuntimeError('unsupported project restore property: ' + path)
        pack = own.get('IsPackable', properties['IsPackable'])
        if pack not in ['true', 'false']:
            raise RuntimeError('unsupported project packability')
        identity = own.get('PackageId', pathlib.PurePosixPath(path).stem)
        released = pack == 'true' and identity.startswith('Harborline.')
        tfm = properties['HarborlineLibraryTargetFramework'] if released else value(own.get('TargetFramework', properties['TargetFramework']))
        if tfm not in ['net10.0', 'net11.0']:
            raise RuntimeError('unsupported project restore framework')
        pins = {name: value(v) if v else None for name, v in central.items()}
        if released:
            pins.update(overrides)
        refs = []
        for row in project.iter('PackageReference'):
            if row.attrib.keys() - {'Include', 'PrivateAssets'}:
                raise RuntimeError('unsupported package restore metadata')
            ref = dict(row.attrib)
            for child in row:
                if child.tag not in ['PrivateAssets', 'IncludeAssets'] or child.attrib or list(child) or '$' in (child.text or ''):
                    raise RuntimeError('unsupported package restore metadata')
                ref[child.tag] = (child.text or '').strip()
            refs.append(ref)
        if released:
            refs += [{'Include': a['id']} for a in additions if identity in a['packageIds'] and not any(r['Include'] == a['id'] for r in refs)]
        if pathlib.PurePosixPath(path).stem.endswith('.Tests') and not any(r['Include'] == 'coverlet.collector' for r in refs):
            refs.append({'Include': 'coverlet.collector', 'PrivateAssets': 'all'})
        generated = xml.Element('Project', Sdk=project.attrib['Sdk'])
        group = xml.SubElement(generated, 'PropertyGroup')
        for name, text in [('TargetFramework', tfm), ('TreatWarningsAsErrors', properties['TreatWarningsAsErrors']), ('PackageId', identity), ('IsPackable', pack)]:
            xml.SubElement(group, name).text = text
        for name in ['OutputType', 'IsTestProject', 'AssemblyName']:
            if name in own:
                if '$' in own[name]:
                    raise RuntimeError('unsupported project property')
                xml.SubElement(group, name).text = own[name]
        warnings = [s.strip() for s in own.get('NoWarn', '').replace('$(NoWarn)', '').split(';') if s.strip().startswith('NU')]
        if any(not re.fullmatch(r'NU[0-9]+', s) for s in warnings):
            raise RuntimeError('unsupported restore warning policy')
        if warnings:
            xml.SubElement(group, 'NoWarn').text = ';'.join(warnings)
        items = xml.SubElement(generated, 'ItemGroup')
        for ref in refs:
            name = ref['Include']
            xml.SubElement(items, 'PackageReference', Version=version(pins.get(name) or ''), **ref)
        for ref in project.iter('ProjectReference'):
            if ref.attrib.keys() - {'Include', 'PrivateAssets', 'ReferenceOutputAssembly'} or list(ref):
                raise RuntimeError('unsupported project restore metadata')
            xml.SubElement(items, 'ProjectReference', **ref.attrib)
        write(path, generated)
        records.append({'sourcePath': path, 'generatedPath': path, 'targetFramework': tfm, 'packageId': identity, 'packableLibrary': released})

feed, fixtures = [], []
if (root / 'tooling/verify-package-fixtures.mjs').exists():
    script = read('tooling/verify-package-fixtures.mjs').decode()
    start = script.index('  for (const [id, version] of [')
    block = script[start:script.index('  ]) {', start)]
    for line in block.splitlines()[1:]:
        text = line.strip()
        if not text or text.startswith('//'):
            continue
        literal = re.fullmatch(r"\['([a-z0-9.]+)', '([0-9.]+)'\],", text)
        if literal:
            name, pin = literal.groups()
        else:
            match = re.fullmatch(r"\['([a-z0-9.]+)', /Include=\"([A-Za-z0-9.\\]+)\" Version=\"\(\[\^\"\]\+\)\"/\.exec\(readFileSync\(resolve\(root, 'Directory.Packages.props'\), 'utf8'\)\)\[1\]\],", text)
            if not match:
                raise RuntimeError('unsupported package-consumer feed declaration')
            name, key = match.groups()
            pin = central.get(key.replace('\\.', '.'))
        feed.append({'id': name, 'version': version(pin or '')})
    byid = {p['packageId']: p for p in records if p['packableLibrary']}
    for file in sorted((root / 'tests/package-consumers').rglob('*.csproj')):
        path = file.relative_to(root).as_posix()
        project = element(path)
        if project.attrib.get('Sdk') not in ['Microsoft.NET.Sdk', 'Microsoft.NET.Sdk.Web'] or any(e.tag in ['Import', 'Target', 'UsingTask', 'Choose', 'When', 'Otherwise'] or 'Condition' in e.attrib for e in project.iter()):
            raise RuntimeError('unsupported fixture restore logic')
        own = {e.tag: e.text for g in project if g.tag == 'PropertyGroup' for e in g}
        if own.get('TargetFramework') != 'net11.0':
            raise RuntimeError('unsupported fixture restore framework')
        generated = xml.Element('Project', Sdk=project.attrib['Sdk'])
        group = xml.SubElement(generated, 'PropertyGroup')
        xml.SubElement(group, 'TargetFramework').text = 'net11.0'
        if 'OutputType' in own:
            xml.SubElement(group, 'OutputType').text = own['OutputType']
        items = xml.SubElement(generated, 'ItemGroup')
        model = 'fixture-requirements/' + file.parent.name + '/' + file.parent.name + '.Requirements.csproj'
        for ref in project.iter('PackageReference'):
            name, pin = ref.attrib['Include'], ref.attrib['Version']
            if set(ref.attrib) != {'Include', 'Version'}:
                raise RuntimeError('unsupported fixture package metadata')
            if name.startswith('Harborline.'):
                if pin != '$(HarborlinePackedVersion)' or name not in byid:
                    raise RuntimeError('unmeasured first-party fixture requirement')
                xml.SubElement(items, 'ProjectReference', Include=posixpath.relpath(byid[name]['generatedPath'], posixpath.dirname(model)))
            else:
                if central.get(name) != pin:
                    raise RuntimeError('unjustified fixture package pin')
                xml.SubElement(items, 'PackageReference', Include=name, Version=version(pin))
        for ref in project.iter('FrameworkReference'):
            if ref.attrib != {'Include': 'Microsoft.AspNetCore.App'}:
                raise RuntimeError('unsupported fixture framework reference')
            xml.SubElement(items, 'FrameworkReference', **ref.attrib)
        write(model, generated)
        fixtures.append({'sourcePath': path, 'generatedPath': model, 'targetFramework': 'net11.0'})

solution = xml.Element('Solution')
for path in roots + [p['generatedPath'] for p in fixtures]:
    xml.SubElement(solution, 'Project', Path=path)
for name, packages in [('Ledger', ledger), ('Feed', feed)]:
    project = xml.Element('Project', Sdk='Microsoft.NET.Sdk')
    properties = xml.SubElement(project, 'PropertyGroup')
    xml.SubElement(properties, 'TargetFramework').text = 'net11.0'
    items = xml.SubElement(project, 'ItemGroup')
    for package in packages:
        xml.SubElement(items, 'PackageDownload', Include=package['id'], Version='[' + package['version'] + ']')
    path = 'downloads/' + name + '/' + name + '.csproj'
    write(path, project)
    xml.SubElement(solution, 'Project', Path=path)
write('Restore.slnx', solution)
(output / 'global.json').write_bytes(sdk_bytes)
(output / 'NuGet.Config').write_bytes(config_bytes)
plan = {'schemaVersion': 1, 'inputs': dict(sorted(inputs.items())), 'sdk': sdk, 'sources': [dict(e.attrib) for e in sources if e.tag == 'add'], 'projects': records, 'fixtures': fixtures, 'ledgerDownloads': ledger, 'feedRequirements': feed}
(output / 'plan.json').write_text(json.dumps(plan, sort_keys=True) + '\n')
`
const nugetRestoreCommand = ['dotnet', 'restore', '/outputs/setup/Restore.slnx',
  '--configfile', '/outputs/setup/NuGet.Config', '--packages', '/home/worker/.nuget/packages',
  '--force', '--no-cache', '-v:minimal']
const nugetSetupScript = String.raw`
import pathlib, json, subprocess, sys, hashlib, re, collections, base64, zipfile, xml.etree.ElementTree as xml
root = pathlib.Path('/outputs/setup')
cache = pathlib.Path('/home/worker/.nuget/packages')
if cache.exists() and any(cache.iterdir()):
    raise RuntimeError('NuGet setup requires an empty invocation-private cache')
plan = json.loads((root / 'plan.json').read_text())
sdk = subprocess.check_output(['dotnet', '--version'], cwd=root, text=True).strip()
if sdk != plan['sdk']['version']:
    raise RuntimeError('NuGet setup SDK differs from the measured pin')
for file in root.rglob('*.csproj'):
    if any(e.tag in ['Import', 'Target', 'UsingTask', 'Choose', 'When', 'Otherwise'] for e in xml.parse(file).getroot().iter()):
        raise RuntimeError('NuGet setup accepts only controller-generated restore data')
subprocess.run(sys.argv[1:], cwd=root, check=True)
required, graphs, frameworks = {}, [], collections.defaultdict(set)
def exact(text):
    parts = [s.strip() for s in text.strip('[]').split(',')]
    if len(parts) not in [1, 2] or parts[-1] != parts[0] or not re.fullmatch(r'\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?', parts[0]):
        raise RuntimeError('NuGet setup requires exact download versions')
    return parts[0]
projects = plan['projects'] + plan['fixtures'] + [
    {'generatedPath': 'downloads/' + name + '/' + name + '.csproj', 'targetFramework': 'net11.0'} for name in ['Ledger', 'Feed']]
for project in projects:
    file = root / pathlib.Path(project['generatedPath']).parent / 'obj/project.assets.json'
    assets = json.loads(file.read_text())
    if set(assets['project']['restore'].get('sources', {})) != {s['value'] for s in plan['sources']} or any(e.get('level', '').lower() == 'error' for e in assets.get('logs', [])):
        raise RuntimeError('NuGet setup dependency or source policy differs')
    packages = []
    for key, value in assets['libraries'].items():
        if value['type'] == 'package':
            name, pin = key.rsplit('/', 1)
            required.setdefault((name.lower(), pin.lower()), set()).add(value['sha512'])
            packages.append({'id': name, 'version': pin})
    frame = assets['project']['frameworks'][project['targetFramework']]
    for row in frame.get('downloadDependencies', []):
        required.setdefault((row['name'].lower(), exact(row['version']).lower()), set())
    frameworks[project['targetFramework']].update(frame.get('frameworkReferences', {}))
    graphs.append({'generatedPath': project['generatedPath'], 'targetFramework': project['targetFramework'],
        'assetsSha256': hashlib.sha256(file.read_bytes()).hexdigest(), 'packages': packages,
        'downloadDependencies': frame.get('downloadDependencies', [])})
archives = []
for (name, pin), content_hashes in sorted(required.items()):
    folder = cache / name / pin
    file = folder / (name + '.' + pin + '.nupkg')
    if not file.is_file():
        raise RuntimeError('NuGet setup missing required archive ' + name + '/' + pin)
    data = file.read_bytes()
    archive_hash = base64.b64encode(hashlib.sha512(data).digest()).decode()
    metadata = json.loads((folder / '.nupkg.metadata').read_text())
    # NuGet contentHash and whole-archive SHA512 are distinct identities; compare each to its own record.
    if (folder / (name + '.' + pin + '.nupkg.sha512')).read_text().strip() != archive_hash or content_hashes and content_hashes != {metadata['contentHash']}:
        raise RuntimeError('NuGet setup package identity differs: ' + name + '/' + pin)
    if metadata.get('source') not in {s['value'] for s in plan['sources']}:
        raise RuntimeError('NuGet setup package source differs: ' + name + '/' + pin)
    with zipfile.ZipFile(file) as package:
        specs = [n for n in package.namelist() if n.lower().endswith('.nuspec') and '/' not in n]
        if len(specs) != 1:
            raise RuntimeError('NuGet setup package metadata differs')
        spec = xml.fromstring(package.read(specs[0]))
        fields = {e.tag.split('}')[-1]: e.text for group in spec if group.tag.split('}')[-1] == 'metadata' for e in group}
        if fields.get('id', '').lower() != name or fields.get('version', '').lower() != pin:
            raise RuntimeError('NuGet setup package version differs: ' + name + '/' + pin)
    archives.append({'id': name, 'version': pin, 'archiveSha256': hashlib.sha256(data).hexdigest(),
        'archiveSha512': archive_hash, 'contentHash': metadata['contentHash'], 'source': metadata['source']})
for package in plan['ledgerDownloads'] + plan['feedRequirements']:
    if (package['id'].lower(), package['version'].lower()) not in required:
        raise RuntimeError('NuGet setup missing exact declared package ' + package['id'] + '/' + package['version'])
sdk_file = pathlib.Path('/usr/share/dotnet/sdk') / sdk / 'Microsoft.NETCoreSdk.BundledVersions.props'
pack_rules = [dict(e.attrib, kind=e.tag) for e in xml.parse(sdk_file).getroot().iter()
    if e.tag in ['KnownFrameworkReference', 'KnownAppHostPack'] and e.attrib.get('Include') in frameworks.get(e.attrib.get('TargetFramework'), set())]
for rule in pack_rules:
    if rule['kind'] == 'KnownFrameworkReference':
        name, pin = rule['TargetingPackName'], rule['TargetingPackVersion']
        if (name.lower(), pin.lower()) not in required and not (pathlib.Path('/usr/share/dotnet/packs') / name / pin).is_dir():
            raise RuntimeError('NuGet setup missing targeting pack ' + name + '/' + pin)
info = subprocess.check_output(['dotnet', '--info'], cwd=root, text=True)
rid = re.search(r'RID:\s+(\S+)', info)
report = {'schemaVersion': 1, 'initiallyEmpty': True, 'sdkVersion': sdk, 'runtimeIdentifier': rid[1] if rid else 'unknown',
    'sdkPackRulesSha256': hashlib.sha256(sdk_file.read_bytes()).hexdigest(), 'targetingPacks': pack_rules,
    'planSha256': hashlib.sha256((root / 'plan.json').read_bytes()).hexdigest(), 'archives': archives, 'graphs': graphs,
    'solutionProjectCount': len(plan['projects']), 'fixtureRequirementCount': len(plan['fixtures']),
    'feedRequirementCount': len(plan['feedRequirements']), 'ledgerDownloadCount': len(plan['ledgerDownloads'])}
(root / 'dependency-report.json').write_text(json.dumps(report, sort_keys=True) + '\n')
print('NuGet setup supplied ' + str(len(archives)) + ' exact archives for ' + str(len(graphs)) + ' declared graphs', flush=True)
`
const nugetPreparerSha256 = () => sha256(nugetPlanScript + '\0' + nugetSetupScript)

export function writePhase4NugetPlan(root, directory) {
  mkdirSync(directory)
  // Isolated Python resolves standard modules outside candidate and user import paths.
  execFileSync('python3', ['-I', '-c', nugetPlanScript, root, directory], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024})
  return JSON.parse(regularTreeFile(directory, 'plan.json'))
}

export function measureNugetSetupInputs(root) {
  const scratch = mkdtempSync(resolve(tmpdir(), 'harborline-nuget-plan-'))
  try { return writePhase4NugetPlan(root, resolve(scratch, 'data')).inputs }
  finally { rmSync(scratch, {recursive: true, force: true}) }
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
    || setup.preparerSha256 !== nugetPreparerSha256()
    || !/^[0-9a-f]{64}$/.test(setup.outputSha256 ?? '')
    || setup.successorInputSha256 !== setup.outputSha256 || setup.consumedBy !== requiredStepIds[0]
    || !nugetSetupInputs || Object.keys(setup.inputs ?? {}).length !== Object.keys(nugetSetupInputs).length
    || Object.entries(nugetSetupInputs).some(([path, hash]) => !/^[0-9a-f]{64}$/.test(hash)
      || setup.inputs[path] !== hash)
    || !/^[0-9a-f]{64}$/.test(setup.planSha256 ?? '')
    || !/^[0-9a-f]{64}$/.test(setup.dependencyReportSha256 ?? ''))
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

export function createPhase4WorkerScratch({repositoryRoot, sourceRoot, env}) {
  let parent = tmpdir()
  // Fresh direct gates share RECEIPT_RUN; only re-entry or an explicit registry owns this lifetime.
  if (process.argv.includes('--phase4-lock-reentry') || env.HARBORLINE_PHASE4_WORKER_REGISTRY !== undefined) {
    if (!env.HARBORLINE_PHASE4_WORKER_REGISTRY) throw new Error('receipt worker scratch requires its controller registry')
    const registry = workerRegistry(env.HARBORLINE_PHASE4_WORKER_REGISTRY)
    parent = dirname(registry)
    ownedOutputDirectory(parent, registry)
    if (process.getuid && lstatSync(parent).uid !== process.getuid())
      throw new Error('receipt worker scratch parent is not controller-owned')
    if ([repositoryRoot, sourceRoot].some(root => inside(realpathSync(root), realpathSync(parent))))
      throw new Error('receipt worker scratch parent overlaps candidate or orchestration inputs')
  }
  return mkdtempSync(resolve(parent, 'harborline-phase4-workers-'))
}

export function createPhase4ExecutionBoundary({repositoryRoot, sourceRoot, revision, inventory, env}) {
  // Snapshot checked host bytes before image preparation or any worker can start.
  const appshellFeed = preparePhase4AppshellFeed({sourceRoot, env})
  const apiRevision = env.HARBORLINE_API_REPO
    ? env.HARBORLINE_API_REVISION ?? git(env.HARBORLINE_API_REPO, 'rev-parse', 'HEAD') : undefined
  const selectedEnv = phase4WorkerEnvironment(env)
  const scratch = createPhase4WorkerScratch({repositoryRoot, sourceRoot, env})
  let state, model, sharedSchedule, nugetSetup, setupLog, setupReport, galleryReports, reportExportFailure, failed = false
  try {
    const provenance = preparePhase4WorkerImage({sourceRoot, revision, scratch})
    const files = phase4InputFiles(repositoryRoot, inventory)
    const view = resolve(scratch, 'inputs')
    inputView(repositoryRoot, view, files)
    const nugetPlanDirectory = resolve(scratch, 'nuget-plan')
    const nugetPlan = writePhase4NugetPlan(view, nugetPlanDirectory)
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
        initial: resolve(prerequisites, 'home/.nuget/packages'), baseline: true,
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
        // NuGet copies always start at setup; worker writes never become another worker's inputs.
        const mergingGallery = id === 'gallery-gate' && args.some(arg => arg.startsWith('--merge='))
        const privateNativeDeclaration = resource => id === 'native-tests' && declarations.has(resource.path)
          && ['projections/typescript/contracts/hlp.contracts.forms/dist',
            'projections/typescript/application/hlp.copilot.contracts/dist'].includes(resource.path)
        const owns = resource => !mergingGallery && (resource.steps ? resource.steps.includes(id)
          : phase4StepOwnsOutput(id, resource.path, declarations) || privateNativeDeclaration(resource))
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
        // Keep nested read-only cache mount points controller-owned; rootful Docker otherwise creates them.
        for (const resource of visible.filter(resource => resource.baseline && !owns(resource)))
          ownedOutputDirectory(directory, resolve(directory, resource.key), true)
        if (id === 'nuget-setup')
          cpSync(nugetPlanDirectory, resolve(directory, 'setup'), {recursive: true, errorOnExist: true, force: false})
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
        if (id === 'gallery-gate' && !mergingGallery)
          galleryReports = {outputRoot: directory, completed: false, collected: false}
        try {
          result = runPhase4Worker({image: provenance.image, inputRoot: view, outputRoot: directory, command,
            mounts, cwd: mapPath(cwd), env: workerEnv, registryRoot: env.HARBORLINE_PHASE4_WORKER_REGISTRY})
        } finally {
          if (consumerScratch) rmSync(consumerScratch, {recursive: true, force: true})
          for (const resource of writable.filter(resource => resource.baseline && id !== 'nuget-setup'
            || privateNativeDeclaration(resource))) {
            const privateOutput = resolve(directory, resource.key)
            ownedOutputDirectory(directory, privateOutput)
            rmSync(privateOutput, {recursive: true})
          }
        }
        if (id === 'gallery-gate' && !mergingGallery && result.completed === true) {
          galleryReports.result = result
          galleryReports.seals = galleryReportSeals(directory)
          galleryReports.completed = true
        }
        if (result.status !== 0) { failed = true; return result }
        // Installed dependencies retain empty mount points, never a later test's writable cache.
        for (const resource of writable.filter(resource => /(?:^|\/)node_modules$/.test(resource.path)))
          for (const cache of viteOutputs.filter(cache => cache.path.startsWith(resource.path + '/')))
            ownedOutputDirectory(directory, resolve(directory, 'tree', cache.path), true)
        const seal = sealPhase4Output(directory)
        const owner = {directory, seal}
        for (const resource of writable.filter(resource => !resource.fresh && !privateNativeDeclaration(resource)
          && (!resource.baseline || id === 'nuget-setup')))
          owners.set(resource.key, owner)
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
        const inputs = nugetPlan.inputs
        const result = execute({id: 'nuget-setup', executable: 'python3',
          args: ['-I', '-c', nugetSetupScript, ...nugetRestoreCommand], auxiliary: true})
        setupLog = (result.stdout ?? '') + (result.stderr ?? '')
        setupReport = result.status === 0 && !result.error
          ? regularTreeFile(state.directory, 'setup/dependency-report.json') : undefined
        const report = setupReport && JSON.parse(setupReport)
        nugetSetup = {command: nugetRestoreCommand, preparerSha256: nugetPreparerSha256(), inputs,
          planSha256: sha256(regularTreeFile(nugetPlanDirectory, 'plan.json')),
          ...(report ? {dependencyReportSha256: sha256(setupReport), dependencyCounts: {
            archives: report.archives.length, projects: nugetPlan.projects.length,
            fixtureRequirements: nugetPlan.fixtures.length, feedRequirements: nugetPlan.feedRequirements.length}} : {}),
          ...provenance, testedTree: inventory.testedTree, initiallyEmpty: true,
          completed: result.status === 0 && result.completed === true && !result.error,
          exitCode: result.status, outputSha256: state?.seal.sha256}
        if (!nugetSetup.completed) throw new Error('isolated NuGet setup failed')
        return nugetSetup
      },
      receipt: () => ({schemaVersion: 1, completed: !failed && nugetSetup?.completed === true,
        testedTree: inventory.testedTree, ...provenance, steps, nugetSetup}),
      exportReports: (directory, {passed} = {}) => {
        if (reportExportFailure?.fatal) throw reportExportFailure.error
        const preserveFailure = passed === false || (passed === undefined
          && (failed || galleryReports?.result && galleryReports.result.status !== 0))
        const exportFailure = error => {
          failed = true
          if (!preserveFailure) {
            reportExportFailure = {error, fatal: true}
            throw error
          }
          reportExportFailure ??= {error, fatal: false}
          process.stderr.write(`phase-4 report export failed; scratch retained: ${error.message}\n`)
          return {status: 'deferred', message: error.message}
        }
        let playwright, reportExport
        if (galleryReports) {
          try {
            if (!galleryReports.completed) throw new Error('gallery completion and report seals are unconfirmed; retain scratch')
            mkdirSync(directory, {recursive: true})
            playwright = collectPhase4GalleryReports({...galleryReports,
              destination: resolve(directory, 'playwright-' + basename(scratch))})
            galleryReports.collected = true
          } catch (error) {
            reportExport = exportFailure(error)
          }
        }
        try {
          if (setupLog !== undefined) {
            mkdirSync(directory, {recursive: true})
            writeFileSync(resolve(directory, 'nuget-setup.log'), setupLog)
            if (setupReport) writeFileSync(resolve(directory, 'nuget-setup-dependencies.json'), setupReport)
          }
          if (sharedSchedule) {
            mkdirSync(directory, {recursive: true})
            writeFileSync(resolve(directory, 'ui-shared-schedule.json'), sharedSchedule)
          }
        } catch (error) {
          const diagnostic = exportFailure(error)
          if (reportExport) reportExport.diagnosticExportError = diagnostic.message
          else reportExport = diagnostic
        }
        return {playwright, ...(reportExport ? {reportExport} : {})}
      },
      close: () => {
        // finally also runs for subject/collection failures; deferral must not replace that diagnosis.
        if (reportExportFailure) return {removed: false, reason: 'report export failed; scratch retained'}
        if (galleryReports && !galleryReports.collected)
          return {removed: false, reason: 'gallery report collection is required before scratch cleanup'}
        rmSync(scratch, {recursive: true, force: true})
        return {removed: true}
      }}
  } catch (error) {
    rmSync(scratch, {recursive: true, force: true})
    throw error
  }
}
