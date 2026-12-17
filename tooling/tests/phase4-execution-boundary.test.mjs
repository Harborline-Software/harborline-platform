// Oracles: T-1138/#1932/#1934 storage/output contract and independently authored literal fixture bytes.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, lstatSync, readdirSync, realpathSync, linkSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve, dirname, basename, isAbsolute, relative, sep} from 'node:path'
import {runInNewContext} from 'node:vm'
import {createHash} from 'node:crypto'

const source = resolve(import.meta.dirname, '../..')
function fixture(t) {
  const root = mkdtempSync(resolve(tmpdir(), 'phase4-output-fixture-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  return root
}
function put(root, name, text) {
  const file = resolve(root, name)
  mkdirSync(dirname(file), {recursive: true})
  writeFileSync(file, text)
  return file
}
// Carry only the controller's documented cache setting into fixed conformance environments.
const feedCacheEnvironment = () => process.env.HARBORLINE_FEED_CACHE
  ? {HARBORLINE_FEED_CACHE: process.env.HARBORLINE_FEED_CACHE} : {}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Oracle: independently fixed bytes and their published SHA-256 examples, stored as manifest pins.
const feedFixturePins = [
  ['contracts', 'HARBORLINE_CONTRACTS_TARBALL', 'abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ['capability-host', 'HARBORLINE_CAPABILITY_HOST_TARBALL', 'hello', '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'],
]
function appshellFeedFixture(t) {
  const root = resolve(fixture(t), 'trusted checkout'), cache = resolve(fixture(t), 'feed cache')
  const artifacts = feedFixturePins.map(([id, env, bytes, sha256]) => {
    put(cache, sha256 + '.tgz', bytes)
    return {id, env, sha256}
  })
  put(root, 'tooling/appshell-feed-provenance.json', JSON.stringify({
    cache: {pathEnv: 'HARBORLINE_FEED_CACHE', defaultPath: '~/.harborline/feed-cache'}, artifacts}))
  return {root, cache, env: {HARBORLINE_FEED_CACHE: cache, HARBORLINE_API_REPO: resolve(root, 'api source')}}
}

test('appshell feed: a pinned cache hit is verified by the controller and no build runs in the worker', async t => {
  const {preparePhase4AppshellFeed} = await import('../phase4-execution-boundary.mjs')
  const f = appshellFeedFixture(t), output = fixture(t)
  const feed = preparePhase4AppshellFeed({sourceRoot: f.root, env: f.env})
  // The handoff must retain the exact checked bytes without rereading a host cache later.
  rmSync(f.cache, {recursive: true})
  feed.stage(output)
  for (const [, env, bytes, pin] of feedFixturePins) {
    assert.equal(feed.hostEnvironment[env], resolve(f.cache, pin + '.tgz'))
    assert.equal(feed.workerEnvironment[env], '/previous/home/.harborline/feed-cache/' + pin + '.tgz')
    assert.equal(readFileSync(resolve(output, 'home/.harborline/feed-cache', pin + '.tgz'), 'utf8'), bytes)
  }
  assert.deepEqual(Object.keys(feed.workerEnvironment).sort(),
    ['HARBORLINE_CAPABILITY_HOST_TARBALL', 'HARBORLINE_CONTRACTS_TARBALL'])
  assert.deepEqual(readdirSync(output), ['home'])
})

test('appshell feed: a missing tarball refuses before the worker starts and prints the build command starting with the directory change', async t => {
  const {createPhase4ExecutionBoundary, preparePhase4AppshellFeed} = await import('../phase4-execution-boundary.mjs')
  const f = appshellFeedFixture(t)
  rmSync(resolve(f.cache, feedFixturePins[0][3] + '.tgz'))
  // This is deliberately not an image-build checkout: the cache refusal must precede that work.
  assert.throws(() => createPhase4ExecutionBoundary({repositoryRoot: f.root, sourceRoot: f.root,
    revision: '0'.repeat(40), inventory: {files: [], testedTree: '0'.repeat(40)}, env: f.env}), error => {
    assert.match(error.message, /appshell feed: contracts.*missing/)
    const command = error.message.split('\n').at(-1)
    assert.equal(command.split(' ')[0], process.platform === 'win32' ? 'Set-Location' : 'cd')
    assert.ok(command.includes("'" + f.root + "'"), command)
    if (process.platform !== 'win32') assert.equal(command,
      `cd '${f.root}' && HARBORLINE_FEED_CACHE='${f.cache}' HARBORLINE_API_REPO='${f.env.HARBORLINE_API_REPO}' node tooling/resolve-appshell-feed.mjs`)
    return true
  })
  assert.throws(() => preparePhase4AppshellFeed({sourceRoot: f.root, env: f.env, platform: 'win32'}), error => {
    assert.equal(error.message.split('\n').at(-1),
      `Set-Location -LiteralPath '${f.root}'; if (-not $?) { throw 'Unable to change directory' }; $env:HARBORLINE_FEED_CACHE='${f.cache}'; $env:HARBORLINE_API_REPO='${f.env.HARBORLINE_API_REPO}'; node tooling/resolve-appshell-feed.mjs`)
    return true
  })
})

test('appshell feed: a tarball whose bytes differ from its pinned sha256 refuses', async t => {
  const {createPhase4ExecutionBoundary, preparePhase4AppshellFeed} = await import('../phase4-execution-boundary.mjs')
  const f = appshellFeedFixture(t)
  put(f.cache, feedFixturePins[1][3] + '.tgz', 'ordinary different bytes')
  assert.throws(() => preparePhase4AppshellFeed({sourceRoot: f.root, env: f.env}),
    /appshell feed: capability-host SHA-256 mismatch.*expected 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824/)
  assert.throws(() => createPhase4ExecutionBoundary({repositoryRoot: f.root, sourceRoot: f.root,
    revision: '0'.repeat(40), inventory: {files: [], testedTree: '0'.repeat(40)}, env: f.env}),
    /appshell feed: capability-host SHA-256 mismatch/)
})

test('UI model CLI writes its explicit output and preserves the committed input', t => {
  const root = fixture(t), output = resolve(fixture(t), 'model.json')
  put(root, 'catalog/modules.yaml', '{"modules":{}}\n')
  const committed = put(root, 'docs/evidence/gate-model/ui-gate-model.json', '{"fixture":"committed model"}\n')
  const run = spawnSync(process.execPath, [resolve(source, 'tooling/gates/run-ui-gate-model.mjs'),
    root, '--json', `--output=${output}`], {encoding: 'utf8'})
  assert.equal(run.status, 0, run.stderr)
  assert.equal(readFileSync(committed, 'utf8'), '{"fixture":"committed model"}\n')
  assert.equal(existsSync(output), true)
  const model = JSON.parse(readFileSync(output, 'utf8'))
  assert.equal(model.schemaVersion, 1)
  assert.deepEqual(model.modules, [])
  assert.deepEqual(model, JSON.parse(run.stdout))
})

test('catalog model input consumes exact fresh bytes and refuses missing binding without fallback', async t => {
  const {readUiGateModelInput} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), output = fixture(t)
  put(root, 'docs/evidence/gate-model/ui-gate-model.json',
    '{"schemaVersion":1,"modules":[{"moduleId":"hlp.ui.fixture","terminal":false}]}\n')
  const bytes = '{"schemaVersion":1,"modules":[{"moduleId":"hlp.ui.fixture","terminal":true}]}\n'
  const file = put(output, 'model.json', bytes)
  assert.deepEqual(readUiGateModelInput({repositoryRoot: root, file, sha256: digest(bytes)}),
    {'hlp.ui.fixture': {moduleId: 'hlp.ui.fixture', terminal: true}})
  assert.equal(readUiGateModelInput({repositoryRoot: root})['hlp.ui.fixture'].terminal, false)
  assert.throws(() => readUiGateModelInput({repositoryRoot: root, file}), /digest/)
  assert.throws(() => readUiGateModelInput({repositoryRoot: root, file, sha256: '0'.repeat(64)}), /digest/)
  assert.throws(() => readUiGateModelInput({repositoryRoot: root,
    file: resolve(output, 'absent.json'), sha256: digest(bytes)}), /ENOENT/)
})

test('generated cleanup preserves the output root and removes stale nested output', async t => {
  const {emptyDerivedDirectory} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), output = resolve(root, 'dist')
  const sourceFile = put(root, 'source.txt', 'fixture source A\n')
  put(output, 'old/nested.js', 'stale output\n')
  const inode = statSync(output).ino
  emptyDerivedDirectory(output)
  assert.equal(statSync(output).ino, inode)
  assert.deepEqual(readdirSync(output), [])
  assert.equal(readFileSync(sourceFile, 'utf8'), 'fixture source A\n')
  writeFileSync(resolve(output, 'current.js'), 'fresh output\n')
  assert.equal(readFileSync(resolve(output, 'current.js'), 'utf8'), 'fresh output\n')
})

test('exact execution receipt refuses wrong tree, source, inventory and absent NuGet setup', async () => {
  const {assertPhase4ExecutionReceipt} = await import('../phase4-execution-boundary.mjs')
  const expected = {testedTree: '1'.repeat(40), revision: '2'.repeat(40),
    requiredStepIds: ['ui-gate-model', 'catalog-final']}
  const receipt = {schemaVersion: 1, completed: true, testedTree: '1'.repeat(40), sourceRevision: '2'.repeat(40),
    image: 'sha256:' + 'a'.repeat(64), dockerfileSha256: 'b'.repeat(64),
    steps: [{id: 'ui-gate-model', status: 0, completed: true, outputSha256: 'c'.repeat(64)},
      {id: 'catalog-final', status: 0, completed: true, outputSha256: 'd'.repeat(64)}]}
  assert.throws(() => assertPhase4ExecutionReceipt({...receipt, testedTree: '3'.repeat(40)}, expected), /exact-tree/)
  assert.throws(() => assertPhase4ExecutionReceipt({...receipt, steps: receipt.steps.slice(0, 1)}, expected), /exact-tree/)
  assert.throws(() => assertPhase4ExecutionReceipt({...receipt, steps: [...receipt.steps].reverse()}, expected), /exact-tree/)
  assert.throws(() => assertPhase4ExecutionReceipt(undefined, expected), /exact-tree/)
  assert.throws(() => assertPhase4ExecutionReceipt({...receipt, completed: false}, expected), /exact-tree/)
  assert.throws(() => assertPhase4ExecutionReceipt({...receipt, nugetSetup: undefined}, expected), /NuGet setup/)
})

test('runtime configuration refuses mutable images and overlapping source/output roots before work', async t => {
  const {runPhase4Worker} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  assert.throws(() => runPhase4Worker({image: 'node:24', inputRoot: root, outputRoot: fixture(t),
    command: ['node', '--version']}), /immutable/)
  assert.throws(() => runPhase4Worker({image: 'sha256:' + 'a'.repeat(64), inputRoot: root,
    outputRoot: resolve(root, 'output'), command: ['node', '--version']}), /overlap/)
})

test('writable mount directories must be real directories at every level before worker startup', async t => {
  const {runPhase4Worker} = await import('../phase4-execution-boundary.mjs')
  const inputRoot = fixture(t), outputRoot = fixture(t)
  const folder = resolve(outputRoot, 'folder'), alias = resolve(outputRoot, 'alias')
  mkdirSync(resolve(folder, 'nested'), {recursive: true})
  symlinkSync(folder, alias, process.platform === 'win32' ? 'junction' : 'dir')
  const config = {image: 'sha256:' + 'a'.repeat(64), inputRoot, outputRoot, command: ['node', '--version']}
  assert.throws(() => runPhase4Worker({...config, outputRoot: alias}), /worker output must be a real directory/)
  for (const source of [alias, resolve(alias, 'nested')])
    assert.throws(() => runPhase4Worker({...config, mounts: [{source, target: '/workspace/data', readOnly: false}]}),
      /worker output must be a real directory/)
})

test('gallery merge uses only the declared read-only shard mount in worker arguments', async t => {
  const {galleryWorkerArguments} = await import('../phase4-execution-boundary.mjs')
  const reports = resolve(fixture(t), 'runner temp', 'reports=published')
  // The worker contract exposes shard input at this fixed path, never at the runner's path.
  const args = ['tooling/run-gallery-gate.mjs', '--merge=' + reports]
  assert.deepEqual(galleryWorkerArguments(args, reports), ['tooling/run-gallery-gate.mjs', '--merge=/external/shards'])
  assert.deepEqual(galleryWorkerArguments(['--packages-ready']), ['--packages-ready'])
  assert.throws(() => galleryWorkerArguments(args), /undeclared gallery merge directory/)
  assert.throws(() => galleryWorkerArguments(args, reports + '-other'), /undeclared gallery merge directory/)
})

test('worker environment preserves computation settings and refuses unhandled configuration', async () => {
  const {phase4WorkerEnvironment} = await import('../phase4-execution-boundary.mjs')
  const env = phase4WorkerEnvironment({HARBORLINE_CI_GALLERY: '1', HARBORLINE_SHARED_SCHEDULE: 'exclusive-tail',
    HARBORLINE_GATE_COVERAGE: '1', GITHUB_RUN_ID: '9002', GH_TOKEN: 'fixture-data-only',
    HARBORLINE_ORCHESTRATION_REVISION: 'a'.repeat(40)})
  assert.equal(env.HARBORLINE_CI_GALLERY, '1')
  assert.equal(env.HARBORLINE_SHARED_SCHEDULE, 'exclusive-tail')
  assert.equal(env.HARBORLINE_GATE_COVERAGE, '1')
  assert.equal(env.GITHUB_RUN_ID, '9002')
  assert.equal(Object.hasOwn(env, 'GH_TOKEN'), false)
  assert.equal(Object.hasOwn(env, 'HARBORLINE_ORCHESTRATION_REVISION'), false)
  assert.throws(() => phase4WorkerEnvironment({HARBORLINE_UNHANDLED_SETTING: 'fixture'}), /unhandled/)
})

test('trusted host receipt check refuses an unstarted or failed test process', async t => {
  const {runPhase4HostReceiptProof} = await import('../phase4-execution-boundary.mjs')
  const sourceRoot = fixture(t)
  for (const result of [{status: 0, stdout: '', stderr: ''},
    {status: 1, stdout: 'TAP version 13\n# tests 1\n# pass 0\n# fail 1\n', stderr: 'fixture failure'}])
    assert.throws(() => runPhase4HostReceiptProof({sourceRoot, execute: () => result}), /host receipt test/)
})

test('tooling counts retain worker and host observations separately and total their actual results', async () => {
  const {mergePhase4ToolingProof} = await import('../phase4-execution-boundary.mjs')
  const worker = {counts: {tests: 3, pass: 3, fail: 0, cancelled: 0, skipped: 0, todo: 0}}
  const host = {counts: {tests: 1, pass: 1, fail: 0, cancelled: 0, skipped: 0, todo: 0}}
  const report = mergePhase4ToolingProof(worker, host)
  assert.equal(report.counts.tests, 4)
  assert.equal(report.counts.pass, 4)
  assert.equal(report.workerReportedCounts.tests, 3)
  assert.equal(report.trustedHostTests.counts.tests, 1)
  assert.throws(() => mergePhase4ToolingProof({}, host), /incomplete/)
})

// Host conformance is a separate entry point: worker selftests never receive the host Docker socket.
// node tooling/tests/phase4-execution-boundary.test.mjs --runtime-conformance --worker-image=sha256:...
if (process.argv.includes('--runtime-conformance')) test('real worker reads fixed input, owns output and completes before output is accepted', async t => {
  const {runPhase4Worker} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t)
  put(input, 'source.txt', 'fixture source A\n')
  const image = process.argv.find(argument => argument.startsWith('--worker-image='))?.slice('--worker-image='.length)
  const result = runPhase4Worker({image,
    inputRoot: input, outputRoot: output, command: ['node', '-e',
      "const f=require('fs');const text=f.readFileSync('/workspace/source.txt','utf8');let refused=false;try{f.writeFileSync('/workspace/fixture-created.txt','ordinary create')}catch(e){if(!['EROFS','EACCES'].includes(e.code))throw e;refused=true}if(!refused)throw Error('input creation was writable');f.writeFileSync('/outputs/result.txt',text+'result A\\n');process.stdout.write('fixture completed\\n')"]})
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'fixture completed\n')
  assert.equal(readFileSync(resolve(output, 'result.txt'), 'utf8'), 'fixture source A\nresult A\n')
  assert.equal(readFileSync(resolve(input, 'source.txt'), 'utf8'), 'fixture source A\n')
  assert.equal(result.completed, true)
  assert.equal(existsSync(resolve(input, 'fixture-created.txt')), false)
})

