import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, dirname, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'

const checker = resolve('tooling/check-endpoint-reference-boundary.mjs')
const project = (body = '', props = '', sdk = 'Microsoft.NET.Sdk') => `<Project Sdk="${sdk}"><PropertyGroup><TargetFramework>net11.0</TargetFramework>${props}</PropertyGroup><ItemGroup>${body}</ItemGroup></Project>`
const engine = project('', '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>')
const endpoint = project('', '<PackageId>Example.Endpoints</PackageId>')
const adapter = body => project(body, '<PackageId>Harborline.UIAdapters.Blazor</PackageId>')
const browser = body => project(body, '', 'Microsoft.NET.Sdk.BlazorWebAssembly')
const pkg = name => `<PackageReference Include="${name}" Version="1.0.0" />`
const ref = name => `<ProjectReference Include="${name}" />`

function run(t, files, assets = {}) {
  const root = mkdtempSync(join(tmpdir(), 'endpoint-boundary-'))
  t.after(() => rmSync(root, {recursive: true, force: true}))
  const put = (name, value) => { const path = join(root, name); mkdirSync(dirname(path), {recursive: true}); writeFileSync(path, value) }
  const authority = (moduleId, key, id, manifest) => JSON.stringify({moduleId, module: {projections: {[key]: {artifact: {type: 'nuget', id, manifest}}}}})
  files = {
    'FixtureRules.csproj': project('', '<PackageId>Harborline.Foundation.RuleEngine</PackageId>'),
    'FixtureWorkflow.csproj': project('', '<PackageId>Harborline.Blocks.Workflow.Interpreter</PackageId>'),
    'catalog/modules/hlp.foundation.rule-runtime.json': authority('hlp.foundation.rule-runtime', 'dotnet-integrity', 'Harborline.Foundation.RuleEngine', 'FixtureRules.csproj'),
    'catalog/modules/hlp.blocks.workflow-interpreter.json': authority('hlp.blocks.workflow-interpreter', 'dotnet', 'Harborline.Blocks.Workflow.Interpreter', 'FixtureWorkflow.csproj'),
    ...files,
  }
  const props = files['Directory.Build.props'] ?? '<Project></Project>'
  files['Directory.Build.props'] = props.replace('<Project>', '<Project><PropertyGroup><MSBuildProjectExtensionsPath>$(MSBuildThisFileDirectory)obj/$(MSBuildProjectName)/</MSBuildProjectExtensionsPath></PropertyGroup>')
  for (const [name, text] of Object.entries(files)) put(name, text)
  if (files['Engine.csproj']) put('catalog/modules/hlp.foundation.forms-engine.json', JSON.stringify({moduleId: 'hlp.foundation.forms-engine', module: {projections: {dotnet: {artifact: {type: 'nuget', id: 'Harborline.Foundation.Forms.Engine', manifest: 'Engine.csproj'}}}}}))
  for (const name of Object.keys(files).filter(name => name.endsWith('.csproj'))) {
    if ((t.name === 'a missing empty dependency graph is unexamined' || t.name === 'missing package graph is unexamined and cannot pass') && name === 'Engine.csproj') continue
    const file = join(root, name)
    const graphFile = join(root, 'fixture-graph.json')
    const graph = spawnSync('dotnet', ['msbuild', file, '-nologo', '-t:GenerateRestoreGraphFile', '-p:Configuration=Release', `-p:RestoreGraphOutputPath=${graphFile}`, '-v:quiet'], {cwd: root, encoding: 'utf8'})
    const spec = graph.status === 0 ? JSON.parse(readFileSync(graphFile, 'utf8')).projects[file] : null
    const {__logs: logs = [], __dependencies, __centralPackageVersions, __restore, ...entries} = assets[name] ?? {}
    const framework = {...(spec?.frameworks?.['net11.0'] ?? {dependencies: {}}), ...(__dependencies ? {dependencies: __dependencies} : {}), ...(__centralPackageVersions ? {centralPackageVersions: __centralPackageVersions} : {})}
    const projectName = name.split('/').pop().replace(/\.csproj$/, '')
    put(`obj/${projectName}/project.assets.json`, JSON.stringify({version: 3, logs, targets: {'net11.0': entries}, project: {...(spec ?? {}), restore: {...(spec?.restore ?? {}), projectPath: file, ...(__restore ?? {})}, frameworks: {'net11.0': framework}}}))
  }
  const r = spawnSync(process.execPath, [checker, '--root', root], {encoding: 'utf8', maxBuffer: 8 * 1024 * 1024})
  if (process.env.T1249_RECEIPT_DIR) {
    const name = t.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase().replace(/-$/, '')
    mkdirSync(process.env.T1249_RECEIPT_DIR, {recursive: true})
    writeFileSync(join(process.env.T1249_RECEIPT_DIR, `${name}.stdout.json`), r.stdout)
    writeFileSync(join(process.env.T1249_RECEIPT_DIR, `${name}.stderr.txt`), r.stderr)
    writeFileSync(join(process.env.T1249_RECEIPT_DIR, `${name}.status.txt`), `${r.status}\n`)
  }
  assert.ok(r.stdout, r.stderr)
  return {status: r.status, output: JSON.parse(r.stdout)}
}
const entry = (o, name, kind) => o.roots.find(x => x.path === name && x.kind === kind)

