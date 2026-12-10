import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { admitEnvironment, builtInFunctions, compile, fieldReadEffect, FormRuleGraph, lentGrammar, RuleInstance, type RuleDefinition } from '../index.js'
import type { Json } from '../model.js'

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