if (process.argv.includes('--toolchain-conformance')) test('isolated pinned SDK restores and builds a plain project into separate bin and obj', async t => {
  const {runPhase4Worker} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t)
  put(input, 'Fixture.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework></PropertyGroup></Project>\n')
  put(input, 'Value.cs', 'public static class Value { public const int Number = 42; }\n')
  for (const path of ['bin', 'obj']) {
    mkdirSync(resolve(input, path))
    mkdirSync(resolve(output, path))
  }
  mkdirSync(resolve(output, 'home'))
  const image = process.argv.find(argument => argument.startsWith('--worker-image='))?.slice('--worker-image='.length)
  const result = runPhase4Worker({image, inputRoot: input, outputRoot: output,
    command: ['dotnet', 'build', 'Fixture.csproj', '--configuration', 'Release', '--nologo'],
    env: {HOME: '/outputs/home', DOTNET_CLI_HOME: '/outputs/home', DOTNET_CLI_TELEMETRY_OPTOUT: '1'},
    mounts: ['bin', 'obj'].map(path => ({source: resolve(output, path),
      target: '/workspace/' + path, readOnly: false}))})
  assert.equal(result.status, 0, result.stderr || result.stdout)
  assert.equal(existsSync(resolve(output, 'obj/project.assets.json')), true)
  assert.equal(existsSync(resolve(output, 'bin/Release/net11.0/Fixture.dll')), true)
  assert.equal(readFileSync(resolve(input, 'Value.cs'), 'utf8'),
    'public static class Value { public const int Number = 42; }\n')
})

if (process.argv.includes('--source-conformance')) test('source-built worker dispatch seals each output version and binds a synthetic exact-tree receipt', async t => {
  const {createPhase4ExecutionBoundary, assertPhase4ExecutionReceipt, runPhase4HostReceiptProof} = await import('../phase4-execution-boundary.mjs')
  const {createPhase4StepDispatcher} = await import('../run-phase-4-gate.mjs')
  const root = fixture(t)
  const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git(root, 'init', '-b', 'main')
  put(root, 'input.txt', 'fixture input A\n')
  const centralPins = '<Project><ItemGroup><PackageVersion Include="Fixture.PropertyOnly" Version="$(FixtureVersion)" /></ItemGroup></Project>\n'
  put(root, 'Directory.Packages.props', centralPins)
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
  put(root, 'global.json', '{"sdk":{"version":"11.0.100"}}\n')
  put(root, 'fixture-selftest.test.mjs', `import test from 'node:test';import assert from 'node:assert/strict';import{readFileSync}from'node:fs';
test('fixed input stays readable',()=>assert.equal(readFileSync('/workspace/input.txt','utf8'),'fixture input A\\n'));`)
  put(root, 'fixture-tooling.mjs', `import{spawnSync}from'node:child_process';
const run=spawnSync(process.execPath,['--test','--test-reporter=tap','fixture-selftest.test.mjs'],{encoding:'utf8'});
const counts=Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key=>[key,Number(new RegExp('^# '+key+' (\\\\d+)$','m').exec(run.stdout)?.[1]??NaN)]));
if(run.status!==0||counts.tests!==1||counts.pass!==1)throw Error(run.stdout+run.stderr);
process.stdout.write(JSON.stringify({schemaVersion:1,status:'PASS',counts}));`)
  put(root, 'tsconfig.json', '{"compilerOptions":{"outDir":"dist"}}\n')
  for (const name of ['phase4-execution-boundary.mjs', 'package-contribution-policy.mjs', 'resolve-command.mjs'])
    put(root, 'tooling/' + name, readFileSync(resolve(source, 'tooling', name), 'utf8'))
  put(root, 'docs/evidence/gate-model/ui-gate-model.json',
    '{"schemaVersion":1,"modules":[{"moduleId":"hlp.ui.fixture","terminal":false}]}\n')
  put(root, 'fixture-model.mjs', `import {writeFileSync} from 'node:fs';
const file=process.argv.find(value=>value.startsWith('--output=')).slice('--output='.length);
const bytes='{"schemaVersion":1,"modules":[{"moduleId":"hlp.ui.fixture","terminal":true,"gates":[{"id":"assertDesignReview","status":"PASS","note":"synthetic fixture"}]}]}';
writeFileSync(file,bytes);process.stdout.write(bytes);`)
  put(root, 'fixture-catalog.mjs', `import {readUiGateModelInput,emptyDerivedDirectory} from './tooling/phase4-execution-boundary.mjs';
import {readFileSync,writeFileSync,statSync,readdirSync} from 'node:fs';
const flag=prefix=>process.argv.find(value=>value.startsWith(prefix))?.slice(prefix.length);
const rows=readUiGateModelInput({repositoryRoot:'/workspace',file:flag('--ui-gate-model-report='),sha256:flag('--ui-gate-model-sha256=')});
if(rows['hlp.ui.fixture'].terminal!==true)throw Error('fresh model was not consumed');
process.stdout.write('{"schemaVersion":1,"status":"PASS"}');`)
  git(root, 'add', '.')
  git(root, '-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-m', 'fixed source fixture')
  const revision = git(source, 'rev-parse', 'HEAD'), testedTree = git(root, 'write-tree')
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source, revision,
    inventory: {files: [], testedTree}, env: {...feedCacheEnvironment(), HARBORLINE_CI_GALLERY: '1',
      HARBORLINE_SHARED_SCHEDULE: 'exclusive-tail', HARBORLINE_GATE_COVERAGE: '1'}})
  t.after(() => worker.close())
  const results = [], reports = new Map()
  t.after(() => {
    if (results.some(result => !result.passed)) t.diagnostic(JSON.stringify({fixtureResults: results}))
  })
  const run = createPhase4StepDispatcher({repositoryRoot: root, results, reports,
    executionBoundary: worker, revision: null, env: {},
    hostSelftests: () => runPhase4HostReceiptProof({sourceRoot: source})})
  assert.throws(() => worker.execute({id: 'fixture-producer', executable: 'node', args: ['--version']}), /complete NuGet setup/)
  const setup = worker.prepareNuget()
  assert.equal(setup.completed, true)
  assert.equal(setup.initiallyEmpty, true)
  assert.equal(worker.receipt().steps.length, 0)
  assert.throws(() => worker.prepareNuget(), /fresh invocation/)
  run('build', process.execPath, ['-e',
    "if(require('child_process').execFileSync('git',['ls-files','--error-unmatch','input.txt'],{encoding:'utf8'}).trim()!=='input.txt')throw Error('measured Git input differs');if(process.env.PNPM_CONFIG_STORE_DIR!=='/home/worker/.local/share/pnpm/store')throw Error('pnpm store is not in owned output');if(process.env.HARBORLINE_CI_GALLERY!=='1'||process.env.HARBORLINE_SHARED_SCHEDULE!=='exclusive-tail'||process.env.HARBORLINE_GATE_COVERAGE!=='1')throw Error('configuration differs');require('fs').writeFileSync('/workspace/dist/value.txt','output A\\n');process.stdout.write('{\"schemaVersion\":1,\"status\":\"PASS\"}')"], root, true)
  run('fixture-consumer', process.execPath, ['-e',
    "const f=require('fs');if(f.readFileSync('/workspace/dist/value.txt','utf8')!=='output A\\n')throw Error('predecessor differs');f.writeFileSync('/outputs/value.txt','output B\\n');if(f.readFileSync('/workspace/dist/value.txt','utf8')!=='output A\\n')throw Error('predecessor changed');process.stdout.write('{\"schemaVersion\":1,\"status\":\"PASS\"}')"], root, true)
  assert.equal(readFileSync(resolve(root, 'input.txt'), 'utf8'), 'fixture input A\n')
  run('tooling-selftests', process.execPath, ['fixture-tooling.mjs'], root, true)
  assert.equal(reports.get('tooling-selftests').counts.tests, 2)
  assert.equal(reports.get('tooling-selftests').workerReportedCounts.tests, 1)
  assert.equal(reports.get('tooling-selftests').trustedHostTests.counts.tests, 1)
  run('ui-gate-model', process.execPath, ['fixture-model.mjs'], root, true)
  run('catalog-final', process.execPath, ['fixture-catalog.mjs'], root, true)
  assert.equal(JSON.parse(readFileSync(resolve(root, 'docs/evidence/gate-model/ui-gate-model.json'), 'utf8'))
    .modules[0].terminal, false)
  assert.deepEqual(results.map(result => [result.id, result.passed]), [
    ['build', true], ['fixture-consumer', true], ['tooling-selftests', true],
    ['ui-gate-model', true], ['catalog-final', true]])
  const receipt = worker.receipt()
  assert.notEqual(receipt.steps[0].outputSha256, receipt.steps[1].outputSha256)
  const expected = {testedTree, revision,
    requiredStepIds: ['build', 'fixture-consumer', 'tooling-selftests', 'ui-gate-model', 'catalog-final'],
    nugetSetupInputs: {'Directory.Packages.props': digest(centralPins),
      'NuGet.Config': digest('<configuration><packageSources><clear /></packageSources></configuration>\n'),
      'global.json': digest('{"sdk":{"version":"11.0.100"}}\n')}}
  assert.doesNotThrow(() => assertPhase4ExecutionReceipt(receipt, expected))
  assert.equal(receipt.nugetSetup.outputSha256, receipt.nugetSetup.successorInputSha256)
  assert.equal(receipt.nugetSetup.consumedBy, 'build')
  for (const change of [{completed: false}, {initiallyEmpty: false}, {image: 'sha256:' + '0'.repeat(64)},
    {testedTree: '0'.repeat(40)}, {sourceRevision: '0'.repeat(40)}, {command: []},
    {outputSha256: '0'.repeat(64)}, {successorInputSha256: '0'.repeat(64)}, {inputs: {}}])
    assert.throws(() => assertPhase4ExecutionReceipt({...receipt, nugetSetup: {...receipt.nugetSetup, ...change}}, expected), /NuGet setup/)
  t.diagnostic(JSON.stringify({kind: 'synthetic-storage-conformance', ...receipt,
    trustedHostTests: reports.get('tooling-selftests').trustedHostTests}))
})

if (process.argv.includes('--react-output-conformance')) test('React producer CLI output without a tsconfig outDir has owned storage and sealed handoff', async t => {
  const {createPhase4ExecutionBoundary} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-b', 'main')
  put(root, 'Directory.Packages.props', '<Project />\n')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
  put(root, 'global.json', '{"sdk":{"version":"11.0.100"}}\n')
  put(root, 'projections/react/ui/hlp.ui.button/scripts/build.mjs',
    "const contributions = [\n  ['accordion', resolve(root, '../hlp.ui.accordion'), true],\n]\n")
  put(root, 'projections/react/ui/hlp.ui.accordion/tsconfig.build.json', '{"compilerOptions":{"strict":true}}\n')
  const input = put(root, 'projections/react/ui/hlp.ui.accordion/src/index.ts', 'export const value = 42;\n')
  for (const name of ['phase4-execution-boundary.mjs', 'package-contribution-policy.mjs', 'resolve-command.mjs'])
    put(root, 'tooling/' + name, readFileSync(resolve(source, 'tooling', name), 'utf8'))
  put(root, 'fixture-produce.mjs', `import {writeFileSync} from 'node:fs';
import {emptyDerivedDirectory} from './tooling/phase4-execution-boundary.mjs';
const out=process.argv[process.argv.indexOf('--outDir')+1];
emptyDerivedDirectory(out);writeFileSync(out+'/index.d.ts','export declare const value = 42;\\n');`)
  git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'ordinary producer input')
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding: 'utf8'}).trim()
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source, revision,
    inventory: {files: [], testedTree: git('write-tree')}, env: feedCacheEnvironment()})
  t.after(() => worker.close())
  worker.prepareNuget()
  const produced = worker.execute({id: 'build', executable: process.execPath,
    args: ['fixture-produce.mjs', '--outDir', resolve(root, 'projections/react/ui/hlp.ui.accordion/dist')]})
  assert.equal(produced.status, 0, produced.stdout + produced.stderr)
  const consumed = worker.execute({id: 'fixture-react-reader', executable: process.execPath, args: ['-e',
    "const f=require('fs');if(f.readFileSync('/workspace/projections/react/ui/hlp.ui.accordion/dist/index.d.ts','utf8')!=='export declare const value = 42;\\n')throw Error('declaration differs');if(f.readFileSync('/workspace/projections/react/ui/hlp.ui.accordion/src/index.ts','utf8')!=='export const value = 42;\\n')throw Error('source differs');process.stdout.write('sealed declaration verified\\n')"]})
  assert.equal(consumed.status, 0, consumed.stdout + consumed.stderr)
  assert.equal(consumed.stdout, 'sealed declaration verified\n')
  assert.equal(readFileSync(input, 'utf8'), 'export const value = 42;\n')
  assert.equal(existsSync(resolve(root, 'projections/react/ui/hlp.ui.accordion/dist')), false)
  t.diagnostic(JSON.stringify({kind: 'benign-react-output-conformance', ...worker.receipt()}))
})


async function consumerScratchWorker(t, extraFiles = {}, extraEnvironment = {}) {
  const {createPhase4ExecutionBoundary} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim()
  git('init', '-b', 'main')
  put(root, 'input.txt', 'consumer input A\n')
  put(root, 'Directory.Packages.props', '<Project />\n')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
  put(root, 'global.json', '{"sdk":{"version":"11.0.100"}}\n')
  for (const name of ['phase4-execution-boundary.mjs', 'package-contribution-policy.mjs', 'resolve-command.mjs'])
    put(root, 'tooling/' + name, readFileSync(resolve(source, 'tooling', name), 'utf8'))
  for (const [name, bytes] of Object.entries(extraFiles)) put(root, name, bytes)
  git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixed consumer source')
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding: 'utf8'}).trim(),
    inventory: {files: [], testedTree: git('write-tree')}, env: {...feedCacheEnvironment(), ...extraEnvironment}})
  t.after(() => worker.close())
  worker.prepareNuget()
  return {worker, root}
}

