import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { admitEnvironment, builtInFunctions, compile, fieldReadEffect, FormRuleGraph, lentGrammar, RuleInstance, type RuleDefinition } from '../index.js'
import type { Json } from '../model.js'
import type { ContextAdapter } from '../context-adapter.js'
import type { RefValue } from '../eval-support.js'

const fixture = JSON.parse(readFileSync(new URL('../../../../../../conformance/hlp.foundation.rule-runtime/graph-alias-fence.json', import.meta.url), 'utf8')) as {
  instance: Json; cases: { id: string; variable: string; expression: Json; expected: Json }[]
}

describe('T-1270 Forms graph alias fence', () => {
  it.each(fixture.cases)('$id', ({ variable, expression, expected }) => {
    const admission = admitEnvironment({ borrower: 'graph-alias-test', grammar: lentGrammar, variables: { [variable]: 'test' },
      operations: builtInFunctions.map(f => f.key), effects: [fieldReadEffect], missingValues: 'missing-field-reads-null',
      timeSource: 'injected', timeZone: 'utc', phases: { AuthoringValidation: true, PublishValidation: true, Render: true, Submission: true, Run: true, SignOff: true }, replay: 'deterministic' }).forPhase('Run')
    const rule: RuleDefinition = { id: 'probe', tier: 'JsonLogic', scope: 'Row', scopeTarget: 'items/out', action: 'Compute', expression }
    const graph = new FormRuleGraph(compile([rule]), () => new Date('2026-09-24T00:00:00Z'), admission)
    expect(graph.evaluateInstance(RuleInstance.fromJsonText(JSON.stringify(fixture.instance))).byRule.get('probe#r1')?.value).toEqual({ state: 'Resolved', value: expected })
  })
})

const admission = admitEnvironment({ borrower: 'graph-alias-test', grammar: lentGrammar, variables: { field: 'test' },
  operations: builtInFunctions.map(f => f.key), effects: [fieldReadEffect], missingValues: 'missing-field-reads-null',
  timeSource: 'injected', timeZone: 'utc', phases: { AuthoringValidation: true, PublishValidation: true, Render: true, Submission: true, Run: true, SignOff: true }, replay: 'deterministic' }).forPhase('Run')
const clock = () => new Date('2026-09-24T00:00:00Z')

it('dotted computed field does not demand a cell', () => {
  const producer: RuleDefinition = { id: 'producer', tier: 'JsonLogic', scope: 'Field', scopeTarget: 'candidate.secret', action: 'Compute', expression: 7 }
  const probe: RuleDefinition = { id: 'probe', tier: 'JsonLogic', scope: 'Row', scopeTarget: 'items/out', action: 'Compute', expression: { var: 'field.candidate.secret' } }
  const graph = new FormRuleGraph(compile([producer, probe]), clock, admission)
  type Boundary = { resolveDemand(owner: string, plan: boolean, key: string, fallback: () => RefValue, ...rest: unknown[]): RefValue }
  const boundary = graph as unknown as Boundary
  const original = boundary.resolveDemand.bind(graph)
  let accesses = 0
  const spy = vi.spyOn(boundary, 'resolveDemand').mockImplementation((owner, plan, key, fallback, ...rest) => {
    if (owner === 'row:items/r1/out' && key === 'field:candidate.secret') accesses++
    return original(owner, plan, key, fallback, ...rest)
  })
  try {
    const result = graph.evaluateInstance(RuleInstance.fromJsonText('{"items":[{"_id":"r1"}]}'))
    expect(result.byRule.get('probe#r1')?.value).toEqual({ state: 'Resolved', value: null })
    expect(accesses).toBe(0)
  } finally { spy.mockRestore() }
})

it('Forms cell resolver rejects dotted fields independently', () => {
  const probe: RuleDefinition = { id: 'probe', tier: 'JsonLogic', scope: 'Field', scopeTarget: 'out', action: 'Compute', expression: { var: 'field.plain' } }
  const graph = new FormRuleGraph(compile([probe]), clock, admission)
  type Boundary = { evalComputedCell(cell: unknown, demand: unknown, budget: unknown, adapter: ContextAdapter): unknown }
  const boundary = graph as unknown as Boundary
  const original = boundary.evalComputedCell.bind(graph)
  let adapter: ContextAdapter | undefined
  const spy = vi.spyOn(boundary, 'evalComputedCell').mockImplementation((cell, demand, budget, actual) => {
    adapter = actual
    return original(cell, demand, budget, actual)
  })
  try {
    graph.evaluateInstance(RuleInstance.fromJsonText('{"candidate.secret":"SECRET-CANARY","plain":"PUBLIC-CONTROL"}'))
    expect(adapter).toBeDefined()
    const resolver = adapter!.createResolver({ rowSection: null, rowId: null })
    expect(resolver.resolveVar('field.candidate.secret')).toEqual({ state: 'Resolved', value: null })
    expect(resolver.resolveVar('field.plain')).toEqual({ state: 'Resolved', value: 'PUBLIC-CONTROL' })
  } finally { spy.mockRestore() }
})
