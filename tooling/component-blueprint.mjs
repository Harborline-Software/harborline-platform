#!/usr/bin/env node
// T-1317: the component Blueprint page. Each piloted UI module authors one small file,
// specs/modules/ui/<module>/blueprint.json, holding only what no spec records (the anatomy parts and
// their selectors, what to measure, which specimens to draw, keyboard prose, edge cases). Everything
// else on the page is generated here from the specs that already exist: interface.yaml (contract,
// cases), quality.yaml and the quality fixture (behaviour rules), the conformance fixture (acceptance
// meanings), the gallery scenario catalog (states, usage markup), the module catalog (owner,
// dependencies), the design-review record (status), and the projection sources (props and parameters).
// The output is one JSON per module that gallery/blueprint/blueprint.js renders in both galleries.
//
// Usage: node tooling/component-blueprint.mjs [<platform-root>] [--out <dir>]
import {execFileSync} from 'node:child_process'
import {existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync} from 'node:fs'
import {basename, extname, resolve} from 'node:path'

import {loadRecord, referenceRevision, referenceSurface, reviewVerdict} from './gates/design-review.mjs'

const MEMBERS = new Set(['schemaVersion', 'moduleId', 'name', 'anatomy', 'apiTypes', 'parts', 'measure', 'specimens', 'screens', 'keyboard', 'usage'])
const SPECIMEN_GROUPS = ['states', 'variants', 'containers']
// What gallery/blueprint/blueprint.js knows how to measure: a box size, the gap from one part to the
// next along an axis, or a computed style that resolves to pixels.
const PROPERTY = /^(?:height|width|distance-(?:block|inline)|padding-(?:block|inline)-(?:start|end)|padding-(?:top|right|bottom|left)|border-(?:top|right|bottom|left)-width|border-(?:top|bottom)-(?:left|right)-radius|font-size|line-height|(?:column-|row-)?gap|min-(?:height|width))$/