// Fixed package-free program; expected location and text come from T-1138's 2026-12-15 ruling.
const consumerScratchProbe = String.raw`
import json, os, pathlib, subprocess, tempfile, shutil
scratch = os.environ.get('HARBORLINE_PACKAGE_CONSUMER_SCRATCH')
location = __LOCATION__
if scratch:
    validator = """
import {packageConsumerScratch,assertPackageConsumerAssets} from '/workspace/tooling/phase4-execution-boundary.mjs';
import assert from 'node:assert/strict';
assert.equal(packageConsumerScratch(),'/outputs/package-consumer-scratch');
assert.equal(packageConsumerScratch({}),null);
assert.throws(()=>packageConsumerScratch({HARBORLINE_PHASE4_WORKER:'1'}),/designated/);
assert.throws(()=>packageConsumerScratch({HARBORLINE_PACKAGE_CONSUMER_SCRATCH:'/tmp'}),/designated/);
assertPackageConsumerAssets({targets:{net11:{'Fixed/1':{runtime:{'lib/net11/Fixed.dll':{}}}}}});
assert.throws(()=>assertPackageConsumerAssets({targets:{net11:{'Fixed/1':{native:{'runtimes/linux/native/fixed.so':{}}}}}}),/separate owner decision/);
assert.throws(()=>assertPackageConsumerAssets({targets:{net11:{'Fixed/1':{runtimeTargets:{'runtimes/linux/native/fixed.so':{assetType:'native'}}}}}}),/separate owner decision/);import {rmdirSync,mkdirSync,writeFileSync,unlinkSync} from 'node:fs';
const path='/outputs/package-consumer-scratch';
rmdirSync(path);
assert.throws(()=>packageConsumerScratch(),/new empty/);
mkdirSync(path);
writeFileSync(path+'/ordinary.txt','ordinary data A');
assert.throws(()=>packageConsumerScratch(),/new empty/);
unlinkSync(path+'/ordinary.txt');
"""
    validated = subprocess.run(['node','--input-type=module','-e',validator],text=True,capture_output=True)
    assert validated.returncode == 0, validated.stderr
mounts = pathlib.Path('/proc/self/mountinfo').read_text().splitlines()
pathlib.Path('/outputs/cleanup-control.txt').write_text('ordinary completed-step output A')
report = {'scratch': scratch, 'mounts': [line for line in mounts if line.split()[4] in ['/outputs','/tmp','/run']]}
root = pathlib.Path(tempfile.mkdtemp(prefix='consumer-built-', dir=location))
try:
    (root/'Consumer.csproj').write_text('<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework><OutputType>Exe</OutputType></PropertyGroup></Project>')
    (root/'Program.cs').write_text('System.Console.WriteLine("CONSUMER_REPLAY_OK"); System.Console.WriteLine(System.Environment.ProcessPath);')
    for label,args in [('build',['dotnet','build','Consumer.csproj','-v:minimal']),('run',['dotnet','run','--project','Consumer.csproj','--no-build','--no-restore'])]:
        child = subprocess.run(args,cwd=root,text=True,capture_output=True)
        report[label] = {'command': args, 'cwd': str(root), 'exit': child.returncode, 'stdout': child.stdout, 'stderr': child.stderr}
        if child.returncode != 0: break
finally:
    shutil.rmtree(root)
print(json.dumps(report))
`

if (process.argv.includes('--package-consumer-conformance')) test('package-consumer scratch: a consumer built in the step runs from the approved directory', async t => {
  const {worker, root} = await consumerScratchWorker(t)
  const result = worker.execute({id: 'package-consumers', executable: 'python3',
    args: ['-c', consumerScratchProbe.replace('__LOCATION__', "scratch or '/tmp'")], cwd: root})
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  t.diagnostic(JSON.stringify({kind: 'package-consumer-location-replay', ...report}))
  assert.equal(report.scratch, '/outputs/package-consumer-scratch')
  assert.equal(report.build.exit, 0, report.build.stderr)
  assert.equal(report.run.exit, 0, report.run.stderr)
  assert.match(report.run.stdout, /^CONSUMER_REPLAY_OK\n\/outputs\/package-consumer-scratch\/consumer-built-[^/]+\/bin\/Debug\/net11\.0\/Consumer\n$/)
  assert.equal(statSync(result.outputRoot).isDirectory(), true)
  assert.equal(readFileSync(resolve(result.outputRoot, 'cleanup-control.txt'), 'utf8'), 'ordinary completed-step output A')
  assert.equal(existsSync(resolve(result.outputRoot, 'package-consumer-scratch')), false)
  const other = worker.execute({id: 'fixture-other-step', executable: 'python3', args: ['-c',
    "import os,pathlib,json; print(json.dumps({'variable':os.environ.get('HARBORLINE_PACKAGE_CONSUMER_SCRATCH'),'directory':pathlib.Path('/outputs/package-consumer-scratch').exists()}))"], cwd: root})
  assert.equal(other.status, 0, other.stderr)
  assert.deepEqual(JSON.parse(other.stdout), {variable: null, directory: false})
})

if (process.argv.includes('--package-consumer-conformance')) test('package-consumer scratch: /tmp is noexec by its mount flags and refuses execution', async t => {
  const {worker, root} = await consumerScratchWorker(t)
  const result = worker.execute({id: 'package-consumers', executable: 'python3',
    args: ['-c', consumerScratchProbe.replace('__LOCATION__', "'/tmp'")], cwd: root})
  assert.equal(result.status, 0, result.stderr)
  const report = JSON.parse(result.stdout)
  t.diagnostic(JSON.stringify({kind: 'package-consumer-noexec-replay', ...report}))
  const tmpMount = report.mounts.find(line => line.split(' ')[4] === '/tmp')
  assert.ok(tmpMount.split(' ')[5].split(',').includes('noexec'), tmpMount)
  assert.equal(report.build.exit, 0, report.build.stderr)
  assert.equal(report.run.exit, 1)
  assert.match(report.run.stderr, /Permission denied/)
})

if (process.argv.includes('--package-consumer-conformance')) test('package-consumer scratch: a forced step failure removes the approved directory', async t => {
  const {worker, root} = await consumerScratchWorker(t)
  const result = worker.execute({id: 'package-consumers', executable: 'python3', args: ['-c', String.raw`
import json, os, pathlib, sys
scratch = pathlib.Path(os.environ['HARBORLINE_PACKAGE_CONSUMER_SCRATCH'])
assert not any(scratch.iterdir())
(scratch/'ordinary.txt').write_text('ordinary failed-step output A')
line = next(line for line in pathlib.Path('/proc/self/mountinfo').read_text().splitlines() if line.split()[4] == '/outputs')
pathlib.Path('/outputs/cleanup-control.txt').write_text('ordinary completed-step output A')
print(json.dumps({'scratch':str(scratch),'mount':line}),flush=True)
sys.exit(19)
`], cwd: root})
  assert.equal(result.status, 19, result.stderr)
  const report = JSON.parse(result.stdout)
  t.diagnostic(JSON.stringify({kind: 'package-consumer-failure-cleanup-replay', ...report}))
  assert.equal(report.scratch, '/outputs/package-consumer-scratch')
  assert.equal(statSync(result.outputRoot).isDirectory(), true)
  assert.equal(readFileSync(resolve(result.outputRoot, 'cleanup-control.txt'), 'utf8'), 'ordinary completed-step output A')
  assert.equal(existsSync(resolve(result.outputRoot, 'package-consumer-scratch')), false)
  assert.equal(worker.receipt().completed, false)
  assert.deepEqual(worker.receipt().steps, [])
})

test('package-consumer sealing refuses a remaining scratch directory', async t => {
  const {sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const output = fixture(t)
  mkdirSync(resolve(output, 'package-consumer-scratch'))
  assert.throws(() => sealPhase4Output(output), /must be removed before sealing/)
  put(output, 'package-consumer-scratch/ordinary.txt', 'ordinary data A')
  assert.throws(() => sealPhase4Output(output), /must be removed before sealing/)
})

// Oracles: literal sanitized fields from the ledger-data producer; ordinary fixed Git input.
if (process.argv.includes('--control-ledger-conformance')) test('control ledger: sanitized non-Git data and tracked API input remain read-only in the real worker', async t => {
  const {createPhase4ExecutionBoundary} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), control = fixture(t), api = fixture(t)
  const git = (cwd, ...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  function commit(folder) {
    git(folder, 'init', '-b', 'main')
    git(folder, 'add', '.')
    git(folder, '-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixed data input')
  }
  put(root, 'Directory.Packages.props', '<Project />\n')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
  put(root, 'global.json', '{"sdk":{"version":"11.0.100"}}\n')
  commit(root)
  put(control, 'research/R-0001-fixture/note.md', 'reach-platform: build\n')
  put(control, 'tickets/T-0001-fixture/ticket.md', 'status: ready\n')
  put(control, 'ordinary-unrelated.txt', 'excluded ordinary data\n')
  assert.equal(existsSync(resolve(control, '.git')), false)
  put(api, 'source.txt', 'tracked API input A\n'); commit(api)
  put(api, 'local-only.txt', 'untracked ordinary data\n')
  const apiHead = git(api, 'rev-parse', 'HEAD')
  put(api, 'source.txt', 'ordinary next committed API input\n'); commit(api)
  put(api, 'source.txt', 'ordinary uncommitted API input\n')
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source,
    revision: git(source, 'rev-parse', 'HEAD'), inventory: {files: [], testedTree: git(root, 'write-tree')},
    env: {...feedCacheEnvironment(), HARBORLINE_CONTROL_REPO: control, HARBORLINE_API_REPO: api, HARBORLINE_API_REVISION: apiHead}})
  t.after(() => worker.close())
  worker.prepareNuget()
  const script = `const f=require('fs'),cp=require('child_process'),assert=require('assert/strict');
    assert.equal(f.readFileSync('/external/control/research/R-0001-fixture/note.md','utf8'),'reach-platform: build\\n');
    assert.equal(f.readFileSync('/external/control/tickets/T-0001-fixture/ticket.md','utf8'),'status: ready\\n');
    assert.equal(f.existsSync('/external/control/.git'),false);
    assert.equal(f.existsSync('/external/control/ordinary-unrelated.txt'),false);
    assert.equal(f.readFileSync('/external/api/source.txt','utf8'),'tracked API input A\\n');
    assert.equal(f.existsSync('/external/api/local-only.txt'),false);
    assert.equal(cp.execFileSync('git',['-C','/external/api','rev-parse','HEAD'],{encoding:'utf8'}).trim(),${JSON.stringify(apiHead)});
    for(const root of ['/external/control','/external/api'])assert.throws(()=>f.writeFileSync(root+'/ordinary-created.txt','ordinary data'),e=>['EROFS','EACCES'].includes(e.code));
    process.stdout.write('ledger and API readable\\n');`
  const result = worker.execute({id: 'control-ledger-fixture', executable: process.execPath, args: ['-e', script]})
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, 'ledger and API readable\n')
  assert.equal(result.completed, true)
})

test('control ledger projection copies only canonical research and ticket fields', async t => {
  const {stagePhase4ControlLedger} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t)
  put(input, 'research/R-0001-fixture/note.md', 'title: ordinary prose\nreach-platform: build\nextra ordinary prose\n')
  put(input, 'tickets/T-0001-fixture/ticket.md', 'status: ready\nextra ordinary prose\n')
  put(input, 'unrelated.txt', 'excluded ordinary data\n')
  put(input, '.git/ordinary-metadata', 'excluded ordinary metadata\n')
  stagePhase4ControlLedger(input, output)
  assert.deepEqual(readdirSync(output).sort(), ['research', 'tickets'])
  assert.equal(readFileSync(resolve(output, 'research/R-0001-fixture/note.md'), 'utf8'), 'reach-platform: build\n')
  assert.equal(readFileSync(resolve(output, 'tickets/T-0001-fixture/ticket.md'), 'utf8'), 'status: ready\n')
})

test('control ledger projection refuses linked records and non-directory roots', async t => {
  const {stagePhase4ControlLedger} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t), ordinary = fixture(t)
  put(ordinary, 'note.md', 'reach-platform: build\n')
  mkdirSync(resolve(input, 'research'))
  symlinkSync(ordinary, resolve(input, 'research/R-0001-fixture'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => stagePhase4ControlLedger(input, output), /control ledger.*directory/)
  const file = put(fixture(t), 'ordinary.txt', 'ordinary data\n')
  assert.throws(() => stagePhase4ControlLedger(file, fixture(t)), /control ledger.*directory/)
})


test('control ledger projection refuses a linked metadata file', async t => {
  const {stagePhase4ControlLedger} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t)
  const ordinary = put(fixture(t), 'ordinary.md', 'reach-platform: build\n')
  mkdirSync(resolve(input, 'research/R-0001-fixture'), {recursive: true})
  symlinkSync(ordinary, resolve(input, 'research/R-0001-fixture/note.md'))
  assert.throws(() => stagePhase4ControlLedger(input, output), /regular file/)
})


test('worker input inventory preserves raw Unicode and spaced Git paths', async t => {
  const {phase4InputFiles} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  execFileSync('git', ['init', '-b', 'main'], {cwd: root})
  for (const name of ['docs/café.md', ' spaced input ']) put(root, name, 'ordinary fixed input\n')
  execFileSync('git', ['add', '.'], {cwd: root})
  assert.deepEqual(phase4InputFiles(root, {files: []}), [' spaced input ', 'docs/café.md'])
})

test('worker input inventory omits overlay deletions while retaining the original index', async t => {
  const {phase4InputFiles} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  execFileSync('git', ['init', '-b', 'main'], {cwd: root})
  put(root, 'product.txt', 'ordinary product\n')
  const removed = put(root, 'tooling/diagnostic-note.txt', 'ordinary documentation\n')
  execFileSync('git', ['add', '.'], {cwd: root})
  rmSync(removed)
  put(root, 'tooling/trusted.txt', 'ordinary trusted helper data\n')
  assert.deepEqual(phase4InputFiles(root, {subjectInputs: [{path: 'product.txt'}],
    files: [{path: 'tooling/trusted.txt'}], deletedPaths: ['tooling/diagnostic-note.txt']}),
  ['product.txt', 'tooling/trusted.txt'])
  assert.match(execFileSync('git', ['ls-files'], {cwd: root, encoding: 'utf8'}), /tooling\/diagnostic-note.txt/)
})


test('receipt cancellation owns worker cleanup before scratch deletion and refuses unconfirmed termination', async t => {
  const {cleanupPhase4WorkerRegistry, runPhase4Worker} = await import('../phase4-execution-boundary.mjs')
  const registry = fixture(t)
  assert.throws(() => cleanupPhase4WorkerRegistry(registry, () => false), /termination unconfirmed/)
  assert.equal(existsSync(registry), true)
  assert.throws(() => runPhase4Worker({image: 'sha256:' + 'a'.repeat(64), inputRoot: fixture(t),
    outputRoot: fixture(t), registryRoot: registry, command: ['node', '--version']}), /registry is closed/)
  const receipt = readFileSync(resolve(source, 'tooling/run-phase4-receipt.mjs'), 'utf8')
  const cleanup = receipt.split('function removeScratch() {')[1].split('const disposeSignalCleanup')[0]
  const workers = cleanup.indexOf('cleanupPhase4WorkerRegistry(workerRegistry')
  assert.ok(workers >= 0)
  assert.ok(workers < cleanup.indexOf("['worktree', 'remove'"))
  assert.ok(workers < cleanup.indexOf('rmSync(scratch'))
  assert.match(receipt, /HARBORLINE_PHASE4_WORKER_REGISTRY: workerRegistry/)
})