test('discovers future browser from evaluated imported package reference', t => {
  const r = run(t, {'Engine.csproj': engine, 'Future.csproj': project('', '<OutputType>Exe</OutputType>'), 'Directory.Build.props': `<Project><ItemGroup Condition="'$(MSBuildProjectName)' == 'Future'">${pkg('Microsoft.AspNetCore.Components.WebAssembly')}</ItemGroup></Project>`}, {'Future.csproj': {'Microsoft.AspNetCore.Components.WebAssembly/1.0.0': {type: 'package'}}})
  assert.equal(entry(r.output, 'Future.csproj', 'browser-wasm')?.production, true)
  assert.equal(r.output.productionBrowserApplicationCount, 1)
})

test('nonproduction gallery is checked and refused for endpoint package', t => {
  const r = run(t, {'Engine.csproj': engine, 'gallery/Gallery.csproj': browser(pkg('Example.Endpoints'))})
  assert.equal(entry(r.output, 'gallery/Gallery.csproj', 'browser-wasm')?.production, false)
  assert.equal(r.output.productionBrowserApplicationCount, 0)
  assert.deepEqual(r.output.violations[0].path, ['gallery/Gallery.csproj', 'Example.Endpoints'])
})

test('engine direct project reference is refused', t => {
  const r = run(t, {'Engine.csproj': project(ref('Endpoint.csproj'), '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'Endpoint.csproj': endpoint})
  assert.deepEqual(r.output.violations[0].path, ['Engine.csproj', 'Endpoint.csproj'])
})

test('adapter transitive project and package paths are refused', t => {
  const r = run(t, {'Engine.csproj': engine, 'Adapter.csproj': adapter(ref('Middle.csproj') + pkg('Example.Middle')), 'Middle.csproj': project(ref('Endpoint.csproj')), 'Endpoint.csproj': endpoint}, {'Adapter.csproj': {'Example.Middle/1.0.0': {type: 'package', dependencies: {'Example.Endpoints': '1.0.0'}}, 'Example.Endpoints/1.0.0': {type: 'package'}}})
  assert.equal(entry(r.output, 'Adapter.csproj', 'browser-adapter')?.production, false)
  assert.ok(r.output.violations.some(v => JSON.stringify(v.path) === JSON.stringify(['Adapter.csproj', 'Middle.csproj', 'Endpoint.csproj'])))
  assert.ok(r.output.violations.some(v => JSON.stringify(v.path) === JSON.stringify(['Adapter.csproj', 'Example.Middle', 'Example.Endpoints'])))
})

test('adapter direct endpoint reference is refused', t => {
  const r = run(t, {'Engine.csproj': engine, 'Adapter.csproj': adapter(pkg('Example.Endpoints'))})
  assert.ok(r.output.violations.some(v => v.root === 'Adapter.csproj' && v.dependency === 'Example.Endpoints'))
})

test('server composition and ordinary browser component references are allowed', t => {
  const r = run(t, {'Engine.csproj': engine, 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter(ref('Library.csproj')), 'Library.csproj': project('<FrameworkReference Include="Microsoft.AspNetCore.App" />'), 'Server.csproj': project(pkg('Example.Endpoints'), '', 'Microsoft.NET.Sdk.Web')})
  assert.equal(r.status, 0)
  assert.deepEqual(r.output.violations, [])
  assert.equal(r.output.roots.some(x => x.path === 'Server.csproj'), false)
})

test('missing package graph is unexamined and cannot pass', t => {
  const r = run(t, {'Engine.csproj': project(pkg('Example.Ordinary'), '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>')})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj'))
})

test('cyclic project and package graphs terminate without hiding endpoints', t => {
  const r = run(t, {'Engine.csproj': project(ref('Middle.csproj') + pkg('Example.A'), '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'Middle.csproj': project(ref('Engine.csproj'))}, {'Engine.csproj': {'Example.A/1.0.0': {type: 'package', dependencies: {'Example.B': '1.0.0'}}, 'Example.B/1.0.0': {type: 'package', dependencies: {'Example.A': '1.0.0', 'Example.Endpoints': '1.0.0'}}, 'Example.Endpoints/1.0.0': {type: 'package'}}})
  assert.ok(r.output.violations.some(v => v.dependency === 'Example.Endpoints'))
})


test('failed restore assets never establish a checked graph', t => {
  const r = run(t, {'Engine.csproj': project(pkg('Example.Ordinary'), '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')}, {'Engine.csproj': {'Example.Ordinary/1.0.0': {type: 'package'}, __logs: [{level: 'Error', code: 'NU1301'}]}})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj' && x.reasons.some(s => s.includes('restore errors'))))
})

test('catalogue-backed Rules and Workflow engines are checked without treating all runtime packages as engines', t => {
  const record = (moduleId, key, id, manifest) => JSON.stringify({moduleId, module: {moduleKind: 'runtime', projections: {[key]: {artifact: {type: 'nuget', id, manifest}}}}})
  const r = run(t, {
    'Engine.csproj': engine,
    'Rules.csproj': project(ref('Endpoint.csproj'), '<PackageId>Harborline.Foundation.RuleEngine</PackageId>'),
    'Workflow.csproj': project('', '<PackageId>Harborline.Blocks.Workflow.Interpreter</PackageId>'),
    'NotEngine.csproj': project('', '<PackageId>Harborline.Contracts</PackageId>'),
    'Endpoint.csproj': endpoint,
    'catalog/modules/hlp.foundation.rule-runtime.json': record('hlp.foundation.rule-runtime', 'dotnet-integrity', 'Harborline.Foundation.RuleEngine', 'Rules.csproj'),
    'catalog/modules/hlp.blocks.workflow-interpreter.json': record('hlp.blocks.workflow-interpreter', 'dotnet', 'Harborline.Blocks.Workflow.Interpreter', 'Workflow.csproj'),
    'catalog/modules/hlp.contracts.identities.json': record('hlp.contracts.identities', 'dotnet', 'Harborline.Contracts', 'NotEngine.csproj'),
  })
  assert.ok(entry(r.output, 'Rules.csproj', 'engine')?.production)
  assert.ok(entry(r.output, 'Workflow.csproj', 'engine')?.production)
  assert.ok(r.output.violations.some(v => v.root === 'Rules.csproj' && v.dependency === 'Example.Endpoints'))
  assert.equal(r.output.roots.some(x => x.path === 'NotEngine.csproj'), false)
})

test('Release-only engine project references are checked', t => {
  const r = run(t, {'Engine.csproj': project(`<ProjectReference Include="Endpoint.csproj" Condition="'$(Configuration)' == 'Release'" />`, '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'Endpoint.csproj': endpoint})
  assert.ok(r.output.violations.some(v => JSON.stringify(v.path) === JSON.stringify(['Engine.csproj', 'Endpoint.csproj'])))
})

test('a missing empty dependency graph is unexamined', t => {
  const r = run(t, {'Engine.csproj': engine, 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj' && x.reasons.some(s => s.includes('project.assets.json is missing'))))
})

test('a newer assets file with a stale requested package version is unexamined', t => {
  const r = run(t, {'Engine.csproj': project('<PackageReference Include="Example.Middle" Version="2.0.0" />', '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')}, {'Engine.csproj': {'Example.Middle/1.0.0': {type: 'package'}, __dependencies: {'Example.Middle': {target: 'Package', version: '[1.0.0, )'}}}})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj'))
})


test('central NuGet ranges accept matching restore specifications', t => {
  const r = run(t, {'Directory.Packages.props': '<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup><ItemGroup><PackageVersion Include="Example.Middle" Version="[1.0.0, 3.0.0)" /></ItemGroup></Project>', 'Engine.csproj': project('<PackageReference Include="Example.Middle" />', '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')}, {'Engine.csproj': {'Example.Middle/2.0.0': {type: 'package'}}})
  assert.equal(r.status, 0, JSON.stringify(r.output.unexamined))
})

test('changed central NuGet version makes a restored graph unexamined', t => {
  const r = run(t, {'Directory.Packages.props': '<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally></PropertyGroup><ItemGroup><PackageVersion Include="Example.Middle" Version="2.0.0" /></ItemGroup></Project>', 'Engine.csproj': project('<PackageReference Include="Example.Middle" />', '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')}, {'Engine.csproj': {'Example.Middle/1.0.0': {type: 'package'}, __centralPackageVersions: {'Example.Middle': '1.0.0'}}})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj' && x.reasons.some(s => s.includes('project specification'))))
})


test('changed central transitive pinning makes a restored graph unexamined', t => {
  const r = run(t, {'Directory.Packages.props': '<Project><PropertyGroup><ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally><CentralPackageTransitivePinningEnabled>true</CentralPackageTransitivePinningEnabled></PropertyGroup><ItemGroup><PackageVersion Include="Example.Middle" Version="1.0.0"/><PackageVersion Include="Example.Transitive" Version="2.0.0"/></ItemGroup></Project>', 'Engine.csproj': project('<PackageReference Include="Example.Middle" />', '<PackageId>Harborline.Foundation.Forms.Engine</PackageId>'), 'gallery/Gallery.csproj': browser(''), 'Adapter.csproj': adapter('')}, {'Engine.csproj': {'Example.Middle/1.0.0': {type: 'package', dependencies: {'Example.Transitive': '1.0.0'}}, 'Example.Transitive/1.0.0': {type: 'package'}, __restore: {CentralPackageTransitivePinningEnabled: false}}})
  assert.equal(r.status, 1)
  assert.ok(r.output.unexamined.some(x => x.root === 'Engine.csproj'))
})