const readJson = (root, path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'))

export function blueprintErrors(blueprint, {moduleId, scenarioIds, qualityCaseIds = []}) {
  const errors = []
  if (!blueprint || typeof blueprint !== 'object') return ['blueprint must be an object']
  for (const key of Object.keys(blueprint)) if (!MEMBERS.has(key)) errors.push(`unknown member ${key}`)
  if (blueprint.schemaVersion !== 1) errors.push('schemaVersion must be 1')
  if (blueprint.moduleId !== moduleId) errors.push(`moduleId ${blueprint.moduleId} does not match its folder ${moduleId}`)
  if (typeof blueprint.name !== 'string' || !blueprint.name) errors.push('name must be a nonblank string')
  if (!(blueprint.anatomy?.width > 0)) errors.push('anatomy.width must be a positive pixel width')
  const parts = Array.isArray(blueprint.parts) ? blueprint.parts : []
  if (parts.length === 0) errors.push('parts must list at least one part')
  const partIds = new Set()
  for (const part of parts) {
    if (!part || typeof part !== 'object' || Array.isArray(part)) { errors.push('part must be an object'); continue }
    if (typeof part.id !== 'string' || !part.id.trim()) errors.push('part id must be a nonblank string')
    if (partIds.has(part.id)) errors.push(`part id ${part.id} is duplicated`)
    partIds.add(part.id)
    for (const field of ['selector', 'name', 'react', 'blazor', 'note']) {
      if (typeof part[field] !== 'string' || !part[field]) errors.push(`part ${part.id} needs a ${field}`)
    }
  }
  const measureIds = new Set()
  if (!Array.isArray(blueprint.measure)) errors.push('measure must be an array')
  for (const measure of Array.isArray(blueprint.measure) ? blueprint.measure : []) {
    if (!measure || typeof measure !== 'object' || Array.isArray(measure)) { errors.push('measure must be an object'); continue }
    if (typeof measure.id !== 'string' || !measure.id.trim()) errors.push('measure id must be a nonblank string')
    if (measureIds.has(measure.id)) errors.push(`measure id ${measure.id} is duplicated`)
    measureIds.add(measure.id)
    if (!partIds.has(measure.part)) errors.push(`measure ${measure.id} names unknown part ${measure.part}`)
    if (measure.to !== undefined && !partIds.has(measure.to)) errors.push(`measure ${measure.id} names unknown part ${measure.to}`)
    if (!PROPERTY.test(measure.property ?? '')) errors.push(`measure ${measure.id} has unsupported property ${measure.property}`)
    else if (measure.property.startsWith('distance-') && measure.to === undefined) errors.push(`measure ${measure.id} needs a "to" part`)
    if (typeof measure.label !== 'string' || !measure.label) errors.push(`measure ${measure.id} needs a label`)
  }
  const scenarios = new Set(scenarioIds)
  for (const group of SPECIMEN_GROUPS) {
    const seen = new Set()
    const entries = blueprint.specimens?.[group]
    if (entries !== undefined && !Array.isArray(entries)) errors.push(`specimens ${group} must be an array`)
    for (const specimen of Array.isArray(entries) ? entries : []) {
      if (!specimen || typeof specimen !== 'object' || Array.isArray(specimen)) { errors.push(`specimen ${group} must be an object`); continue }
      if (typeof specimen.id !== 'string' || !specimen.id.trim()) errors.push(`specimen ${group} id must be a nonblank string`)
      if (seen.has(specimen.id)) errors.push(`specimen ${group}/${specimen.id} is duplicated`)
      seen.add(specimen.id)
      if (specimen.scenario !== undefined && !scenarios.has(specimen.scenario)) errors.push(`specimen ${group}/${specimen.id} names unknown scenario ${specimen.scenario}`)
      if (group === 'containers' && !(Number.isFinite(specimen.width) && specimen.width > 0)) errors.push(`container ${specimen.id} needs a positive pixel width`)
      if (group !== 'containers' && typeof specimen.label !== 'string') errors.push(`specimen ${group}/${specimen.id} needs a label`)
    }
  }
  if (!scenarios.has(blueprint.usage)) errors.push(`usage names unknown scenario ${blueprint.usage}`)
  const cases = new Set(qualityCaseIds)
  for (const edge of blueprint.screens?.edges ?? []) {
    if (edge.case !== undefined && !cases.has(edge.case)) errors.push(`edge names unknown quality case ${edge.case}`)
  }
  for (const key of blueprint.keyboard ?? []) {
    if (typeof key.keys !== 'string' || typeof key.action !== 'string') errors.push('every keyboard row needs keys and an action')
  }
  return errors
}

// ---- projection sources ------------------------------------------------------------------------

const literalUnion = text => {
  const members = text.replace(/;\s*$/, '').split('|').map(member => member.trim()).filter(Boolean)
  return members.length > 0 && members.every(member => /^'[^']*'$/.test(member)) ? members.map(member => member.slice(1, -1)) : null
}

export function reactProps(sources, interfaceName) {
  const all = sources.join('\n')
  const aliases = new Map()
  for (const match of all.matchAll(/type\s+(\w+)\s*=\s*([^\n]+)/g)) aliases.set(match[1], literalUnion(match[2]))
  const body = new RegExp(`interface\\s+${interfaceName}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(all)?.[1]
  if (body === undefined) return null
  const destructured = new RegExp(`\\(\\s*\\{([^}]*)\\}\\s*:\\s*${interfaceName}\\s*\\)`).exec(all)?.[1] ?? ''
  const props = []
  for (const line of body.split('\n')) {
    const member = /^\s*(?:readonly\s+)?(\w+)(\?)?\s*:\s*(.+?)\s*;?\s*$/.exec(line)
    if (!member) continue
    const [, name, optional, type] = member
    const fallback = new RegExp(`(?:^|[,{\\s])${name}\\s*(?::\\s*[\\w$]+\\s*)?=\\s*('[^']*'|"[^"]*"|[^,\\s}]+)`).exec(destructured)?.[1] ?? null
    props.push({name, type, values: aliases.get(type) ?? literalUnion(type) ?? [], required: !optional, default: fallback})
  }
  return props
}

export function blazorParameters(componentSources, typeSources) {
  const enums = new Map()
  for (const match of typeSources.join('\n').matchAll(/enum\s+(\w+)\s*\{([\s\S]*?)\}/g)) {
    const names = match[2].split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n')
      .split(',').map(entry => entry.trim().split(/\s*=/)[0]).filter(Boolean)
    enums.set(match[1], names)
  }
  const parameters = []
  const pattern = /\[Parameter(\s*,\s*EditorRequired)?\]\s*public\s+(.+?)\s+(\w+)\s*\{\s*get;\s*set;\s*\}(?:\s*=\s*([^;]+);)?/g
  for (const match of componentSources.join('\n').matchAll(pattern)) {
    const [, editorRequired, type, name, fallback] = match
    parameters.push({name, type, values: enums.get(type.replace(/\?$/, '')) ?? [], required: Boolean(editorRequired), default: fallback?.trim() ?? null})
  }
  return parameters
}

function filesIn(directory, filter) {
  if (!existsSync(directory)) return []
  return readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    if (entry.isDirectory()) return ['__tests__', 'wwwroot', 'bin', 'obj', 'node_modules'].includes(entry.name) ? [] : filesIn(resolve(directory, entry.name), filter)
    return filter(entry.name) ? [resolve(directory, entry.name)] : []
  }).sort()
}