if (process.argv.includes('--cancellation-conformance')) test('receipt cancellation stops its registered benign worker before scratch is removed', async t => {
  const {cleanupPhase4WorkerRegistry} = await import('../phase4-execution-boundary.mjs')
  const input = fixture(t), output = fixture(t), registry = fixture(t)
  put(input, 'input.txt', 'ordinary cancellation input A\n')
  const image = process.argv.find(argument => argument.startsWith('--worker-image='))?.slice('--worker-image='.length)
  const script = put(fixture(t), 'controller.mjs', `import {runPhase4Worker} from ${JSON.stringify(new URL('../phase4-execution-boundary.mjs', import.meta.url).href)};
runPhase4Worker(${JSON.stringify({image, inputRoot: input, outputRoot: output, registryRoot: registry,
    command: ['node', '-e', "require('fs').writeFileSync('/outputs/ready','ordinary worker ready');setInterval(()=>{},1000)"]})});`)
  const env = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'DOCKER_HOST', 'DOCKER_CONTEXT']
    .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]))
  const child = spawn(process.execPath, [script], {env, stdio: ['ignore', 'ignore', 'pipe']})
  let stderr = ''
  child.stderr.on('data', bytes => { stderr += bytes })
  const exited = new Promise(resolve => child.once('close', (code, signal) => resolve({code, signal})))
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
    if (existsSync(registry)) cleanupPhase4WorkerRegistry(registry)
    await exited
  })
  const deadline = Date.now() + 15000
  while (!existsSync(resolve(output, 'ready')) && Date.now() < deadline && child.exitCode === null && child.signalCode === null)
    await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(readFileSync(resolve(output, 'ready'), 'utf8'), 'ordinary worker ready', stderr)
  const entries = readdirSync(registry).filter(name => name.endsWith('.json'))
  assert.equal(entries.length, 1)
  const registered = JSON.parse(readFileSync(resolve(registry, entries[0]), 'utf8'))
  child.kill('SIGTERM')
  assert.equal((await exited).signal, 'SIGTERM')
  assert.equal(existsSync(output), true)
  cleanupPhase4WorkerRegistry(registry)
  assert.notEqual(spawnSync('docker', ['inspect', registered.name], {encoding: 'utf8'}).status, 0)
  assert.deepEqual(readdirSync(registry), ['closed'])
  assert.equal(readFileSync(resolve(output, 'ready'), 'utf8'), 'ordinary worker ready')
})

// Oracle: an empty private cache must refuse before Docker work, yet emit the gate's FAIL shape.
test('gate feed initialization refusal retains a structured FAIL and unreached inventory', t => {
  const root = resolve(fixture(t), 'checkout'), cache = fixture(t)
  execFileSync('git', ['clone', '--quiet', '--shared', '--no-hardlinks', source, root])
  // Exercise this working copy's implementation from a clean, ordinary fixture checkout.
  for (const name of ['run-phase-4-gate.mjs', 'phase4-execution-boundary.mjs'])
    put(root, 'tooling/' + name, readFileSync(resolve(source, 'tooling', name), 'utf8'))
  execFileSync('git', ['add', 'tooling'], {cwd: root})
  execFileSync('git', ['-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '--quiet', '--allow-empty', '-m', 'ordinary gate initialization fixture'], {cwd: root})
  const result = spawnSync(process.execPath, [resolve(root, 'tooling/run-phase-4-gate.mjs')], {
    cwd: root, encoding: 'utf8', timeout: 30000, env: {...process.env, GITHUB_ACTIONS: 'true',
      HARBORLINE_ORCHESTRATION_REVISION: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim(),
      HARBORLINE_GATE_ROOT: root, HARBORLINE_FEED_CACHE: cache},
  })
  assert.equal(result.status, 1, result.stderr)
  const report = JSON.parse(result.stdout)
  assert.equal(report.status, 'FAIL')
  assert.match(report.gateError.message, /appshell feed: contracts.*missing/)
  assert.match(report.gateError.message, /Gate prerequisite:/)
  assert.deepEqual(report.results, [])
  assert.equal(report.stoppedAt, 'root-clean-install')
  assert.deepEqual(report.unreachedRequiredStepIds, report.requiredStepIds.slice(1))
  assert.equal(report.executionBoundary, undefined)
})

test('gate initialization is inside error reporting and boundary cleanup lifetimes', () => {
  const gate = readFileSync(resolve(source, 'tooling/run-phase-4-gate.mjs'), 'utf8').split('async function launchGate(')[1]
  const guarded = gate.slice(gate.indexOf('    try {\n    let caughtGateError'))
  const inner = guarded.slice(guarded.indexOf('    try {\n'), guarded.indexOf('    } catch (error)'))
  assert.ok(inner.includes('createPhase4ExecutionBoundary('))
  assert.ok(inner.includes('createPhase4StepDispatcher('))
  assert.ok(inner.includes('executionBoundary?.prepareNuget()'))
  assert.match(guarded, /finally \{\n      executionBoundary\?\.close\(\)/)
})

// Oracle: literal committed bytes and a separately captured source index digest.
test('API materialization pins ordinary Git blobs and leaves the source index unchanged', async t => {
  const {materializePhase4ApiInput} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), output = fixture(t)
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  git('init', '-b', 'main')
  put(root, 'docs/café.md', 'committed Unicode input A\n')
  put(root, ' spaced input ', 'committed spaced input A\n')
  git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-m', 'ordinary API blob fixture')
  const revision = git('rev-parse', 'HEAD')
  put(root, 'docs/café.md', 'ordinary staged next input\n'); git('add', '.')
  put(root, ' spaced input ', 'ordinary uncommitted next input\n')
  const before = digest(readFileSync(resolve(root, '.git/index')))
  materializePhase4ApiInput(root, output, revision)
  assert.equal(readFileSync(resolve(output, 'docs/café.md'), 'utf8'), 'committed Unicode input A\n')
  assert.equal(readFileSync(resolve(output, ' spaced input '), 'utf8'), 'committed spaced input A\n')
  assert.equal(readFileSync(resolve(output, '.git/HEAD'), 'utf8'), revision + '\n')
  assert.equal(digest(readFileSync(resolve(root, '.git/index'))), before)
  assert.equal(git('rev-parse', 'HEAD'), revision)
  assert.throws(() => materializePhase4ApiInput(root, fixture(t), 'main'), /exact available commit/)
  assert.throws(() => materializePhase4ApiInput(root, fixture(t), '0'.repeat(40)))
})

// Oracle: explicit per-step locations from the canonical install/build callers and T-1138 ownership.
function viteOwnershipFixture(t) {
  const root = fixture(t), files = []
  const add = (path, value) => {put(root, path, typeof value === 'string' ? value : JSON.stringify(value)); files.push(path)}
  add('package.json', {type: 'module'})
  const ui = 'projections/react/ui/hlp.ui.button'
  add(ui + '/package.json', {type: 'module', scripts: {
    'test:native': 'vitest run && npm run test:app-shell && npm run test:view-runtime',
    'test:conformance': 'vitest run',
    'test:app-shell': 'vitest run --config ../hlp.ui.app-shell/vitest.config.ts --root ../hlp.ui.app-shell',
    'test:view-runtime': 'vitest run --configLoader runner --config ../hlp.ui.view-runtime/vitest.config.ts --root ../hlp.ui.view-runtime',
  }})
  for (const slug of ['button', 'app-shell', 'view-runtime', 'app-layout', 'data-grid', 'scheduler', 'schema-form']) {
    add(`projections/react/ui/hlp.ui.${slug}/vitest.config.ts`, ['app-shell', 'app-layout'].includes(slug)
      ? "export default {cacheDir:resolve(import.meta.dirname,'.vite')}" : 'export default {}')
  }
  for (const slug of ['button', 'app-shell', 'view-runtime'])
    add(`catalog/modules/hlp.ui.${slug}.json`, {moduleId: 'hlp.ui.' + slug,
      module: {projections: {react: {conformanceRunner: 'fixed-runner.mjs'}}}})
  for (const slug of ['rule-runtime', 'rule-authoring'])
    add(`projections/typescript/foundation/hlp.foundation.${slug}/package.json`, {scripts: {test: 'vitest run'}})
  add('projections/typescript/foundation/hlp.foundation.rule-authoring/vitest.config.ts', 'export default {}')
  add('tests/blazor-browser/vitest.config.ts', 'export default {}')
  return {root, files}
}

test('Q29: supported script and config consumers select only their literal Vite cache locations', async t => {
  const {phase4ViteOutputs} = await import('../phase4-execution-boundary.mjs')
  const {root, files} = viteOwnershipFixture(t)
  const actual = Object.fromEntries(phase4ViteOutputs(root, files).map(row => [row.path, row.steps]))
  const native = ['native-tests'], both = ['native-tests', 'ui-shared-conformance']
  const all = ['native-tests', 'perf-budgets', 'ui-shared-conformance'], perf = ['perf-budgets']
  assert.deepEqual(actual, {
    'node_modules/.vite': all,
    'projections/react/ui/hlp.ui.app-layout/.vite': perf,
    'projections/react/ui/hlp.ui.app-layout/node_modules/.vite-temp': perf,
    'projections/react/ui/hlp.ui.app-shell/.vite': all,
    'projections/react/ui/hlp.ui.app-shell/node_modules/.vite-temp': all,
    'projections/react/ui/hlp.ui.button/node_modules/.vite': both,
    'projections/react/ui/hlp.ui.button/node_modules/.vite-temp': both,
    'projections/react/ui/hlp.ui.data-grid/node_modules/.vite-temp': perf,
    'projections/react/ui/hlp.ui.scheduler/node_modules/.vite-temp': perf,
    'projections/react/ui/hlp.ui.schema-form/node_modules/.vite-temp': perf,
    'projections/typescript/foundation/hlp.foundation.rule-authoring/node_modules/.vite': native,
    'projections/typescript/foundation/hlp.foundation.rule-authoring/node_modules/.vite-temp': native,
    'projections/typescript/foundation/hlp.foundation.rule-runtime/node_modules/.vite': native,
    'tests/blazor-browser/node_modules/.vite-temp': native,
  })
  put(root, 'projections/react/ui/hlp.ui.app-shell/vitest.config.ts', "export default {cacheDir: 'unverified-output'}")
  assert.throws(() => phase4ViteOutputs(root, files), /unsupported Vite cache location/)
})

test('per-step output ownership never grants installed dependencies to unrelated steps', async () => {
  const {phase4StepOwnsOutput: owns} = await import('../phase4-execution-boundary.mjs')
  for (const id of ['dotnet-restore', 'build', 'tooling-selftests', 'native-tests', 'package-consumers', 'gallery-gate'])
    assert.equal(owns(id, 'node_modules'), false, id)
  assert.equal(owns('root-clean-install', 'node_modules'), true)
  assert.equal(owns('npm-clean-install', 'projections/react/ui/hlp.ui.button/node_modules'), true)
  assert.equal(owns('dotnet-restore', 'projections/fixture/obj'), true)
  assert.equal(owns('dotnet-restore', 'projections/fixture/bin'), false)
  assert.equal(owns('build', 'home/.nuget/packages'), false)
  assert.equal(owns('dotnet-restore', 'home/.nuget/packages'), true)
  assert.equal(owns('dotnet-restore', 'home/.local/share/pnpm/store'), false)
  assert.equal(owns('native-tests', 'node_modules/.vite'), false)
  assert.equal(owns('native-tests', 'node_modules/.vite-temp'), false)
  assert.equal(owns('ui-shared-conformance', 'home/.nuget/packages'), true)
  assert.equal(owns('package-consumers', 'home/.nuget/packages'), true)
  assert.equal(owns('package-consumers', 'artifacts/packages'), true)
  assert.equal(owns('gallery-gate', 'artifacts/packages'), false)
  assert.equal(owns('catalog-final', 'dist', new Set(['dist'])), false)
  assert.equal(owns('build', 'dist', new Set(['dist'])), true)
  assert.equal(owns('build', 'unregistered-output'), false)
})

if (process.argv.includes('--output-ownership-conformance')) test('per-step output ownership keeps dependencies with their producer across ordinary workers', async t => {
  const {createPhase4ExecutionBoundary} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t)
  const git = (...args) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim()
  put(root, 'Directory.Packages.props', '<Project />\n')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /></packageSources></configuration>\n')
  put(root, 'global.json', '{"sdk":{"version":"11.0.100"}}\n')
  put(root, 'projections/fixture/Fixture.csproj', '<Project />\n')
  git('init', '-b', 'main'); git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    'commit', '-m', 'ordinary output ownership fixture')
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding: 'utf8'}).trim(),
    inventory: {files: [], testedTree: git('write-tree')}, env: feedCacheEnvironment()})
  t.after(() => worker.close())
  worker.prepareNuget()
  const run = (id, body) => {
    const result = worker.execute({id, executable: process.execPath, args: ['-e', `
      const f=require('fs'),a=require('assert/strict');
      const flags=path=>f.readFileSync('/proc/self/mountinfo','utf8').split('\\n').find(line=>line.split(' ')[4]===path)?.split(' ')[5].split(',');
      ${body}`]})
    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.error, undefined)
    return result
  }
  run('root-clean-install', `
    a.ok(flags('/workspace/node_modules').includes('rw'));
    f.writeFileSync('/workspace/node_modules/ordinary-dependency.txt','installed dependency A');
    f.mkdirSync('/home/worker/.local/share/pnpm/store',{recursive:true});
    f.writeFileSync('/home/worker/.local/share/pnpm/store/ordinary-store.txt','package store A');`)
  const restored = run('dotnet-restore', `
    a.ok(flags('/workspace/node_modules').includes('ro'));
    a.equal(flags('/home/worker/.local/share/pnpm/store'),undefined);
    a.equal(f.existsSync('/home/worker/.local/share/pnpm/store/ordinary-store.txt'),false);
    a.equal(f.existsSync('/previous'),false);
    a.equal(f.readFileSync('/workspace/node_modules/ordinary-dependency.txt','utf8'),'installed dependency A');
    a.equal(f.existsSync('/outputs/tree/node_modules/ordinary-dependency.txt'),false);
    a.ok(flags('/workspace/projections/fixture/obj').includes('rw'));
    f.writeFileSync('/workspace/projections/fixture/obj/ordinary-restore.txt','restore output A');
    f.writeFileSync('/home/worker/.nuget/packages/ordinary-restored.txt','restored cache A');`)
  assert.equal(existsSync(resolve(restored.outputRoot, 'tree/node_modules/ordinary-dependency.txt')), false)
  run('ui-spec-authority', "f.writeFileSync('/outputs/ordinary-step.txt','separate step output A');")
  const consumed = run('tooling-selftests', `
    a.ok(flags('/workspace/node_modules').includes('ro'));
    a.ok(flags('/workspace/projections/fixture/obj').includes('ro'));
    a.equal(flags('/home/worker/.nuget/packages'),undefined);
    a.equal(f.readFileSync('/workspace/node_modules/ordinary-dependency.txt','utf8'),'installed dependency A');
    a.equal(f.existsSync('/home/worker/.local/share/pnpm/store/ordinary-store.txt'),false);
    a.equal(f.readFileSync('/workspace/projections/fixture/obj/ordinary-restore.txt','utf8'),'restore output A');
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary-restored.txt'),false);
    a.equal(f.existsSync('/previous'),false);
    a.equal(f.existsSync('/home/worker/.harborline/feed-cache'),false);
    a.equal(f.existsSync('/outputs/tree/node_modules/ordinary-dependency.txt'),false);`)
  assert.equal(existsSync(resolve(consumed.outputRoot, 'tree/projections/fixture/obj/ordinary-restore.txt')), false)
  run('native-tests', `
    a.ok(flags('/workspace/node_modules').includes('ro'));
    a.ok(flags('/home/worker/.nuget/packages').includes('ro'));
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary-restored.txt'),false);
    a.equal(f.readFileSync('/workspace/node_modules/ordinary-dependency.txt','utf8'),'installed dependency A');
    a.throws(()=>f.writeFileSync('/workspace/node_modules/ordinary-new-file.txt','test output A'),{code:'EROFS'});`)
  t.diagnostic(JSON.stringify({kind: 'benign-per-step-output-ownership', ...worker.receipt()}))
})

