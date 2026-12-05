import assert from 'node:assert/strict'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {referenceSurface} from '../gates/design-review.mjs'
import {readdirSync, existsSync, mkdtempSync, mkdirSync, rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {resolve} from 'node:path'
import test from 'node:test'

import {blazorParameters, blueprintErrors, buildBlueprint, describeExpected, loadBlueprint, reactProps} from '../component-blueprint.mjs'

// Oracles: literal sources written here, literal values read off the conformance fixtures
// (conformance/hlp.ui.card/fixtures.yaml card.defaults, conformance/hlp.ui.chart interface errors),
// the Scheduler interface's error codes and view values, and the authored blueprint.json files. Nothing is read back from the generator's own output.
const root = resolve(import.meta.dirname, '../..')

const valid = () => ({
  schemaVersion: 1,
  moduleId: 'hlp.ui.example',
  name: 'Example',
  anatomy: {width: 320},
  parts: [
    {id: 'root', name: 'Root', selector: '.x', react: 'Example', blazor: 'HarborlineExample', note: 'The surface.'},
    {id: 'body', name: 'Body', selector: '.x__body', react: 'children', blazor: 'ChildContent', note: 'Caller content.'},
  ],
  measure: [
    {id: 'root-radius', label: 'Corner radius', part: 'root', property: 'border-top-left-radius'},
    {id: 'body-gap', label: 'Root to body', part: 'root', to: 'body', property: 'distance-block'},
  ],
  specimens: {
    states: [{id: 'default', label: 'Default', scenario: 'example.defaults'}],
    variants: [{id: 'flat', label: 'Flat'}],
    containers: [{id: 'sm', width: 320}, {id: 'md', width: 480}, {id: 'lg', width: 720}],
  },
  usage: 'example.defaults',
})
const context = {moduleId: 'hlp.ui.example', scenarioIds: ['example.defaults'], qualityCaseIds: []}

test('a well-formed blueprint has no errors', () => {
  assert.deepEqual(blueprintErrors(valid(), context), [])
})

test('the blueprint schema refuses each malformed shape by name', () => {
  const cases = [
    [b => { b.schemaVersion = 2 }, 'schemaVersion must be 1'],
    [b => { b.moduleId = 'hlp.ui.other' }, 'moduleId hlp.ui.other does not match its folder hlp.ui.example'],
    [b => { b.parts = [] }, 'parts must list at least one part'],
    [b => { b.parts[1].id = 'root' }, 'part id root is duplicated'],
    [b => { delete b.parts[0].selector }, 'part root needs a selector'],
    [b => { b.measure[0].part = 'ghost' }, 'measure root-radius names unknown part ghost'],
    [b => { b.measure[1].to = 'ghost' }, 'measure body-gap names unknown part ghost'],
    [b => { b.measure[0].property = 'colour' }, 'measure root-radius has unsupported property colour'],
    [b => { b.measure[1].id = 'root-radius' }, 'measure id root-radius is duplicated'],
    [b => { b.specimens.states[0].scenario = 'example.ghost' }, 'specimen states/default names unknown scenario example.ghost'],
    [b => { b.specimens.containers[0].width = 'wide' }, 'container sm needs a positive pixel width'],
    [b => { b.usage = 'example.ghost' }, 'usage names unknown scenario example.ghost'],
    [b => { b.extra = true }, 'unknown member extra'],
  ]
  for (const [mutate, message] of cases) {
    const blueprint = valid()
    mutate(blueprint)
    assert.ok(blueprintErrors(blueprint, context).includes(message), `expected "${message}", got ${JSON.stringify(blueprintErrors(blueprint, context))}`)
  }
})

test('React props are read from the props interface, its type aliases and the destructured defaults', () => {
  const source = `export type Tone = 'calm' | 'loud'
export interface FooProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: Tone
  readonly label: string
  count?: number
}
export function Foo({ tone = 'calm', label, count = 3, ...rest }: FooProps) { return null }`
  assert.deepEqual(reactProps([source], 'FooProps'), [
    {name: 'tone', type: 'Tone', values: ['calm', 'loud'], required: false, default: "'calm'"},
    {name: 'label', type: 'string', values: [], required: true, default: null},
    {name: 'count', type: 'number', values: [], required: false, default: '3'},
  ])
})

test('Blazor parameters are read from [Parameter] properties and enum declarations; cascading ones are not parameters', () => {
  const component = `@code {
    [CascadingParameter] private Ctx? Context { get; set; }
    [Parameter] public Kind Kind { get; set; } = Kind.Second;
    [Parameter, EditorRequired] public string Label { get; set; } = "";
    [Parameter] public RenderFragment? ChildContent { get; set; }
}`
  const types = `public enum Kind
{
    /// <summary>The first.</summary>
    First,
    /// <summary>The second.</summary>
    Second
}`
  assert.deepEqual(blazorParameters([component], [types]), [
    {name: 'Kind', type: 'Kind', values: ['First', 'Second'], required: false, default: 'Kind.Second'},
    {name: 'Label', type: 'string', values: [], required: true, default: '""'},
    {name: 'ChildContent', type: 'RenderFragment?', values: [], required: false, default: null},
  ])
})

test('a fixture expectation reads as one line', () => {
  assert.equal(describeExpected({nonblankName: true, semanticSummaryAvailable: true}), 'nonblank name; semantic summary available')
  assert.equal(describeExpected({wcagLevel: 'AA', staleSeries: 0, closed: false}), 'wcag level: AA; stale series: 0; not closed')
  assert.equal(describeExpected({semanticElements: ['h1', 'h2']}), 'semantic elements: h1, h2')
})

test('the authored blueprints are Card, Chart and Scheduler, and each validates against the repository', () => {
  const authored = readdirSync(resolve(root, 'specs/modules/ui'))
    .filter(id => existsSync(resolve(root, 'specs/modules/ui', id, 'blueprint.json'))).sort()
  assert.deepEqual(authored, ['hlp.ui.card', 'hlp.ui.chart', 'hlp.ui.scheduler'])
  for (const moduleId of authored) assert.deepEqual(loadBlueprint(root, moduleId).errors, [], moduleId)
})

test('the generated Card blueprint carries the spec facts', () => {
  const card = buildBlueprint(root, 'hlp.ui.card')
  assert.equal(card.title.moduleId, 'hlp.ui.card')
  assert.equal(card.title.interfaceRevision, 1)
  assert.equal(card.title.owner, 'platform-ui')
  assert.deepEqual(card.title.dependencies, ['hlp.ui.cn'])
  assert.match(card.title.designReview.status, /^(PASS|FAIL|UNBUILT)$/)
  assert.deepEqual(card.storyPrefix, {react: 'platform-card-blueprint--', blazor: 'platform-card-blueprint--'})
  // card.defaults in conformance/hlp.ui.card/fixtures.yaml: appearance outlined, padding md.
  const variant = card.api.react.find(part => part.symbol === 'Card').props.find(prop => prop.name === 'variant')
  assert.deepEqual(variant, {name: 'variant', type: 'CardVariant', values: ['flat', 'raised', 'outlined', 'elevated'], required: false, default: "'outlined'"})
  const appearance = card.api.blazor.find(part => part.symbol === 'HarborlineCard').props.find(prop => prop.name === 'Appearance')
  assert.deepEqual(appearance, {name: 'Appearance', type: 'CardAppearance', values: ['Flat', 'Raised', 'Outlined', 'Elevated'], required: false, default: 'CardAppearance.Outlined'})
  const title = card.api.blazor.find(part => part.symbol === 'HarborlineCardTitle').props.find(prop => prop.name === 'Level')
  assert.equal(title.default, '3')
  assert.deepEqual(card.acceptance.interface.find(entry => entry.id === 'card.defaults'),
    {id: 'card.defaults', meaning: 'appearance: outlined; padding: md; orientation: vertical; not separators; heading: h3', source: 'conformance/hlp.ui.card/fixtures.yaml'})
  // The Card interface specification lists 12 invariants.
  assert.equal(card.contract.invariants.length, 12)
  assert.deepEqual(card.contract.errors, [])
  assert.deepEqual(card.contract.required.react.map(entry => `${entry.symbol}.${entry.name}`),
    ['Card.children', 'CardContent.children', 'CardHeader.children', 'CardTitle.children'])
  assert.equal(card.usage.scenario, 'card.content')
  assert.match(card.usage.react, /^<Card>/)
  assert.match(card.usage.blazor, /^<HarborlineCard>/)
  assert.deepEqual(card.parts.map(part => part.id), ['root', 'header', 'title', 'content'])
})

test('the generated Chart blueprint carries the interface refusals and the quality cases', () => {
  const chart = buildBlueprint(root, 'hlp.ui.chart')
  assert.deepEqual(chart.contract.errors.map(error => error.code),
    ['label-required', 'duplicate-series-name', 'category-value-count-mismatch', 'non-finite-value', 'negative-value'])
  assert.deepEqual(chart.contract.required.react.map(entry => `${entry.symbol}.${entry.name}`), ['Chart.definition'])
  const keyboard = chart.behaviour.rules.find(rule => rule.dimension === 'keyboard')
  assert.deepEqual(keyboard.cases.map(entry => entry.id), ['chart.quality.keyboard-equivalent'])
  assert.equal(chart.behaviour.rules.find(rule => rule.dimension === 'dismissal').disposition, 'not-applicable')
  assert.ok(chart.acceptance.quality.some(entry => entry.id === 'chart.quality.repeated-update'
    && entry.meaning === 'updates: 96; latest state visible; stale series: 0'))
  const legend = chart.api.blazor[0].props.find(prop => prop.name === 'ShowLegend')
  assert.deepEqual(legend, {name: 'ShowLegend', type: 'bool', values: [], required: false, default: 'true'})
})


test('the generated Scheduler blueprint carries the interface refusals and the view values of both lanes', () => {
  const scheduler = buildBlueprint(root, 'hlp.ui.scheduler')
  assert.deepEqual(scheduler.storyPrefix, {react: 'platform-scheduler-blueprint--', blazor: 'platform-scheduler-blueprint--'})
  assert.deepEqual(scheduler.contract.errors.map(error => error.code),
    ['invalid-event-range', 'duplicate-event-key', 'invalid-work-hours', 'invalid-work-day', 'invalid-view', 'invalid-recurrence', 'invalid-range', 'invalid-model-field'])
  assert.deepEqual(scheduler.contract.required.react.map(entry => `${entry.symbol}.${entry.name}`), ['Scheduler.data'])
  assert.deepEqual(scheduler.contract.required.blazor.map(entry => `${entry.symbol}.${entry.name}`), ['HarborlineScheduler.Data'])
  const view = scheduler.api.react.find(part => part.symbol === 'Scheduler').props.find(prop => prop.name === 'defaultView')
  assert.deepEqual(view, {name: 'defaultView', type: 'SchedulerViewType', values: ['day', 'week', 'month', 'agenda'], required: false, default: "'week'"})
  const blazorView = scheduler.api.blazor.find(part => part.symbol === 'HarborlineScheduler').props.find(prop => prop.name === 'DefaultView')
  assert.deepEqual(blazorView.values, ['Day', 'Week', 'Month', 'Agenda'])
  assert.equal(scheduler.usage.scenario, 'scheduler.views-state')
  assert.match(scheduler.usage.react, /^<Scheduler /)
})

test('IDs must be nonblank strings in every group', () => {
  for (const select of [b => b.parts[0], b => b.measure[0], b => b.specimens.states[0], b => b.specimens.variants[0], b => b.specimens.containers[0]]) {
    for (const id of [undefined, '', '  ', 42]) {
      const blueprint = valid()
      select(blueprint).id = id
      assert.ok(blueprintErrors(blueprint, context).some(error => error.includes('id must be a nonblank string')))
    }
  }
})

test('CLI uses the positional root without --out', () => {
  const fixture = mkdtempSync(resolve(tmpdir(), 'blueprint-root-'))
  try {
    mkdirSync(resolve(fixture, 'specs/modules/ui'), {recursive: true})
    const output = execFileSync(process.execPath, [resolve(root, 'tooling/component-blueprint.mjs'), fixture], {encoding: 'utf8'})
    assert.equal(output, 'component blueprints: \n')
    assert.ok(existsSync(resolve(fixture, 'gallery/blueprint/generated')))
  } finally { rmSync(fixture, {recursive: true, force: true}) }
})

test('malformed collections produce validation errors and measure is required', () => {
  for (const mutate of [b => {b.parts = [null]}, b => {b.measure = [null]}, b => {delete b.measure}, b => {b.measure = {}}, b => {b.specimens.states = {}}, b => {b.specimens.variants = [null]}]) {
    const blueprint = valid()
    mutate(blueprint)
    assert.ok(blueprintErrors(blueprint, context).length > 0)
  }
  const blueprint = valid()
  blueprint.measure = []
  assert.deepEqual(blueprintErrors(blueprint, context), [])
})

test('React union alias accepts a declaration semicolon', () => {
  const source = "type Tone = 'calm' | 'loud';\nexport interface FooProps {\n tone?: Tone\n}"
  assert.deepEqual(reactProps([source], 'FooProps')[0].values, ['calm', 'loud'])
})


test('design-review display and verdict use the same record when the file changes', () => {
  const recordPath = resolve(root, 'docs/evidence/design-review/hlp.ui.card.json')
  const original = fs.readFileSync
  const record = {schemaVersion: 1, reviewer: 'Reviewer', recordedAt: '2026-01-01', verdict: 'approved', reference: {surface: referenceSurface(root, 'hlp.ui.card')}}
  let reads = 0
  fs.readFileSync = function (path, ...options) {
    if (String(path) === recordPath) return JSON.stringify({...record, verdict: ++reads === 1 ? 'approved' : 'changes-requested'})
    return original.call(this, path, ...options)
  }
  syncBuiltinESMExports()
  try {
    const review = buildBlueprint(root, 'hlp.ui.card').title.designReview
    assert.equal(review.status, 'PASS')
    assert.equal(review.verdict, 'approved')
  } finally { fs.readFileSync = original; syncBuiltinESMExports() }
})


test('a blueprint without measure is refused', () => {
  const blueprint = valid()
  delete blueprint.measure
  assert.ok(blueprintErrors(blueprint, context).includes('measure must be an array'))
})