function api(root, moduleId, interfaceSpec, blueprint) {
  const read = path => readFileSync(path, 'utf8')
  const reactSources = filesIn(resolve(root, 'projections/react/ui', moduleId, 'src'), name => /\.tsx?$/.test(name) && !name.startsWith('test-')).map(read)
  const exports = interfaceSpec.sourceSurface?.capturedExports ?? []
  const react = [...exports.map(symbol => ({symbol, type: `${symbol}Props`, kind: 'component'})), ...(blueprint.apiTypes?.react ?? []).map(type => ({symbol: type, type, kind: 'type'}))]
    .map(({symbol, type, kind}) => ({symbol, kind, props: reactProps(reactSources, type)}))
    .filter(entry => entry.props !== null)
  const blazorDirectory = resolve(root, 'projections/blazor/ui', moduleId)
  const components = filesIn(blazorDirectory, name => name.endsWith('.razor'))
  const typeSources = filesIn(blazorDirectory, name => name.endsWith('.cs')).map(read)
  const order = symbol => {
    const index = exports.findIndex(exported => `Harborline${exported}` === symbol)
    return index < 0 ? exports.length : index
  }
  const blazor = components
    .map(path => ({symbol: basename(path, extname(path)), kind: 'component', props: blazorParameters([read(path)], typeSources)}))
    .sort((left, right) => order(left.symbol) - order(right.symbol) || left.symbol.localeCompare(right.symbol))
  return {react, blazor}
}

// ---- spec readers ------------------------------------------------------------------------------

const words = key => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()

export function describeExpected(expected) {
  return Object.entries(expected ?? {}).map(([key, value]) => {
    if (value === true) return words(key)
    if (value === false) return `not ${words(key)}`
    if (Array.isArray(value)) return `${words(key)}: ${value.join(', ')}`
    return `${words(key)}: ${typeof value === 'object' && value !== null ? JSON.stringify(value) : value}`
  }).join('; ')
}

const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function sourceBase(root) {
  try {
    const remote = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
    const match = /github\.com[:/](.+?)(?:\.git)?$/.exec(remote)
    return match ? `https://github.com/${match[1]}/blob/main/` : null
  } catch {
    return null
  }
}

export function loadBlueprint(root, moduleId) {
  const blueprint = readJson(root, `specs/modules/ui/${moduleId}/blueprint.json`)
  const catalog = readJson(root, `gallery/scenarios/${moduleId}.json`)
  const quality = existsSync(resolve(root, catalog.qualityFixture)) ? readJson(root, catalog.qualityFixture) : {}
  const qualityCaseIds = Object.entries(quality).filter(([key, value]) => key.endsWith('Cases') && Array.isArray(value)).flatMap(([, value]) => value.map(entry => entry.id))
  return {blueprint, errors: blueprintErrors(blueprint, {moduleId, scenarioIds: catalog.scenarios.map(scenario => scenario.id), qualityCaseIds})}
}