if (process.argv.includes('--q29-cache-conformance')) test('Q29: ordinary workers receive only owned caches and selected immutable handoffs without aliases', async t => {
  const layout = viteOwnershipFixture(t)
  const extra = Object.fromEntries(layout.files.map(file => [file, readFileSync(resolve(layout.root, file), 'utf8')]))
  extra['projections/fixture/Fixture.csproj'] = '<Project />'
  extra['gallery/projections/react/package.json'] = '{"type":"module"}'
  const {worker} = await consumerScratchWorker(t, extra)
  const run = (id, body) => {
    const result = worker.execute({id, stepEnvironment: id === 'package-consumers' ? worker.appshellFeedEnvironment() : {},
      executable: process.execPath, args: ['-e', `
      const f=require('fs'),a=require('assert/strict');
      const lines=f.readFileSync('/proc/self/mountinfo','utf8').trim().split('\\n');
      const flags=path=>lines.find(line=>line.split(' ')[4]===path)?.split(' ')[5].split(',');
      ${body}
      console.log(JSON.stringify({id:${JSON.stringify(id)},mounts:lines.filter(line=>
        /\\/(?:workspace|home\\/worker|previous|outputs|tmp|run)(?: |\\/)/.test(line.split(' ')[4]+' '))}));`]})
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(result.error, undefined)
    t.diagnostic(result.stdout.trim())
    return result
  }
  run('root-clean-install', `
    f.writeFileSync('/workspace/node_modules/ordinary-dependency.txt','dependency A');
    f.mkdirSync('/home/worker/.local/share/pnpm/store',{recursive:true});
    f.writeFileSync('/home/worker/.local/share/pnpm/store/ordinary.txt','store A');`)
  run('dotnet-restore', `
    a.equal(f.existsSync('/home/worker/.local/share/pnpm/store/ordinary.txt'),false);
    a.equal(f.existsSync('/previous'),false);
    f.writeFileSync('/home/worker/.nuget/packages/ordinary.txt','restore A');
    f.writeFileSync('/workspace/projections/fixture/obj/ordinary.txt','assets A');`)
  run('build', `
    a.ok(flags('/home/worker/.nuget/packages').includes('ro'));
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    a.throws(()=>f.writeFileSync('/home/worker/.nuget/packages/ordinary-new.txt','build A'),{code:'EROFS'});
    a.equal(f.readFileSync('/workspace/projections/fixture/obj/ordinary.txt','utf8'),'assets A');
    a.throws(()=>f.writeFileSync('/workspace/node_modules/ordinary-new.txt','build A'),{code:'EROFS'});`)
  const native = run('native-tests', `
    a.ok(flags('/workspace/node_modules').includes('ro'));
    a.ok(flags('/workspace/node_modules/.vite').includes('rw'));
    a.equal(flags('/workspace/node_modules/.vite-temp'),undefined);
    a.ok(flags('/workspace/projections/react/ui/hlp.ui.app-shell/node_modules').includes('rw'));
    f.mkdirSync('/workspace/projections/react/ui/hlp.ui.app-shell/node_modules/.vite-temp');
    f.writeFileSync('/workspace/node_modules/.vite/ordinary.txt','native cache A');
    a.equal(f.existsSync('/previous'),false);`)
  run('perf-budgets', `
    a.equal(f.existsSync('/workspace/node_modules/.vite/ordinary.txt'),false);
    a.equal(f.readFileSync('/workspace/node_modules/ordinary-dependency.txt','utf8'),'dependency A');
    a.ok(flags('/home/worker/.nuget/packages').includes('ro'));
    a.equal(f.existsSync('/previous'),false);`)
  assert.equal(readFileSync(resolve(native.outputRoot, 'tree/node_modules/.vite/ordinary.txt'), 'utf8'), 'native cache A')
  run('ui-shared-conformance', `
    a.equal(flags('/home/worker/.nuget/packages'),undefined);
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    f.writeFileSync('/home/worker/.nuget/packages/shared.txt','shared restore A');
    f.mkdirSync('/workspace/.claude/gate-evidence',{recursive:true});
    f.writeFileSync('/workspace/.claude/gate-evidence/ui-shared-schedule.json','{}');`)
  const packages = run('package-consumers', `
    a.ok(flags('/previous').includes('ro'));
    a.deepEqual(f.readdirSync('/previous'),['home']);
    a.equal(f.existsSync('/home/worker/.nuget/packages/shared.txt'),false);
    const feed=process.env.HARBORLINE_CONTRACTS_TARBALL;
    a.ok(feed.startsWith('/previous/home/.harborline/feed-cache/'));
    a.throws(()=>f.writeFileSync('/previous/home/.harborline/feed-cache/ordinary-new.txt','package A'),{code:'EROFS'});
    f.writeFileSync('/outputs/package-consumer-scratch/ordinary.txt','scratch A');`)
  assert.equal(existsSync(resolve(packages.outputRoot, 'package-consumer-scratch')), false)
  run('gallery-gate', `
    a.equal(f.existsSync('/previous'),false);
    a.equal(f.existsSync('/home/worker/.nuget/packages/shared.txt'),false);
    f.mkdirSync('/home/worker/.cache/ms-playwright',{recursive:true});
    f.writeFileSync('/home/worker/.cache/ms-playwright/ordinary.txt','browser cache A');
    f.mkdirSync('/workspace/.packages/gallery',{recursive:true});
    f.writeFileSync('/workspace/.packages/gallery/ordinary.txt','gallery cache A');
    f.mkdirSync('/workspace/gallery/projections/react/node_modules/.cache/storybook',{recursive:true});
    f.writeFileSync('/workspace/gallery/projections/react/node_modules/.cache/storybook/ordinary.txt','storybook cache A');`)
  run('ui-spec-authority', `
    for(const path of ['/previous','/home/worker/.nuget/packages/shared.txt',
      '/home/worker/.cache/ms-playwright/ordinary.txt','/workspace/.packages/gallery/ordinary.txt',
      '/workspace/gallery/projections/react/node_modules/.cache/storybook/ordinary.txt',
      '/workspace/node_modules/.vite/ordinary.txt'])a.equal(f.existsSync(path),false,path);
    a.equal(flags('/workspace/node_modules/.vite'),undefined);`)
  t.diagnostic(JSON.stringify({kind:'benign-Q29-cache-ownership',...worker.receipt()}))
})

// Execute the real private call-site guard without importing the packaging CLI and starting fixtures.
function packageArtifactGuardSource() {
  const source = readFileSync(resolve(import.meta.dirname, '../verify-package-fixtures.mjs'), 'utf8')
  const start = source.indexOf('function assertPackageArtifactCleanup(')
  assert.ok(start >= 0, 'the single package cleanup requires a containment guard')
  const end = source.indexOf('\n}\n', start) + 2
  assert.ok(end > start)
  return source.slice(start, end)
}
function packageArtifactGuard(overrides = {}) {
  return runInNewContext('(' + packageArtifactGuardSource() + ')', {lstatSync, realpathSync, readFileSync,
    readdirSync, resolve, isAbsolute, sep, process: {env: {}, platform: process.platform}, ...overrides})
}

// Oracles: Q28 literal assigned path, stale-file bytes, unchanged root inode and independent neighbors.
test('Q28: valid local package output clears stale files, preserves its root and leaves inputs and neighbors unchanged', async t => {
  const {emptyDerivedDirectory} = await import('../phase4-execution-boundary.mjs')
  const root = realpathSync(fixture(t)), output = resolve(root, 'artifacts/packages')
  const input = put(root, 'input.txt', 'input A'), neighbor = put(root, 'artifacts/neighbor.txt', 'neighbor A')
  put(output, 'npm/stale.txt', 'stale npm A'); put(output, 'nuget/stale.txt', 'stale nuget A')
  const inode = statSync(output).ino, guard = packageArtifactGuard()
  guard(root, output)
  emptyDerivedDirectory(output)
  assert.equal(statSync(output).ino, inode)
  assert.deepEqual(readdirSync(output), [])
  assert.equal(readFileSync(input, 'utf8'), 'input A')
  assert.equal(readFileSync(neighbor, 'utf8'), 'neighbor A')
  const fresh = realpathSync(fixture(t)), freshOutput = resolve(fresh, 'artifacts/packages')
  guard(fresh, freshOutput)
  assert.equal(existsSync(resolve(fresh, 'artifacts')), false, 'guard must not create parents')
  emptyDerivedDirectory(freshOutput)
  assert.deepEqual(readdirSync(freshOutput), [])
})

for (const kind of ['wrong-output', 'ambiguous-output', 'linked-parent', 'linked-output', 'linked-child', 'hard-linked-child', 'non-directory-parent'])
  test(`Q28: ${kind} refuses before cleanup and leaves target and neighbors unchanged`, async t => {
    const root = realpathSync(fixture(t)), neighbor = realpathSync(fixture(t))
    const sentinel = put(neighbor, 'packages/ordinary.txt', 'neighbor target A')
    const input = put(root, 'input.txt', 'input A')
    let output = resolve(root, 'artifacts/packages'), stale
    if (kind === 'wrong-output') output = resolve(neighbor, 'packages')
    if (kind === 'ambiguous-output') {stale = put(output, 'ordinary.txt', 'stale A'); output += '/.'}
    if (kind === 'linked-parent') symlinkSync(neighbor, resolve(root, 'artifacts'), 'dir')
    if (kind === 'linked-output') {
      mkdirSync(resolve(root, 'artifacts'))
      symlinkSync(resolve(neighbor, 'packages'), output, 'dir')
    }
    if (kind === 'linked-child') {
      stale = put(output, 'ordinary.txt', 'stale A')
      symlinkSync(resolve(neighbor, 'packages'), resolve(output, 'linked-data'), 'dir')
    }
    if (kind === 'hard-linked-child') {
      stale = put(output, 'ordinary.txt', 'stale A')
      linkSync(sentinel, resolve(output, 'linked-data.txt'))
    }
    if (kind === 'non-directory-parent') put(root, 'artifacts', 'ordinary parent file A')
    const guard = packageArtifactGuard()
    // Refusal probes call only the read-only guard; cleanup is never invoked on rejected paths.
    assert.throws(() => guard(root, output), /package artifact cleanup refused/)
    assert.equal(readFileSync(sentinel, 'utf8'), 'neighbor target A')
    assert.equal(readFileSync(input, 'utf8'), 'input A')
    if (stale) assert.equal(readFileSync(stale, 'utf8'), 'stale A')
    if (kind === 'non-directory-parent') assert.equal(readFileSync(resolve(root, 'artifacts'), 'utf8'), 'ordinary parent file A')
  })

test('Q28: worker cleanup refuses unverified or unstable mount ownership without invoking deletion', () => {
  // Literal Linux mount records: no runtime layout is weakened to construct these refusal cases.
  const lines = [
    '10 1 0:10 / / ro - overlay overlay ro',
    '11 10 0:20 /fixture/input /workspace ro - ext4 /dev/fixture rw',
    '12 10 0:20 /fixture/output-0-package-consumers /outputs rw - ext4 /dev/fixture rw',
    '13 11 0:20 /fixture/output-0-package-consumers/tree/artifacts/packages /workspace/artifacts/packages rw - ext4 /dev/fixture rw',
  ]
  const stat = {isDirectory: () => true, isSymbolicLink: () => false}
  const guard = mountLines => packageArtifactGuard({
    process: {platform: 'linux', env: {HARBORLINE_PHASE4_WORKER: '1'}, getuid: () => 501},
    lstatSync: () => stat, realpathSync: path => path, readdirSync: () => [],
    readFileSync: path => path === '/proc/self/mountinfo' ? mountLines.join('\n') + '\n' : 'CapEff:\t0000000000000000\nCapPrm:\t0000000000000000\nCapBnd:\t0000000000000000\nNoNewPrivs:\t1\n',
  })
  assert.doesNotThrow(() => guard(lines)('/workspace', '/workspace/artifacts/packages'))
  for (const invalid of [lines.slice(0, 3), [...lines, lines[3]],
    lines.map(line => line.replace('/workspace ro ', '/workspace rw ')),
    lines.map(line => line.replace('/fixture/output-0-package-consumers/tree/artifacts/packages', '/fixture/unassigned')),
    [...lines, '14 13 0:30 /neighbor /workspace/artifacts/packages/nested ro - ext4 /dev/neighbor rw'],
    [...lines, '15 10 0:20 /fixture/input /writable-alias rw - ext4 /dev/fixture rw'],
    [...lines, '16 10 0:20 / /whole-device-alias rw - ext4 /dev/fixture rw']])
    assert.throws(() => guard(invalid)('/workspace', '/workspace/artifacts/packages'), /package artifact cleanup refused/)
})

