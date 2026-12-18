#!/usr/bin/env node
// T-1249 / ADR-0189. Discovery uses evaluated MSBuild properties and PackageReference items,
// including imported items, for every .csproj; failures are reported as unexamined discovery.
// The Forms Engine root is bound to its maintained module catalogue manifest and package ID.
// For each root, traverse evaluated ProjectReference items and the package edges in each project's
// restored project.assets.json, per target framework. Missing, stale, mismatched or incomplete
// assets are unexamined, never a pass. No restore or build is performed by this checker.
import {spawnSync} from 'node:child_process'
import {existsSync, readdirSync, readFileSync, mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve, relative, join, isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'

const args = process.argv.slice(2)
if (args.length && (args.length !== 2 || args[0] !== '--root')) throw new Error('Usage: node tooling/check-endpoint-reference-boundary.mjs [--root directory]')
const root = resolve(args[1] ?? resolve(fileURLToPath(new URL('..', import.meta.url))))
const label = file => relative(root, file).split('\\').join('/') || '.'
const endpoint = id => /(?:^|\.)endpoints$/i.test(id)
const normalize = id => id.toLowerCase()
const roots = [], violations = [], unexamined = [], evaluations = new Map(), discovered = new Map()
function files(dir, extension) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, {withFileTypes: true}).flatMap(e => {
    if (e.isDirectory()) return ['.git', 'node_modules', 'bin', 'obj', '.packages', 'evidence'].includes(e.name) ? [] : files(join(dir, e.name), extension)
    return e.isFile() && e.name.endsWith(extension) ? [join(dir, e.name)] : []
  })
}
function evaluate(file, tfm) {
  const key = `${file}|${tfm ?? ''}`
  if (evaluations.has(key)) return evaluations.get(key)
  const cmd = ['msbuild', file, '-nologo', '-getProperty:PackageId,TargetFramework,TargetFrameworks,UsingMicrosoftNETSdkWebAssembly,IsTestProject,OutputType,ProjectAssetsFile,MSBuildAllProjects', '-getItem:ProjectReference,PackageReference', '-p:Configuration=Release']
  if (tfm) cmd.push(`-p:TargetFramework=${tfm}`)
  const run = spawnSync('dotnet', cmd, {cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024})
  if (run.status !== 0) throw new Error(`MSBuild evaluation failed for ${label(file)}: ${(run.stderr || run.stdout).trim().slice(0, 500)}`)
  const result = JSON.parse(run.stdout)
  evaluations.set(key, result)
  return result
}
function variants(file) {
  const base = evaluate(file)
  const tfms = (base.Properties.TargetFrameworks || '').split(';').filter(Boolean)
  return tfms.length ? tfms.map(tfm => evaluate(file, tfm)) : [base]
}
const projects = files(root, '.csproj').sort()
for (const file of projects) {
  try { discovered.set(file, variants(file)) } catch (error) { unexamined.push({root: label(file), kind: 'discovery', production: null, reasons: [error.message]}) }
}
function add(file, kind, production) {
  if (!roots.some(x => x.file === file && x.kind === kind)) roots.push({file, kind, production})
}
const engineAuthorities = [
  ['hlp.foundation.forms-engine', 'dotnet', 'Harborline.Foundation.Forms.Engine'],
  ['hlp.foundation.rule-runtime', 'dotnet-integrity', 'Harborline.Foundation.RuleEngine'],
  ['hlp.blocks.workflow-interpreter', 'dotnet', 'Harborline.Blocks.Workflow.Interpreter'],
]
for (const [moduleId, projection, packageId] of engineAuthorities) {
  const catalogue = join(root, `catalog/modules/${moduleId}.json`)
  try {
    const c = JSON.parse(readFileSync(catalogue, 'utf8'))
    const a = c.module.projections[projection].artifact
    if (c.moduleId !== moduleId || a.id !== packageId || a.type !== 'nuget' || !a.manifest) throw new Error('engine catalogue identity or manifest is missing')
    const file = resolve(root, a.manifest)
    const data = discovered.get(file)
    if (!data || data.some(v => v.Properties.PackageId !== a.id)) throw new Error('engine project could not be evaluated or does not match catalogue identity')
    add(file, 'engine', true)
  } catch (error) { unexamined.push({root: label(catalogue), kind: 'engine', production: true, reasons: [error.message]}) }
}
let adapterFound = false
for (const [file, data] of discovered) {
  const path = label(file)
  const nonproduction = /^(?:gallery|tests|experiments|samples)\//i.test(path) || /(?:^|\/)[^/]*\.tests?(?:\/|\.csproj$)/i.test(path) || data.some(x => x.Properties.IsTestProject === 'true')
  if (data.some(x => x.Properties.UsingMicrosoftNETSdkWebAssembly === 'true' || (x.Items.PackageReference ?? []).some(p => normalize(p.Identity) === 'microsoft.aspnetcore.components.webassembly'))) add(file, 'browser-wasm', !nonproduction)
  if (data.some(x => x.Properties.PackageId === 'Harborline.UIAdapters.Blazor')) { adapterFound = true; add(file, 'browser-adapter', false) }
}
if (!adapterFound) unexamined.push({root: 'Harborline.UIAdapters.Blazor', kind: 'browser-adapter', production: false, reasons: ['adapter project not found or not evaluated']})
const packageId = key => key.slice(0, key.lastIndexOf('/'))
for (const r of roots) {
  const name = label(r.file), reasons = new Set(), seen = new Set(), reported = new Set()
  let graph
  const temp = mkdtempSync(join(tmpdir(), 't1249-restore-graph-'))
  try {
    const output = join(temp, 'graph.json')
    const run = spawnSync('dotnet', ['msbuild', r.file, '-nologo', '-t:GenerateRestoreGraphFile', '-p:Configuration=Release', `-p:RestoreGraphOutputPath=${output}`, '-v:quiet'], {cwd: root, encoding: 'utf8'})
    if (run.status !== 0) throw new Error(`restore graph generation failed: ${(run.stderr || run.stdout).trim().slice(0, 500)}`)
    graph = JSON.parse(readFileSync(output, 'utf8')).projects
  } catch (error) { reasons.add(error.message) } finally { rmSync(temp, {recursive: true, force: true}) }
  const normalizeSpecs = (items, versionField) => Object.fromEntries(Object.entries(items ?? {}).map(([id, value]) => [id.toLowerCase(), String(versionField ? value?.version ?? '' : value).replace(/\s+/g, '').toLowerCase()]).sort(([a], [b]) => a.localeCompare(b)))
  function violation(dependency, path) {
    const key = JSON.stringify(path)
    if (!reported.has(key)) { reported.add(key); violations.push({root: name, kind: r.kind, production: r.production, dependency, path}) }
  }
  function packages(file, result, path) {
    const direct = (result.Items.PackageReference ?? []).map(x => x.Identity)
    for (const id of direct) if (endpoint(id)) violation(id, [...path, id])
    const fileName = result.Properties.ProjectAssetsFile
    let assets
    try {
      if (!fileName || !existsSync(fileName)) throw new Error('resolved project.assets.json is missing')
      assets = JSON.parse(readFileSync(fileName, 'utf8'))
      if ((assets.logs ?? []).some(x => String(x.level).toLowerCase() === 'error')) throw new Error('assets contain restore errors')
      if (resolve(assets.project?.restore?.projectPath ?? '') !== file) throw new Error('assets project path does not match evaluated project')
    } catch (error) { reasons.add(`${label(file)}: ${error.message}`); return }
    const tfm = result.Properties.TargetFramework
    const wanted = graph?.[file]?.frameworks?.[tfm]
    const restored = assets.project?.frameworks?.[tfm]
    if (!wanted || !restored) reasons.add(`${label(file)}: restore graph specification missing for ${tfm}`)
    for (const [key, versionField] of [['dependencies', true], ['centralPackageVersions', false]]) {
      if (wanted && restored && JSON.stringify(normalizeSpecs(wanted[key], versionField)) !== JSON.stringify(normalizeSpecs(restored[key], versionField))) {
        reasons.add(`${label(file)}: restored ${key} do not match evaluated restore graph for ${tfm}`)
      }
    }
    const targets = Object.entries(assets.targets ?? {}).filter(([key]) => key.toLowerCase() === tfm.toLowerCase() || key.toLowerCase().startsWith(`${tfm.toLowerCase()}/`))
    if (!targets.length) { reasons.add(`${label(file)}: assets missing target ${tfm}`); return }
    for (const [targetName, entries] of targets) {
      const byName = new Map()
      for (const [key, value] of Object.entries(entries)) {
        const id = packageId(key), normalized = normalize(id)
        if (byName.has(normalized)) { reasons.add(`${label(file)}: ambiguous package ${id} in ${targetName}`); continue }
        byName.set(normalized, {id, value})
      }
      const seenPackages = new Set()
      function walk(id, chain) {
        const key = normalize(id)
        if (endpoint(id)) violation(id, chain)
        if (seenPackages.has(key)) return
        seenPackages.add(key)
        const entry = byName.get(key)
        if (!entry) { reasons.add(`${label(file)}: package ${id} missing from target ${targetName}`); return }
        for (const child of Object.keys(entry.value.dependencies ?? {})) walk(child, [...chain, child])
      }
      for (const id of direct) walk(id, [...path, id])
    }
  }
  function visit(file, path) {
    if (seen.has(file)) return
    seen.add(file)
    if (!existsSync(file)) { reasons.add(`missing project ${label(file)}`); return }
    let data
    try { data = discovered.get(file) ?? variants(file) } catch (error) { reasons.add(error.message); return }
    for (const result of data) {
      if (path.length > 1 && endpoint(result.Properties.PackageId || '')) violation(result.Properties.PackageId, path)
      packages(file, result, path)
      for (const item of result.Items.ProjectReference ?? []) {
        if (!item.FullPath || !isAbsolute(item.FullPath)) { reasons.add(`${label(file)}: unresolved project reference ${item.Identity}`); continue }
        visit(item.FullPath, [...path, label(item.FullPath)])
      }
    }
  }
  visit(r.file, [name])
  if (reasons.size) unexamined.push({root: name, kind: r.kind, production: r.production, reasons: [...reasons]})
}
const endpointPackages = [...discovered].filter(([, data]) => data.some(v => endpoint(v.Properties.PackageId || ''))).map(([file]) => label(file))
const productionBrowserApplicationCount = roots.filter(r => r.kind === 'browser-wasm' && r.production && discovered.get(r.file).some(v => v.Properties.OutputType === 'Exe' || v.Properties.OutputType === 'WinExe')).length
const discoveryComplete = !unexamined.some(x => x.kind === 'discovery')
const output = {roots: roots.map(r => ({path: label(r.file), kind: r.kind, production: r.production})), productionBrowserApplicationCount, endpointPackageCount: endpointPackages.length, discoveryComplete, engineInventoryScope: 'Catalogue-authorized Forms Engine, Rules Runtime and Workflow Interpreter; other engine roots have not been exhaustively classified.', endpointPackages, violations, unexamined}
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
if (!roots.some(r => r.kind === 'engine') || !roots.some(r => r.kind === 'browser-wasm') || !adapterFound || violations.length || unexamined.length) process.exitCode = 1