export function buildBlueprint(root, moduleId) {
  const {blueprint, errors} = loadBlueprint(root, moduleId)
  if (errors.length > 0) throw new Error(`${moduleId} blueprint.json: ${errors.join('; ')}`)
  const interfaceSpec = readJson(root, `specs/modules/ui/${moduleId}/interface.yaml`)
  const profile = readJson(root, `specs/modules/ui/${moduleId}/quality.yaml`)
  const catalog = readJson(root, `gallery/scenarios/${moduleId}.json`)
  const module = readJson(root, `catalog/modules/${moduleId}.json`).module
  const fixture = readJson(root, catalog.sourceFixture)
  const quality = readJson(root, catalog.qualityFixture)
  const qualityCases = Object.entries(quality).filter(([key, value]) => key.endsWith('Cases') && Array.isArray(value)).flatMap(([, value]) => value)
  const qualityMeaning = id => describeExpected(qualityCases.find(entry => entry.id === id)?.expected)
  const scenario = id => catalog.scenarios.find(entry => entry.id === id)

  const record = loadRecord(moduleId, resolve(root, 'docs/evidence/design-review'))
  const [status, note] = reviewVerdict({record, revision: referenceRevision(root, moduleId), surface: referenceSurface(root, moduleId)})
  const surface = api(root, moduleId, interfaceSpec, blueprint)
  const required = lane => surface[lane].filter(entry => entry.kind === 'component').flatMap(({symbol, props}) => props.filter(prop => prop.required).map(prop => ({symbol, name: prop.name, type: prop.type})))
  const specimen = entry => {
    const source = entry.scenario && scenario(entry.scenario)
    return source ? {...entry, scenarioName: source.name, blurb: source.content?.blurb ?? null, cases: source.sourceCaseIds ?? []} : entry
  }
  const usage = scenario(blueprint.usage)
  const raw = lane => usage.content.body.filter(entry => entry.control === 'raw').map(entry => entry[lane]).join('\n')
  const titles = catalog.galleryInterface.projectionTitles

  return {
    schemaVersion: 1,
    moduleId,
    sourceBase: sourceBase(root),
    // The plate stories live in a Blueprint folder under the component: <title>/Blueprint, one story per plate.
    storyPrefix: {react: `${slug(titles.react)}-blueprint--`, blazor: `${slug(titles.blazor)}-blueprint--`},
    title: {
      name: blueprint.name,
      moduleId,
      operation: interfaceSpec.semantics?.operation ?? null,
      interfaceRevision: interfaceSpec.interfaceRevision,
      owner: module.owner,
      kind: module.moduleKind,
      status: module.status,
      riskTier: profile.riskTier ?? null,
      dependencies: interfaceSpec.dependencies ?? [],
      designReview: {status, note, verdict: record?.verdict ?? null, reviewer: record?.reviewer ?? null, recordedAt: record?.recordedAt ?? null},
    },
    anatomy: blueprint.anatomy,
    parts: blueprint.parts,
    measure: blueprint.measure,
    api: surface,
    specimens: Object.fromEntries(SPECIMEN_GROUPS.map(group => [group, (blueprint.specimens?.[group] ?? []).map(specimen)])),
    screens: {
      input: blueprint.screens?.input ?? null,
      edges: (blueprint.screens?.edges ?? []).map(edge => ({...edge, meaning: edge.case ? qualityMeaning(edge.case) : null})),
      windowClasses: readJson(root, 'gallery/blueprint/window-classes.json'),
    },
    usage: {scenario: blueprint.usage, react: raw('react'), blazor: raw('blazor')},
    contract: {
      operation: interfaceSpec.semantics?.operation ?? null,
      observableOutput: interfaceSpec.semantics?.observableOutput ?? null,
      invariants: interfaceSpec.invariants ?? [],
      errors: interfaceSpec.errors ?? [],
      compatibility: interfaceSpec.compatibility ?? null,
      required: {react: required('react'), blazor: required('blazor')},
    },
    behaviour: {
      keyboard: blueprint.keyboard ?? [],
      keyboardNote: (blueprint.keyboard ?? []).length === 0 ? profile.gates?.assertFocusQuality?.rationale ?? null : null,
      rules: Object.entries(profile.dimensions ?? {}).map(([dimension, value]) => ({
        dimension,
        disposition: value.disposition,
        rationale: value.rationale ?? null,
        cases: (value.caseIds ?? []).map(id => ({id, meaning: qualityMeaning(id)})),
      })),
      gates: Object.entries(profile.gates ?? {}).map(([gate, value]) => ({gate, disposition: value.disposition, rationale: value.rationale ?? null})),
    },
    acceptance: {
      interface: (interfaceSpec.cases ?? []).map(({id}) => ({id, meaning: describeExpected(fixture.cases?.find(entry => entry.id === id)?.expected), source: catalog.sourceFixture})),
      quality: qualityCases.map(entry => ({id: entry.id, meaning: describeExpected(entry.expected), source: catalog.qualityFixture})),
    },
  }
}

export function blueprintModules(root) {
  return readdirSync(resolve(root, 'specs/modules/ui')).filter(id => existsSync(resolve(root, 'specs/modules/ui', id, 'blueprint.json'))).sort()
}

export function writeBlueprints(root, outDirectory = resolve(root, 'gallery/blueprint/generated')) {
  mkdirSync(outDirectory, {recursive: true})
  const modules = blueprintModules(root)
  for (const moduleId of modules) writeFileSync(resolve(outDirectory, `${moduleId}.json`), `${JSON.stringify(buildBlueprint(root, moduleId), null, 2)}\n`)
  return modules
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  const outIndex = argv.indexOf('--out')
  const root = resolve(argv.find((argument, index) => !argument.startsWith('--') && (outIndex < 0 || index !== outIndex + 1)) ?? `${import.meta.dirname}/..`)
  const written = writeBlueprints(root, outIndex >= 0 ? resolve(argv[outIndex + 1]) : undefined)
  process.stdout.write(`component blueprints: ${written.join(', ')}\n`)
}