test('Q28: the single production artifact cleanup is guarded before scratch setup and immediately before clearing', () => {
  const source = readFileSync(resolve(import.meta.dirname, '../verify-package-fixtures.mjs'), 'utf8')
  assert.ok(source.indexOf('assertPackageArtifactCleanup(root, artifactRoot)') < source.indexOf('const consumerOutput ='))
  assert.match(source, /try \{\n  assertPackageArtifactCleanup\(root, artifactRoot\)\n  emptyDerivedDirectory\(artifactRoot\)/)
  assert.equal((source.match(/emptyDerivedDirectory\(artifactRoot\)/g) ?? []).length, 1)
  assert.doesNotMatch(source, /rmSync\(artifactRoot,/)
  assert.match(source, /rmSync\(fixtureRoot, \{ recursive: true, force: true \}\)/)
  assert.match(source, /rmSync\(nugetFixtureRoot, \{ recursive: true, force: true \}\)/)
})

if (process.argv.includes('--artifact-cleanup-conformance')) test('Q28: assigned worker package output clears ordinary files while its mount root and neighbors survive', async t => {
  const guardCode = packageArtifactGuardSource()
  const {worker, root} = await consumerScratchWorker(t, {
    'artifact-guard.mjs': "import {lstatSync,realpathSync,readFileSync,readdirSync} from 'node:fs';\nimport{isAbsolute,resolve,sep}from'node:path';\n" + guardCode + '\nexport {assertPackageArtifactCleanup};\n',
    'input.txt': 'input A', 'artifacts/neighbor.txt': 'neighbor A',
  })
  const result = worker.execute({id: 'package-consumers', executable: process.execPath,
    args: ['--input-type=module', '-e', String.raw`
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,readFileSync,readdirSync,statSync} from 'node:fs';
import {assertPackageArtifactCleanup} from './artifact-guard.mjs';
import {emptyDerivedDirectory} from './tooling/phase4-execution-boundary.mjs';
const output='/workspace/artifacts/packages';
assertPackageArtifactCleanup('/workspace',output);
mkdirSync(output+'/npm',{recursive:true});writeFileSync(output+'/npm/ordinary-stale.txt','stale A');
const inode=statSync(output).ino;
assertPackageArtifactCleanup('/workspace',output);emptyDerivedDirectory(output);
assert.equal(statSync(output).ino,inode);assert.deepEqual(readdirSync(output),[]);
assert.equal(readFileSync('/workspace/input.txt','utf8'),'input A');
assert.equal(readFileSync('/workspace/artifacts/neighbor.txt','utf8'),'neighbor A');
console.log(JSON.stringify({rootPreserved:true,staleRemoved:true,inputsUnchanged:true,neighborsUnchanged:true,
 mounts:readFileSync('/proc/self/mountinfo','utf8').split('\n').filter(line=>['/workspace','/outputs',output,'/tmp','/run'].includes(line.split(' ')[4]))}));`], cwd: root})
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.error, undefined)
  const report = JSON.parse(result.stdout)
  assert.deepEqual([report.rootPreserved, report.staleRemoved, report.inputsUnchanged, report.neighborsUnchanged], [true, true, true, true])
  t.diagnostic(JSON.stringify({kind: 'benign-Q28-artifact-cleanup', ...report}))
})

// Oracle: fixed net10 library/net11 root declarations and the T-1138 controller-only restore contract.
function nugetDeclarationFixture(t) {
  const root = fixture(t)
  put(root, 'global.json', '{"sdk":{"version":"11.0.100","rollForward":"disable"}}')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /><add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" /></packageSources></configuration>')
  put(root, 'Directory.Packages.props', `<Project><PropertyGroup><HarborlineReleasedMicrosoftPackageVersion>10.0.10</HarborlineReleasedMicrosoftPackageVersion></PropertyGroup><ItemGroup>
    <PackageVersion Include="Microsoft.Extensions.DependencyInjection" Version="11.0.0" />
    </ItemGroup></Project>`)
  put(root, 'Directory.Build.props', `<Project><PropertyGroup><TargetFramework>net11.0</TargetFramework><HarborlineLibraryTargetFramework>net10.0</HarborlineLibraryTargetFramework><TreatWarningsAsErrors>true</TreatWarningsAsErrors><IsPackable>false</IsPackable></PropertyGroup></Project>`)
  put(root, 'Directory.Build.targets', `<Project><ItemGroup Condition="$([System.String]::Copy('$(MSBuildProjectName)').EndsWith('.Tests'))"><PackageReference Include="coverlet.collector" PrivateAssets="all" /></ItemGroup></Project>`)
  put(root, 'projections/dotnet/Harborline.PackageTargetFramework.props', `<Project><PropertyGroup Condition="'$(IsPackable)' == 'true' and $(PackageId.StartsWith('Harborline.'))"><TargetFramework>$(HarborlineLibraryTargetFramework)</TargetFramework></PropertyGroup><ItemGroup Condition="'$(IsPackable)' == 'true' and $(PackageId.StartsWith('Harborline.'))"><PackageVersion Update="Microsoft.Extensions.DependencyInjection" Version="$(HarborlineReleasedMicrosoftPackageVersion)" /></ItemGroup></Project>`)
  put(root, 'Harborline.Platform.slnx', '<Solution><Project Path="Library.csproj" /><Project Path="Application.csproj" /></Solution>')
  put(root, 'Library.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><PackageId>Harborline.Fixture</PackageId><IsPackable>true</IsPackable></PropertyGroup><ItemGroup><PackageReference Include="Microsoft.Extensions.DependencyInjection" /></ItemGroup></Project>')
  put(root, 'Application.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Microsoft.Extensions.DependencyInjection" /></ItemGroup></Project>')
  put(root, 'tests/package-consumers/plain/Consumer.csproj', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>net11.0</TargetFramework></PropertyGroup><ItemGroup><PackageReference Include="Harborline.Fixture" Version="$(HarborlinePackedVersion)" /></ItemGroup></Project>')
  put(root, 'tooling/verify-package-fixtures.mjs', `// Restore preparation reads the following declarations only.
  for (const [id, version] of [
    ['microsoft.extensions.dependencyinjection', '10.0.10'],
  ]) {
    // The ordinary package runner is never imported by the controller.
  }`)
  return root
}

test('NuGet setup plan measures both target graphs, the feed and fixture declarations without importing candidate files', async t => {
  const {writePhase4NugetPlan, measureNugetSetupInputs} = await import('../phase4-execution-boundary.mjs')
  const root = nugetDeclarationFixture(t), output = resolve(fixture(t), 'generated')
  const plan = writePhase4NugetPlan(root, output)
  assert.deepEqual(plan.projects.map(p => [p.sourcePath, p.targetFramework]),
    [['Application.csproj', 'net11.0'], ['Library.csproj', 'net10.0']])
  assert.equal(plan.fixtures.length, 1)
  assert.equal(plan.fixtures[0].sourcePath, 'tests/package-consumers/plain/Consumer.csproj')
  assert.deepEqual(plan.feedRequirements, [{id: 'microsoft.extensions.dependencyinjection', version: '10.0.10'}])
  assert.deepEqual(plan.ledgerDownloads, [{id: 'Microsoft.Extensions.DependencyInjection', version: '11.0.0'}])
  assert.match(readFileSync(resolve(output, 'Library.csproj'), 'utf8'), /Version="10\.0\.10"/)
  assert.match(readFileSync(resolve(output, 'Application.csproj'), 'utf8'), /Version="11\.0\.0"/)
  assert.equal(existsSync(resolve(output, 'Directory.Build.props')), false)
  assert.equal(existsSync(resolve(output, 'tooling/verify-package-fixtures.mjs')), false)
  assert.equal(plan.inputs['tests/package-consumers/plain/Consumer.csproj'],
    digest(readFileSync(resolve(root, 'tests/package-consumers/plain/Consumer.csproj'))))
  assert.equal(plan.inputs['tooling/verify-package-fixtures.mjs'],
    digest(readFileSync(resolve(root, 'tooling/verify-package-fixtures.mjs'))))
  assert.deepEqual(measureNugetSetupInputs(root), plan.inputs)
})

test('NuGet setup plan refuses an undeclared package and unsupported project logic before restore', async t => {
  const {writePhase4NugetPlan} = await import('../phase4-execution-boundary.mjs')
  const root = nugetDeclarationFixture(t)
  put(root, 'Application.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><PackageReference Include="Ordinary.Unspecified" /></ItemGroup></Project>')
  assert.throws(() => writePhase4NugetPlan(root, resolve(fixture(t), 'missing')), /exact declared package version/)
  put(root, 'Application.csproj', '<Project Sdk="Microsoft.NET.Sdk"><Target Name="Ordinary" /></Project>')
  assert.throws(() => writePhase4NugetPlan(root, resolve(fixture(t), 'unsupported')), /unsupported project restore logic/)
})

test('NuGet setup plan preserves pinned SDK selection and the single existing source policy', async t => {
  const {writePhase4NugetPlan} = await import('../phase4-execution-boundary.mjs')
  const root = nugetDeclarationFixture(t)
  put(root, 'global.json', '{"sdk":{"version":"11.0.100","rollForward":"latestMajor"}}')
  assert.throws(() => writePhase4NugetPlan(root, resolve(fixture(t), 'sdk')), /unsupported SDK selection policy/)
  put(root, 'global.json', '{"sdk":{"version":"11.0.100","rollForward":"disable"}}')
  put(root, 'NuGet.Config', '<configuration><packageSources><clear /><add key="ordinary" value="https://example.invalid/index.json" protocolVersion="3" /></packageSources></configuration>')
  assert.throws(() => writePhase4NugetPlan(root, resolve(fixture(t), 'source')), /unsupported NuGet source policy/)
})

if (process.argv.includes('--direct-gallery-conformance')) test('direct gallery scratch: a fresh real worker consumes read-only shards and normal close removes standalone storage', async t => {
  const shards = fixture(t)
  put(shards, 'ordinary-shard.json', '{"ordinary":42}')
  const {worker, root} = await consumerScratchWorker(t, {
    'fixture-gallery.mjs': `import assert from 'node:assert/strict';import{readFileSync,writeFileSync}from'node:fs';
assert.equal(process.argv.find(arg=>arg.startsWith('--merge=')),'--merge=/external/shards');
assert.equal(readFileSync('/external/shards/ordinary-shard.json','utf8'),'{"ordinary":42}');
const mount=readFileSync('/proc/self/mountinfo','utf8').split('\\n').find(line=>line.split(' ')[4]==='/external/shards');
assert.ok(mount.split(' ')[5].split(',').includes('ro'));
writeFileSync('/outputs/ordinary-gallery.json','{"ordinary":42}');
console.log('{"schemaVersion":1,"status":"PASS","ordinary":42}');`,
  }, {HARBORLINE_RECEIPT_RUN: '1', HARBORLINE_CI_GALLERY: '1', HARBORLINE_GALLERY_SHARD_REPORTS: shards})
  const result = worker.execute({id: 'gallery-gate', executable: process.execPath,
    args: ['fixture-gallery.mjs', '--merge=' + shards]})
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.equal(result.error, undefined)
  assert.equal(readFileSync(resolve(result.outputRoot, 'ordinary-gallery.json'), 'utf8'), '{"ordinary":42}')
  const scratch = dirname(result.outputRoot)
  assert.equal(dirname(scratch), resolve(tmpdir()))
  worker.close()
  assert.equal(existsSync(scratch), false)
  assert.equal(readFileSync(resolve(root, 'input.txt'), 'utf8'), 'consumer input A\n')
  assert.equal(readFileSync(resolve(shards, 'ordinary-shard.json'), 'utf8'), '{"ordinary":42}')
  t.diagnostic(JSON.stringify({kind: 'benign-fresh-direct-gallery', status: result.status, scratchRemoved: true}))
})

test('direct gallery scratch: freshness without a registry preserves standalone allocation and normal cleanup', async t => {
  const {createPhase4WorkerScratch} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), env = {HARBORLINE_RECEIPT_RUN: '1', HARBORLINE_CI_GALLERY: '1'}
  const scratch = createPhase4WorkerScratch({repositoryRoot: root, sourceRoot: root, env})
  t.after(() => rmSync(scratch, {recursive: true, force: true}))
  assert.equal(dirname(scratch), resolve(tmpdir()))
  assert.equal(env.HARBORLINE_RECEIPT_RUN, '1')
  put(scratch, 'ordinary-output.txt', 'direct gallery A')
  const text = readFileSync(resolve(source, 'tooling/phase4-execution-boundary.mjs'), 'utf8')
  const close = /close: (\(\) => \{[\s\S]*?\n      \})/.exec(text)?.[1]
  assert.ok(close)
  runInNewContext(`(${close})()`, {rmSync, scratch, galleryReports: undefined, reportExportFailure: undefined})
  assert.equal(existsSync(scratch), false)
})

test('receipt scratch: worker storage is an owned sibling of the registry outside candidate inputs', async t => {
  const {createPhase4WorkerScratch} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), receipt = resolve(root, 'receipt'), registry = resolve(receipt, 'registry')
  const repositoryRoot = resolve(receipt, 'tested-tree'), sourceRoot = resolve(root, 'trusted-source')
  for (const path of [registry, repositoryRoot, sourceRoot]) mkdirSync(path, {recursive: true})
  const scratch = createPhase4WorkerScratch({repositoryRoot, sourceRoot,
    env: {HARBORLINE_RECEIPT_RUN: '1', HARBORLINE_PHASE4_WORKER_REGISTRY: registry}})
  assert.equal(dirname(scratch), receipt)
  assert.notEqual(scratch, registry)
  assert.notEqual(scratch, repositoryRoot)
  assert.equal(lstatSync(scratch).isDirectory(), true)
  // The receipt runner's existing lock-reentry argument identifies its child, not the freshness flag.
  const missing = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import {createPhase4WorkerScratch} from ${JSON.stringify(new URL('../phase4-execution-boundary.mjs', import.meta.url).href)};
    assert.throws(()=>createPhase4WorkerScratch({repositoryRoot:${JSON.stringify(repositoryRoot)},
      sourceRoot:${JSON.stringify(sourceRoot)},env:{HARBORLINE_RECEIPT_RUN:'1'}}),/requires its controller registry/);
  `, '--', '--phase4-lock-reentry'], {encoding: 'utf8'})
  assert.equal(missing.status, 0, missing.stderr)
  const inputRegistry = resolve(repositoryRoot, 'registry')
  mkdirSync(inputRegistry)
  assert.throws(() => createPhase4WorkerScratch({repositoryRoot, sourceRoot,
    env: {HARBORLINE_RECEIPT_RUN: '1', HARBORLINE_PHASE4_WORKER_REGISTRY: inputRegistry}}), /overlaps/)
  assert.deepEqual(readdirSync(repositoryRoot), ['registry'])
  const standalone = createPhase4WorkerScratch({repositoryRoot, sourceRoot, env: {}})
  t.after(() => rmSync(standalone, {recursive: true, force: true}))
  assert.equal(dirname(standalone), resolve(tmpdir()))
})

test('receipt scratch: an invalid supplied registry refuses for fresh and ordinary direct callers', async t => {
  const {createPhase4WorkerScratch} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), file = put(root, 'registry-file', 'ordinary data')
  for (const flag of [undefined, '1']) for (const [registry, expected] of [
    ['', /requires its controller registry/], [null, /requires its controller registry/],
    [resolve(root, 'missing'), {code: 'ENOENT'}], [file, /worker registry must be a controller directory/],
  ])
    assert.throws(() => createPhase4WorkerScratch({repositoryRoot: root, sourceRoot: root,
      env: {HARBORLINE_RECEIPT_RUN: flag, HARBORLINE_PHASE4_WORKER_REGISTRY: registry}}), expected)
})

test('Q31: controller creates empty owned NuGet reader mount points before launch and scratch cleanup succeeds', async t => {
  const {phase4StepOwnsOutput, sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const text = readFileSync(resolve(source, 'tooling/phase4-execution-boundary.mjs'), 'utf8')
  const helper = text.slice(text.indexOf('function ownedOutputDirectory('), text.indexOf('\nfunction workerRegistry('))
  const start = text.indexOf('        const directory = resolve(scratch, `output-')
  const end = text.indexOf("        if (id === 'nuget-setup')", start)
  assert.ok(start >= 0 && end > start)
  const root = fixture(t), scratch = resolve(root, 'workers'), baseline = resolve(scratch, 'output-0-nuget-setup')
  put(root, 'input.txt', 'ordinary input A')
  put(baseline, 'home/.nuget/packages/ordinary.txt', 'sealed setup A')
  const initial = sealPhase4Output(baseline)
  const resource = {key: 'home/.nuget/packages', path: 'home/.nuget/packages',
    target: '/home/worker/.nuget/packages', baseline: true,
    readers: ['dependency-ledger', 'build', 'native-tests', 'perf-budgets']}
  const owners = new Map([[resource.key, {directory: baseline, seal: initial}]])
  for (const id of ['dependency-ledger', 'build', 'native-tests', 'perf-budgets', 'ui-spec-authority']) {
    // Run the production preparation block before Docker can create any missing nested target.
    const prepared = runInNewContext(`${helper}\n${text.slice(start, end)};\n({directory, visible, writable})`, {
      id, scratch, steps: [], args: [], resources: [resource], owners, declarations: new Set(),
      phase4StepOwnsOutput, sealPhase4Output, mkdirSync, lstatSync, resolve, dirname, relative, sep,
      inside: (parent, file) => file === parent || file.startsWith(parent + sep),
    })
    const target = resolve(prepared.directory, 'home/.nuget/packages')
    assert.equal(prepared.writable.length, 0, 'readers must not acquire write ownership')
    if (id === 'ui-spec-authority') {
      assert.equal(prepared.visible.length, 0)
      assert.equal(existsSync(target), false, 'unrelated steps receive no NuGet target')
    } else {
      for (const name of ['home/.nuget', 'home/.nuget/packages']) {
        const stat = lstatSync(resolve(prepared.directory, name))
        assert.equal(stat.isDirectory(), true)
        if (process.getuid) assert.equal(stat.uid, process.getuid())
        if (process.getgid) assert.equal(stat.gid, process.getgid())
      }
      assert.deepEqual(readdirSync(target), [], 'the mount point must not copy the sealed baseline')
      assert.equal(prepared.visible[0], resource)
    }
    assert.equal(sealPhase4Output(baseline).sha256, initial.sha256)
  }
  const close = /close: (\(\) => \{[\s\S]*?\n      \})/.exec(text)?.[1]
  assert.ok(close)
  runInNewContext(`(${close})()`, {rmSync, scratch, galleryReports: undefined, reportExportFailure: undefined})
  assert.equal(existsSync(scratch), false)
  assert.equal(readFileSync(resolve(root, 'input.txt'), 'utf8'), 'ordinary input A')
})

