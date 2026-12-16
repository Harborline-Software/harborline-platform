// Oracles: T-1138/#1932/#1934 storage/output contract and independently authored literal fixture bytes.
import assert from 'node:assert/strict'
import test from 'node:test'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, statSync, readdirSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve, dirname} from 'node:path'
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
    assert.equal(feed.workerEnvironment[env], '/home/worker/.harborline/feed-cache/' + pin + '.tgz')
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
const before=statSync('/workspace/dist').ino;
writeFileSync('/workspace/dist/stale.txt','ordinary stale output');
emptyDerivedDirectory('/workspace/dist');
if(statSync('/workspace/dist').ino!==before||readdirSync('/workspace/dist').length)throw Error('output root cleanup differs');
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
  run('fixture-producer', process.execPath, ['-e',
    "if(require('child_process').execFileSync('git',['ls-files','--error-unmatch','input.txt'],{encoding:'utf8'}).trim()!=='input.txt')throw Error('measured Git input differs');if(process.env.PNPM_CONFIG_STORE_DIR!=='/home/worker/.local/share/pnpm/store')throw Error('pnpm store is not in owned output');if(process.env.HARBORLINE_CI_GALLERY!=='1'||process.env.HARBORLINE_SHARED_SCHEDULE!=='exclusive-tail'||process.env.HARBORLINE_GATE_COVERAGE!=='1')throw Error('configuration differs');require('fs').writeFileSync('/outputs/value.txt','output A\\n');process.stdout.write('{\"schemaVersion\":1,\"status\":\"PASS\"}')"], root, true)
  run('fixture-consumer', process.execPath, ['-e',
    "const f=require('fs');if(f.readFileSync('/previous/value.txt','utf8')!=='output A\\n')throw Error('predecessor differs');f.writeFileSync('/outputs/value.txt','output B\\n');if(f.readFileSync('/previous/value.txt','utf8')!=='output A\\n')throw Error('predecessor changed');process.stdout.write('{\"schemaVersion\":1,\"status\":\"PASS\"}')"], root, true)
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
    ['fixture-producer', true], ['fixture-consumer', true], ['tooling-selftests', true],
    ['ui-gate-model', true], ['catalog-final', true]])
  const receipt = worker.receipt()
  assert.notEqual(receipt.steps[0].outputSha256, receipt.steps[1].outputSha256)
  const expected = {testedTree, revision,
    requiredStepIds: ['fixture-producer', 'fixture-consumer', 'tooling-selftests', 'ui-gate-model', 'catalog-final'],
    nugetSetupInputs: {'Directory.Packages.props': digest(centralPins),
      'NuGet.Config': digest('<configuration><packageSources><clear /></packageSources></configuration>\n'),
      'global.json': digest('{"sdk":{"version":"11.0.100"}}\n')}}
  assert.doesNotThrow(() => assertPhase4ExecutionReceipt(receipt, expected))
  assert.equal(receipt.nugetSetup.outputSha256, receipt.nugetSetup.successorInputSha256)
  assert.equal(receipt.nugetSetup.consumedBy, 'fixture-producer')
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
  const produced = worker.execute({id: 'fixture-react-producer', executable: process.execPath,
    args: ['fixture-produce.mjs', '--outDir', resolve(root, 'projections/react/ui/hlp.ui.accordion/dist')]})
  assert.equal(produced.status, 0, produced.stdout + produced.stderr)
  const consumed = worker.execute({id: 'fixture-react-reader', executable: process.execPath, args: ['-e',
    "const f=require('fs');if(f.readFileSync('/previous/tree/projections/react/ui/hlp.ui.accordion/dist/index.d.ts','utf8')!=='export declare const value = 42;\\n')throw Error('declaration differs');if(f.readFileSync('/workspace/projections/react/ui/hlp.ui.accordion/src/index.ts','utf8')!=='export const value = 42;\\n')throw Error('source differs');process.stdout.write('sealed declaration verified\\n')"]})
  assert.equal(consumed.status, 0, consumed.stdout + consumed.stderr)
  assert.equal(consumed.stdout, 'sealed declaration verified\n')
  assert.equal(readFileSync(input, 'utf8'), 'export const value = 42;\n')
  assert.equal(existsSync(resolve(root, 'projections/react/ui/hlp.ui.accordion/dist')), false)
  t.diagnostic(JSON.stringify({kind: 'benign-react-output-conformance', ...worker.receipt()}))
})


async function consumerScratchWorker(t) {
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
  git('add', '.')
  git('-c', 'core.hooksPath=', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'fixed consumer source')
  const worker = createPhase4ExecutionBoundary({repositoryRoot: root, sourceRoot: source,
    revision: execFileSync('git', ['rev-parse', 'HEAD'], {cwd: source, encoding: 'utf8'}).trim(),
    inventory: {files: [], testedTree: git('write-tree')}, env: feedCacheEnvironment()})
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