if (process.argv.includes('--nuget-baseline-conformance')) test('Q31: only setup supplies NuGet readers and private writer copies are discarded without promotion', async t => {
  const {sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const {worker} = await consumerScratchWorker(t)
  const run = (id, body) => {
    const result = worker.execute({id, executable: process.execPath, args: ['-e', `
      const f=require('fs'),a=require('assert/strict');
      const lines=f.readFileSync('/proc/self/mountinfo','utf8').trim().split('\\n');
      const mount=lines.find(line=>line.split(' ')[4]==='/home/worker/.nuget/packages');
      ${body}
      console.log(JSON.stringify({id:${JSON.stringify(id)},mount:mount??null}));`]})
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(result.error, undefined)
    t.diagnostic(result.stdout.trim())
    return result
  }
  const initial = worker.receipt().nugetSetup.outputSha256
  const restore = run('dotnet-restore', `
    a.equal(mount,undefined);
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    f.writeFileSync('/home/worker/.nuget/packages/ordinary.txt','restore A');
    a.equal(f.readFileSync('/home/worker/.nuget/packages/ordinary.txt','utf8'),'restore A');`)
  assert.equal(existsSync(resolve(restore.outputRoot, 'home/.nuget/packages')), false)
  const baseline = resolve(dirname(restore.outputRoot), 'output-0-nuget-setup')
  assert.equal(sealPhase4Output(baseline).sha256, initial)
  for (const id of ['dependency-ledger', 'build', 'native-tests', 'perf-budgets']) run(id, `
    a.ok(mount.split(' ')[5].split(',').includes('ro'));
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    a.throws(()=>f.writeFileSync('/home/worker/.nuget/packages/ordinary.txt','reader A'),{code:'EROFS'});`)
  const shared = run('ui-shared-conformance', `
    a.equal(mount,undefined);
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    f.writeFileSync('/home/worker/.nuget/packages/ordinary.txt','shared A');
    f.mkdirSync('/workspace/.claude/gate-evidence',{recursive:true});
    f.writeFileSync('/workspace/.claude/gate-evidence/ui-shared-schedule.json','{}');`)
  assert.equal(existsSync(resolve(shared.outputRoot, 'home/.nuget/packages')), false)
  const packages = run('package-consumers', `
    a.equal(mount,undefined);
    a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);
    f.writeFileSync('/home/worker/.nuget/packages/ordinary.txt','package A');`)
  assert.equal(existsSync(resolve(packages.outputRoot, 'home/.nuget/packages')), false)
  run('ui-spec-authority', `a.equal(mount,undefined);a.equal(f.existsSync('/home/worker/.nuget/packages/ordinary.txt'),false);`)
  assert.equal(sealPhase4Output(baseline).sha256, initial)
  t.diagnostic(JSON.stringify({kind:'benign-Q31-sealed-baseline',...worker.receipt()}))
})

if (process.argv.includes('--native-declaration-conformance')) test('native declarations: Forms and Copilot rebuild private outputs without changing the sealed build or later handoff', async t => {
  const {sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const packages = ['projections/typescript/contracts/hlp.contracts.forms',
    'projections/typescript/application/hlp.copilot.contracts']
  const files = {}
  for (const path of packages) {
    for (const name of ['package.json', 'pnpm-lock.yaml', 'tsconfig.build.json'])
      files[`${path}/${name}`] = readFileSync(resolve(source, path, name), 'utf8')
    if (path === packages[0]) files[`${path}/tsconfig.json`] = readFileSync(resolve(source, path, 'tsconfig.json'), 'utf8')
    files[`${path}/src/index.ts`] = 'export const value: number = 42;\n'
    files[`${path}/tests/ordinary.test.mjs`] = "import test from 'node:test';import assert from 'node:assert/strict';import {value} from '../dist/index.js';test('fixed compiled value',()=>assert.equal(value,42));\n"
  }
  const {worker} = await consumerScratchWorker(t, files)
  const execute = (id, body) => worker.execute({id, executable: process.execPath, args: ['-e', `
    const f=require('fs'),a=require('assert/strict'),{spawnSync}=require('child_process');
    const packages=${JSON.stringify(packages)};
    const run=(path,args)=>{const r=spawnSync('npm',args,{cwd:'/workspace/'+path,encoding:'utf8'});if(r.status!==0)throw Error(r.stdout+r.stderr);};
    ${body}`]})
  for (const [index, id] of ['forms-contracts-clean-install', 'copilot-contracts-clean-install'].entries()) {
    const result = worker.execute({id, executable: 'pnpm', args: ['install', '--frozen-lockfile', '--ignore-scripts'],
      cwd: resolve(packages[index])})
    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(result.error, undefined)
  }
  const build = execute('build', `for(const path of packages)run(path,['run','build']);`)
  assert.equal(build.status, 0, build.stdout + build.stderr)
  assert.equal(build.error, undefined)
  const sealed = sealPhase4Output(build.outputRoot).sha256
  const native = execute('native-tests', `
    for(const [i,path]of packages.entries()){
      const flags=f.readFileSync('/proc/self/mountinfo','utf8').split('\\n').find(line=>line.split(' ')[4]==='/workspace/'+path+'/dist').split(' ')[5].split(',');
      a.ok(flags.includes('rw'));
      run(path,i===0?['run','test:native']:['test']);
      f.writeFileSync('/workspace/'+path+'/dist/ordinary-native.txt','native private A');
    }`)
  assert.equal(native.status, 0, native.stdout + native.stderr)
  assert.equal(native.error, undefined)
  for (const path of packages) assert.equal(existsSync(resolve(native.outputRoot, 'tree', path, 'dist')), false)
  assert.equal(sealPhase4Output(build.outputRoot).sha256, sealed)
  const later = execute('ui-spec-authority', `for(const path of packages){
    const flags=f.readFileSync('/proc/self/mountinfo','utf8').split('\\n').find(line=>line.split(' ')[4]==='/workspace/'+path+'/dist').split(' ')[5].split(',');
    a.ok(flags.includes('ro'));
    a.equal(f.existsSync('/workspace/'+path+'/dist/ordinary-native.txt'),false);
    a.throws(()=>f.writeFileSync('/workspace/'+path+'/dist/ordinary-later.txt','later'),{code:'EROFS'});
  }`)
  assert.equal(later.status, 0, later.stdout + later.stderr)
  assert.equal(later.error, undefined)
  const failed = execute('native-tests', `
    for(const path of packages)f.writeFileSync('/workspace/'+path+'/dist/ordinary-failed.txt','failed private A');
    process.exitCode=7;`)
  assert.equal(failed.status, 7)
  assert.equal(failed.error, undefined)
  for (const path of packages) assert.equal(existsSync(resolve(failed.outputRoot, 'tree', path, 'dist')), false)
  assert.equal(sealPhase4Output(build.outputRoot).sha256, sealed)
  t.diagnostic(JSON.stringify({kind: 'benign-native-private-declarations', packages,
    typescript: '5.9.3', build: build.status, native: native.status, later: later.status, failed: failed.status}))
})

if (process.argv.includes('--nuget-baseline-conformance')) test('Q31: an ordinary failed writer discards its NuGet copy and leaves setup unchanged', async t => {
  const {sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const {worker} = await consumerScratchWorker(t)
  const initial = worker.receipt().nugetSetup.outputSha256
  const result = worker.execute({id:'dotnet-restore',executable:process.execPath,args:['-e',
    "require('fs').writeFileSync('/home/worker/.nuget/packages/ordinary.txt','failed restore A');process.exitCode=7;"]})
  assert.equal(result.status, 7)
  assert.equal(existsSync(resolve(result.outputRoot, 'home/.nuget/packages')), false)
  assert.equal(sealPhase4Output(resolve(dirname(result.outputRoot), 'output-0-nuget-setup')).sha256, initial)
  assert.equal(worker.receipt().completed, false)
})

// Q41 is data collection, not a claim that these ordinary fixture bytes are a browser pass.
test('Q41 collection preserves ordinary JSON HTML and attachment bytes outside worker scratch', async t => {
  const {collectPhase4GalleryReports, sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), destination = resolve(fixture(t), 'collected')
  put(root, 'tree/gallery/tests/test-results/results.json', 'abc')
  put(root, 'tree/gallery/tests/test-results/artifacts-1/trace.zip', 'ordinary trace A')
  put(root, 'tree/gallery/tests/playwright-report/shard-1/index.html', '<p>ordinary report A</p>')
  put(root, 'tree/gallery/tests/playwright-report/shard-1/data/image.png', 'ordinary image A')
  const seals = Object.fromEntries(['test-results', 'playwright-report'].map(name =>
    [name, sealPhase4Output(resolve(root, 'tree/gallery/tests', name))]))
  const collected = collectPhase4GalleryReports({outputRoot: root, destination, seals})
  assert.equal(readFileSync(resolve(destination, 'test-results/results.json'), 'utf8'), 'abc')
  assert.equal(readFileSync(resolve(destination, 'playwright-report/shard-1/data/image.png'), 'utf8'), 'ordinary image A')
  assert.equal(collected.seals['test-results'].entries.find(e => e.path === 'results.json').sha256,
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  rmSync(root, {recursive: true})
  assert.equal(readFileSync(resolve(destination, 'test-results/artifacts-1/trace.zip'), 'utf8'), 'ordinary trace A')
})
test('Q41 collection refuses changed completed output before copying or deleting anything', async t => {
  const {collectPhase4GalleryReports, sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const root = fixture(t), destination = resolve(fixture(t), 'collected')
  put(root, 'tree/gallery/tests/test-results/results.json', 'ordinary report A')
  put(root, 'tree/gallery/tests/playwright-report/index.html', 'ordinary html A')
  const seals = Object.fromEntries(['test-results', 'playwright-report'].map(name =>
    [name, sealPhase4Output(resolve(root, 'tree/gallery/tests', name))]))
  put(root, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  assert.throws(() => collectPhase4GalleryReports({outputRoot: root, destination, seals}), /gallery report.*changed/)
  assert.equal(existsSync(destination), false)
  assert.equal(readFileSync(resolve(root, 'tree/gallery/tests/test-results/results.json'), 'utf8'), 'ordinary report B')
})

// Exercise the actual boundary methods and unchanged gate control flow; only workload effects are fixed data.
async function galleryLifecycleFixture(t, {completed = true, failed = false, gallery = true} = {}) {
  const {collectPhase4GalleryReports, sealPhase4Output} = await import('../phase4-execution-boundary.mjs')
  const text = readFileSync(resolve(source, 'tooling/phase4-execution-boundary.mjs'), 'utf8')
  const start = text.indexOf('    return {execute, appshellFeedEnvironment:')
  const end = text.indexOf('\n  } catch (error) {', start)
  assert.ok(start >= 0 && end > start)
  const root = fixture(t), scratch = resolve(root, 'scratch'), outputRoot = resolve(scratch, 'gallery')
  put(outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report A')
  put(outputRoot, 'tree/gallery/tests/playwright-report/index.html', 'ordinary HTML A')
  const galleryResult = {status: 0}
  const galleryReports = gallery ? {outputRoot, completed, collected: false, result: galleryResult,
    seals: completed ? Object.fromEntries(['test-results', 'playwright-report'].map(name =>
      [name, sealPhase4Output(resolve(outputRoot, 'tree/gallery/tests', name))])) : undefined} : undefined
  const logs = []
  const context = {scratch, galleryReports, failed, reportExportFailure: undefined,
    process: {stderr: {write: bytes => logs.push(bytes)}}, execute() {}, appshellFeed: {workerEnvironment: {}},
    nugetSetup: {completed: true}, inventory: {testedTree: '1'.repeat(40)}, provenance: {}, steps: [],
    setupLog: 'ordinary setup A', setupReport: undefined, sharedSchedule: undefined,
    mkdirSync, writeFileSync, rmSync, resolve, basename, collectPhase4GalleryReports}
  const worker = runInNewContext(`(() => {${text.slice(start, end)}})()`, context)
  return {root, scratch, outputRoot, worker, galleryResult, logs}
}

async function galleryGateFinalization(t, f, {stepError, subjectError, reportRefusal = false, controllerMismatch = false} = {}) {
  const {gateErrorDetails, interruptionDetails, runPhase4Step} = await import('../phase4-step-runner.mjs')
  const {galleryReconciliationFailures} = await import('../gate-contract.mjs')
  const text = readFileSync(resolve(source, 'tooling/run-phase-4-gate.mjs'), 'utf8')
  const start = text.indexOf('async function launchGate(inputAttempt) {')
  const end = text.indexOf('\n// Keep the existing reuse policy', start)
  assert.ok(start >= 0 && end > start)
  const stdout = [], saved = [], processFixture = {execPath: 'unused', exitCode: undefined,
    env: {HARBORLINE_ORCHESTRATION_REVISION: '1'.repeat(40)}, stdout: {write: bytes => stdout.push(bytes)}}
  const context = {root: f.root, controllerRoot: source, process: processFixture, resolve, cpus: () => [{}],
    execFileSync: () => '1'.repeat(40), resolvePinnedDotnet: () => ({executable: 'unused', version: '11.0.100'}),
    loadPreviousPassEvidence: () => null, loadModuleCatalog: () => ({modules: {}}), headless: false,
    requiredStepIds: ['gallery-gate'], trustedOrchestrationInventory: () => ({}),
    createPhase4ExecutionBoundary: () => ({...f.worker, prepareNuget() {}}),
    createReusableStepRunner: ({run}) => run, galleryReconciliationFailures,
    createPhase4StepDispatcher: ({results, reports}) => id => {
      if (id === 'generation-smoke') reports.set(id, {modules: 0, scenarios: 1})
      if (id === 'ui-shared-conformance') reports.set(id, {counts: {expectedModules: 0, passedResults: 0}})
      if (id !== 'gallery-gate') return
      reports.set(id, {counts: {scenarios: 1, scenarioBrowserTests: 1}, checkReconciliation: 'exact',
        scenarioReconciliation: controllerMismatch ? 'ordinary scenario mismatch' : 'exact'})
      return runPhase4Step({results, id, executable: 'unused', args: [],
        execute: () => ({result: stepError ? {status: 7, error: stepError} : f.galleryResult,
          outcome: {status: reportRefusal ? 1 : 0, report: {}, failure: reportRefusal ? 'ordinary gallery result refused' : undefined}})})
    },
    gateErrorDetails, interruptionDetails,
    assertPhase4SubjectUnchanged: () => {if (subjectError) throw subjectError},
    recordPhase4Gate: (_path, report) => saved.push(report)}
  return {run: () => runInNewContext(`(${text.slice(start, end)})()`, context), stdout, saved, process: processFixture}
}

test('Q46 controller-only FAIL stays primary when required export also fails', async t => {
  const f = await galleryLifecycleFixture(t)
  put(f.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const gate = await galleryGateFinalization(t, f, {controllerMismatch: true})
  const outcome = await gate.run(), report = JSON.parse(gate.stdout.join(''))
  assert.equal(outcome.status, 'FAIL'); assert.equal(gate.process.exitCode, 1)
  assert.equal(report.status, 'FAIL'); assert.equal(report.scenarioReconciliation, 'ordinary scenario mismatch')
  assert.equal(report.gateError, undefined)
  assert.match(f.logs.join(''), /report export.*completed gallery report data changed/)
  assert.equal(existsSync(f.scratch), true)
})

test('Q46 passing controller refuses required export failure with no passing receipt', async t => {
  const f = await galleryLifecycleFixture(t)
  put(f.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const gate = await galleryGateFinalization(t, f)
  await assert.rejects(gate.run(), /completed gallery report data changed/)
  assert.equal(gate.saved.length, 0); assert.equal(gate.stdout.length, 0)
  assert.equal(f.worker.receipt().completed, false)
  assert.equal(existsSync(f.scratch), true)
})

for (const passed of [false, true]) test(`Q46 diagnostic-only export failure retains scratch with controller passed=${passed}`, async t => {
  const f = await galleryLifecycleFixture(t, {gallery: false})
  const occupied = put(f.root, 'occupied-output', 'ordinary existing output A')
  if (passed) assert.throws(() => f.worker.exportReports(occupied, {passed}), error => error.code === 'EEXIST')
  else {
    assert.equal(f.worker.exportReports(occupied, {passed}).reportExport.status, 'deferred')
    assert.match(f.logs.join(''), /report export.*EEXIST/)
  }
  assert.equal(f.worker.receipt().completed, false)
  assert.equal(f.worker.close().removed, false); assert.equal(existsSync(f.scratch), true)
  assert.equal(readFileSync(occupied, 'utf8'), 'ordinary existing output A')
})

test('Q41 failed gallery with uncertain completion preserves the gate FAIL report and retains scratch', async t => {
  const f = await galleryLifecycleFixture(t, {completed: false, failed: true})
  const gate = await galleryGateFinalization(t, f, {stepError: new Error('ordinary gallery launch failed')})
  const outcome = await gate.run()
  assert.equal(outcome.status, 'FAIL'); assert.equal(gate.process.exitCode, 1)
  const report = JSON.parse(gate.stdout.join(''))
  assert.equal(report.gateError.message, 'ordinary gallery launch failed')
  assert.equal(report.results[0].error.message, 'ordinary gallery launch failed')
  assert.equal(gate.saved[0].status, 'FAIL')
  assert.equal(existsSync(f.scratch), true)
  assert.equal(f.worker.exportReports(resolve(f.root, 'reports')).reportExport.status, 'deferred')
})

test('Q41 failed gallery collection preserves the primary gate diagnosis and retains scratch', async t => {
  const f = await galleryLifecycleFixture(t, {failed: true})
  put(f.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const gate = await galleryGateFinalization(t, f, {stepError: new Error('ordinary gallery exited 7')})
  await gate.run()
  assert.equal(JSON.parse(gate.stdout.join('')).gateError.message, 'ordinary gallery exited 7')
  assert.equal(gate.process.exitCode, 1); assert.equal(existsSync(f.scratch), true)
  assert.equal(readFileSync(resolve(f.outputRoot, 'tree/gallery/tests/test-results/results.json'), 'utf8'), 'ordinary report B')
  assert.match(f.worker.exportReports(resolve(f.root, 'reports')).reportExport.message, /completed gallery report data changed/)
})

test('Q41 deferred collection and diagnostic export errors do not replace the primary FAIL', async t => {
  const f = await galleryLifecycleFixture(t, {failed: true})
  put(f.root, '.claude/gate-evidence', 'ordinary occupied output A')
  const gate = await galleryGateFinalization(t, f, {stepError: new Error('ordinary gallery exited 7')})
  const outcome = await gate.run()
  assert.equal(outcome.status, 'FAIL'); assert.equal(gate.process.exitCode, 1)
  assert.equal(JSON.parse(gate.stdout.join('')).gateError.message, 'ordinary gallery exited 7')
  assert.equal(readFileSync(resolve(f.root, '.claude/gate-evidence'), 'utf8'), 'ordinary occupied output A')
  assert.equal(existsSync(f.scratch), true)
})

test('Q41 post-worker report refusal retains its diagnosis when collection is deferred', async t => {
  const f = await galleryLifecycleFixture(t)
  put(f.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const gate = await galleryGateFinalization(t, f, {reportRefusal: true})
  const outcome = await gate.run(), report = JSON.parse(gate.stdout.join(''))
  assert.equal(outcome.status, 'FAIL'); assert.equal(gate.process.exitCode, 1)
  assert.equal(report.gateError.message, 'gallery-gate failed')
  assert.match(report.results[0].failureOutput, /ordinary gallery result refused/)
  assert.equal(f.galleryResult.status, 1)
  assert.equal(existsSync(f.scratch), true)
})

test('Q41 uncollected output does not mask the gate subject invariant', async t => {
  const f = await galleryLifecycleFixture(t)
  const primary = new Error('Platform HEAD or staged tree changed while the phase-4 gate was running')
  const gate = await galleryGateFinalization(t, f, {subjectError: primary})
  await assert.rejects(gate.run(), error => error === primary)
  assert.equal(gate.stdout.length, 0); assert.equal(gate.saved.length, 0)
  assert.equal(existsSync(f.scratch), true)
})

test('Q41 collection failure on an otherwise passing gate stays fatal without cleanup masking it', async t => {
  const f = await galleryLifecycleFixture(t)
  put(f.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const gate = await galleryGateFinalization(t, f)
  await assert.rejects(gate.run(), /completed gallery report data changed/)
  assert.equal(gate.stdout.length, 0); assert.equal(gate.saved.length, 0)
  assert.equal(f.worker.receipt().completed, false)
  assert.equal(existsSync(f.scratch), true)
  assert.throws(() => f.worker.exportReports(resolve(f.root, 'retry')), /completed gallery report data changed/)
})

test('Q41 unconfirmed gallery completion cannot produce a gate PASS', async t => {
  const f = await galleryLifecycleFixture(t, {completed: false})
  const gate = await galleryGateFinalization(t, f)
  await assert.rejects(gate.run(), /gallery completion and report seals are unconfirmed/)
  assert.equal(gate.stdout.length, 0); assert.equal(gate.saved.length, 0)
  assert.equal(f.worker.receipt().completed, false)
  assert.equal(existsSync(f.scratch), true)
})

test('Q41 successful collection still lets the gate report PASS and remove scratch', async t => {
  const f = await galleryLifecycleFixture(t), gate = await galleryGateFinalization(t, f)
  const outcome = await gate.run()
  assert.equal(outcome.status, 'PASS'); assert.equal(gate.process.exitCode, 0)
  assert.equal(JSON.parse(gate.stdout.join('')).status, 'PASS')
  assert.equal(existsSync(f.scratch), false)
  assert.equal(readFileSync(resolve(f.root, '.claude/gate-evidence/playwright-scratch/test-results/results.json'), 'utf8'), 'ordinary report A')
})

test('Q41 completed failed gallery preserves FAIL and cleans only after verified collection', async t => {
  const f = await galleryLifecycleFixture(t, {failed: true})
  const gate = await galleryGateFinalization(t, f, {stepError: new Error('ordinary gallery exited 7')})
  const outcome = await gate.run()
  assert.equal(outcome.status, 'FAIL'); assert.equal(gate.process.exitCode, 1)
  assert.equal(JSON.parse(gate.stdout.join('')).gateError.message, 'ordinary gallery exited 7')
  assert.equal(existsSync(f.scratch), false)
  assert.equal(readFileSync(resolve(f.root, '.claude/gate-evidence/playwright-scratch/test-results/results.json'), 'utf8'), 'ordinary report A')
})

if (process.argv.includes('--gallery-output-conformance')) test('Q41 real Playwright cleans shard children in the unchanged worker and collects before cleanup', async t => {
  const pinned = Object.fromEntries(['package.json', 'pnpm-lock.yaml', 'playwright.config.ts'].map(name =>
    ['gallery/tests/' + name, readFileSync(resolve(source, 'gallery/tests', name), 'utf8')]))
  pinned['gallery/tests/playwright.legacy.config.ts'] = execFileSync('git',
    ['show', 'd4ac9553798bd202f8847a8e1ba8033beada9c6b:gallery/tests/playwright.config.ts'], {cwd: source, encoding: 'utf8'})
  pinned['gallery/tests/tests/q41.spec.ts'] = `import {test,expect} from '@playwright/test';
for(const label of ['A','B']) test('ordinary page '+label,async({page},info)=>{
 await page.setContent('<h1>ordinary page '+label+'</h1>');await expect(page.locator('h1')).toHaveText('ordinary page '+label);
 await info.attach('ordinary-image',{body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j5ioAAAAASUVORK5CYII=','base64'),contentType:'image/png'});
});`
  pinned['fixture-playwright.mjs'] = String.raw`import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';import{readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync}from'node:fs';
const cwd='/workspace/gallery/tests';
function run(args,extra={}){const r=spawnSync('pnpm',args,{cwd,env:{...process.env,...extra},encoding:'utf8'});process.stderr.write((r.stdout??'')+(r.stderr??''));return r}
for(const args of [['install','--frozen-lockfile','--ignore-scripts'],['exec','playwright','install','chromium']]){
 const r=run(args);assert.equal(r.status,0,'pinned Playwright setup failed');}
writeFileSync(cwd+'/test-results/retained.json','ordinary retained JSON');
writeFileSync(cwd+'/playwright-report/neighbor.txt','ordinary HTML neighbor');
const legacy=run(['exec','playwright','test','--config=playwright.legacy.config.ts'],{PLAYWRIGHT_JSON_OUTPUT_NAME:'test-results/legacy.json'});
assert.notEqual(legacy.status,0);assert.match(legacy.stdout+legacy.stderr,/EROFS.*rmdir.*test-results/s);
for(const shard of [1,2]){
 for(const path of ['test-results/artifacts-'+shard,'playwright-report/shard-'+shard]){
  mkdirSync(cwd+'/'+path,{recursive:true});writeFileSync(cwd+'/'+path+'/stale.txt','ordinary stale artifact');}
 const r=run(['exec','playwright','test','--config=playwright.config.ts','--shard='+shard+'/2','--trace=on'],{
  PLAYWRIGHT_JSON_OUTPUT_NAME:'test-results/results-shard-'+shard+'.json'});
 assert.equal(r.status,0,'ordinary browser shard failed');
 const report=JSON.parse(readFileSync(cwd+'/test-results/results-shard-'+shard+'.json'));
 assert.equal(report.stats.expected,1);
 assert.equal(existsSync(cwd+'/test-results/artifacts-'+shard+'/stale.txt'),false);
 assert.equal(existsSync(cwd+'/playwright-report/shard-'+shard+'/stale.txt'),false);
 assert.ok(existsSync(cwd+'/playwright-report/shard-'+shard+'/index.html'));
}
assert.equal(readFileSync(cwd+'/test-results/retained.json','utf8'),'ordinary retained JSON');
assert.equal(readFileSync(cwd+'/playwright-report/neighbor.txt','utf8'),'ordinary HTML neighbor');
assert.equal(readFileSync('/workspace/input.txt','utf8'),'consumer input A\n');
const mounts=readFileSync('/proc/self/mountinfo','utf8').split('\n').filter(line=>['/workspace','/outputs','/tmp','/run',cwd+'/test-results',cwd+'/playwright-report'].includes(line.split(' ')[4]));
console.log(JSON.stringify({legacyExit:legacy.status,shards:2,mounts}));`
  const {worker, root} = await consumerScratchWorker(t, pinned, {HARBORLINE_CI_GALLERY: '1', PW_WORKERS: '1'})
  const result = worker.execute({id: 'gallery-gate', executable: process.execPath, args: ['fixture-playwright.mjs']})
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.equal(result.error, undefined)
  const observation = JSON.parse(result.stdout)
  assert.equal(observation.shards, 2)
  assert.equal(worker.close().removed, false)
  const scratch = dirname(result.outputRoot); assert.equal(existsSync(scratch), true)
  const collection = worker.exportReports(fixture(t)).playwright
  assert.ok(collection)
  assert.equal(collection.seals['test-results'].entries.filter(e => /artifacts-[12]\/.*\/trace\.zip$/.test(e.path)).length, 2)
  assert.ok(collection.seals['playwright-report'].entries.some(e => /data\/.+\.png$/.test(e.path)))
  worker.close(); assert.equal(existsSync(scratch), false)
  assert.equal(readFileSync(resolve(collection.directory, 'test-results/retained.json'), 'utf8'), 'ordinary retained JSON')
  assert.equal(readFileSync(resolve(root, 'input.txt'), 'utf8'), 'consumer input A\n')
  t.diagnostic(JSON.stringify({kind: 'Q41-benign-Playwright-replay', image: result.image,
    collected: collection.seals, scratchRemoved: true, ...observation}))
})

if (process.argv.includes('--gallery-output-conformance')) test('Q41 failed ordinary gallery output is collected before scratch cleanup', async t => {
  const {worker} = await consumerScratchWorker(t, {'fixture-gallery-failure.mjs': `import{writeFileSync}from'node:fs';
writeFileSync('/workspace/gallery/tests/test-results/results.json','ordinary failed report A');
writeFileSync('/workspace/gallery/tests/playwright-report/index.html','ordinary failed HTML A');process.exitCode=7;`})
  const result = worker.execute({id: 'gallery-gate', executable: process.execPath, args: ['fixture-gallery-failure.mjs']})
  assert.equal(result.status, 7, result.stdout + result.stderr)
  assert.equal(worker.close().removed, false)
  const scratch = dirname(result.outputRoot), collected = worker.exportReports(fixture(t)).playwright
  assert.equal(readFileSync(resolve(collected.directory, 'test-results/results.json'), 'utf8'), 'ordinary failed report A')
  worker.close();assert.equal(existsSync(scratch),false)
  assert.equal(readFileSync(resolve(collected.directory, 'playwright-report/index.html'), 'utf8'), 'ordinary failed HTML A')
  t.diagnostic(JSON.stringify({kind:'Q41-benign-failed-gallery-replay',status:result.status,scratchRemoved:true}))
})

if (process.argv.includes('--gallery-output-conformance')) test('Q41 real worker step refusal retains its diagnosis and uncollected scratch', async t => {
  const {runPhase4Step} = await import('../phase4-step-runner.mjs')
  const {worker} = await consumerScratchWorker(t, {'fixture-gallery.mjs': `import{writeFileSync}from'node:fs';
writeFileSync('/workspace/gallery/tests/test-results/results.json','ordinary report A');
writeFileSync('/workspace/gallery/tests/playwright-report/index.html','ordinary HTML A');`})
  const result = worker.execute({id: 'gallery-gate', executable: process.execPath, args: ['fixture-gallery.mjs']})
  assert.equal(result.status, 0, result.stderr); assert.equal(result.completed, true); assert.equal(result.error, undefined)
  const scratch = dirname(result.outputRoot), results = []
  // The worker is confirmed stopped; fixture teardown may remove what production close must retain.
  t.after(() => rmSync(scratch, {recursive: true, force: true}))
  assert.throws(() => runPhase4Step({id: 'gallery-gate', results, executable: 'unused', args: [],
    execute: () => ({result, outcome: {status: 1, failure: 'ordinary gallery result refused'}})}), /gallery-gate failed/)
  put(result.outputRoot, 'tree/gallery/tests/test-results/results.json', 'ordinary report B')
  const deferred = worker.exportReports(fixture(t))
  assert.equal(deferred.reportExport.status, 'deferred')
  assert.match(results[0].failureOutput, /ordinary gallery result refused/)
  assert.equal(worker.receipt().completed, false)
  assert.equal(worker.close().removed, false); assert.equal(existsSync(scratch), true)
  assert.equal(readFileSync(resolve(result.outputRoot, 'tree/gallery/tests/test-results/results.json'), 'utf8'), 'ordinary report B')
  t.diagnostic(JSON.stringify({kind: 'Q41-benign-real-step-refusal', scratchRetainedBeforeFixtureTeardown: true,
    workerExit: 0, evaluatedExit: result.status, primary: 'ordinary gallery result refused'}))
})
