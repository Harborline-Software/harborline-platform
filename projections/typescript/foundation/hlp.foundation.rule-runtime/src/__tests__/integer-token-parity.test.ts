/**
 * T-588/integer-token-representation-parity. Oracle: the slice Log's representation decision
 * (2026-12-01): a JSON integer token's value is its exact decimal value wherever a `money.*`
 * operator reads it, and generic numeric operators keep IEEE 754 double semantics, so money reads
 * a generic result's exact double. Every expected value is a decimal literal worked by hand from
 * that rule (T-724 rulings 35 and 121); the same table is pinned in the .NET tier's
 * `IntegerTokenParityTests.cs`. Grounds: DES-0018 rules-ck-8 and README Decision DI.
 */
import { describe, expect, it } from 'vitest'

import { serializeComputedValue } from '../canonical.js'
import { compile } from '../compiler.js'
import { FormRuleGraph } from '../graph.js'
import { GuardEvaluator, RuleContextSnapshot } from '../guard.js'
import { RuleInstance, RuleRowSnapshot, RuleValueSnapshot } from '../instance.js'
import { DEFAULT_LIMITS } from '../limits.js'
import type { ComputedValue, Json, RuleDefinition } from '../model.js'
import { admitEnvironment, fieldReadEffect, lentGrammar } from '../environment.js'
import { builtInFunctions } from '../functions.js'

const clock = () => new Date('2026-12-01T00:00:00Z')
const limits = { ...DEFAULT_LIMITS, wallClockMs: 0 }
const admission = admitEnvironment({
  borrower: 'integer-token-tests', grammar: lentGrammar, variables: { field: 'test', row: 'test' },
  operations: builtInFunctions.map(f => f.key), effects: [fieldReadEffect],
  missingValues: 'missing-field-reads-null', timeSource: 'injected', timeZone: 'utc',
  phases: { AuthoringValidation: true, PublishValidation: true, Render: true, Submission: true, Run: true, SignOff: true }, replay: 'deterministic',
}).forPhase('Run')

// [integer token, token + 1 read exactly, nearest double of the token + 1]
const tokens = [
  // 2^53 + 1 is not a double; the Log's own oracle pair.
  ['9007199254740993', '9007199254740994', '9007199254740993'],
  // 2^53 is an exact double, so both routes agree.
  ['9007199254740992', '9007199254740993', '9007199254740993'],
  // 2^53 + 3 sits halfway between 2^53 + 2 and 2^53 + 4; ties go to the even significand, 2^53 + 4.
  ['9007199254740995', '9007199254740996', '9007199254740997'],
  // -(2^53 + 1): its nearest double is -2^53.
  ['-9007199254740993', '-9007199254740992', '-9007199254740991'],
  // 2^63 - 1 fits a long but not a double; its nearest double is 2^63.
  ['9223372036854775807', '9223372036854775808', '9223372036854775809'],
  // 2^63 is an exact double.
  ['9223372036854775808', '9223372036854775809', '9223372036854775809'],
  // 2^63 + 1 is above long; the Log's above-2^63 oracle. Doubles there are 2048 apart.
  ['9223372036854775809', '9223372036854775810', '9223372036854775809'],
  // -(2^63 + 1) is below long; its nearest double is -2^63.
  ['-9223372036854775809', '-9223372036854775808', '-9223372036854775807'],
  // 2^64 + 1; its nearest double is 2^64.
  ['18446744073709551617', '18446744073709551618', '18446744073709551617'],
] as const

const direct: Json = { 'money.add': [{ var: 'n' }, '1'] }
const throughPlusZero: Json = { 'money.add': [{ '+': [{ var: 'n' }, 0] }, '1'] }

const compute = (expression: Json | string, target = 'out'): RuleDefinition =>
  ({ id: `int.${target}`, tier: 'JsonLogic', scope: 'Field', scopeTarget: target, action: 'Compute', expression })
const fromContext = (contextJson: string, expression: Json | string): ComputedValue =>
  new GuardEvaluator(clock, limits).evaluateValue(compute(expression), RuleContextSnapshot.fromJsonText(contextJson), admission)
const graph = (...rules: RuleDefinition[]) => new FormRuleGraph(compile(rules), clock, admission)
const resolved = (value: string): ComputedValue => ({ state: 'Resolved', value })

describe('T-588 integer-token representation parity', () => {
  it.each(tokens)('context input %s reads exactly, and as its double through +0', (token, exact, nearest) => {
    expect(fromContext(`{"n":${token}}`, direct)).toEqual(resolved(exact))
    expect(fromContext(`{"n":${token}}`, throughPlusZero)).toEqual(resolved(nearest))
  })

  it.each(tokens)('form field value %s reads exactly on initial evaluation', (token, exact, nearest) => {
    const result = graph(compute(direct, 'direct'), compute(throughPlusZero, 'plus')).evaluateInstance(RuleInstance.fromJsonText(`{"n":${token}}`))
    expect(result.values.get('field:direct')).toEqual(resolved(exact))
    expect(result.values.get('field:plus')).toEqual(resolved(nearest))
  })

  it.each(tokens)('form field value %s reads exactly on reactive update', (token, exact, nearest) => {
    const g = graph(compute(direct, 'direct'), compute(throughPlusZero, 'plus'))
    g.evaluateInstance(RuleInstance.fromJsonText('{"n":0}'))
    const result = g.reevaluate('n', RuleValueSnapshot.fromJsonText(token))
    expect(result.values.get('field:direct')).toEqual(resolved(exact))
    expect(result.values.get('field:plus')).toEqual(resolved(nearest))
  })

  it.each(tokens)('integer literal %s in expression text reads exactly', (token, exact, nearest) => {
    expect(fromContext('{}', `{"money.add":[${token},"1"]}`)).toEqual(resolved(exact))
    expect(fromContext('{}', `{"money.add":[{"+":[${token},0]},"1"]}`)).toEqual(resolved(nearest))
    // A literal passed through a non-numeric operator keeps its exact value for money.
    expect(fromContext('{}', `{"money.add":[{"if":[true,${token},0]},"1"]}`)).toEqual(resolved(exact))
  })

  it.each(tokens)('a table row field %s reads exactly, from the instance and from an added row', (token, exact) => {
    const rowRule: RuleDefinition = { id: 'int.row', tier: 'JsonLogic', scope: 'Row', scopeTarget: 'items/out', action: 'Compute', expression: { 'money.add': [{ var: 'row.n' }, '1'] } }
    const g = graph(rowRule)
    const first = g.evaluateInstance(RuleInstance.fromJsonText(`{"items":[{"_id":"a","n":${token}}]}`))
    expect(first.values.get('row:items/a/out')).toEqual(resolved(exact))
    const added = g.addRow('items', RuleRowSnapshot.fromJsonText(`{"id":"b","fields":{"n":${token}}}`))
    expect(added.values.get('row:items/b/out')).toEqual(resolved(exact))
  })

  // RFC 8259 section 6: number = [ minus ] int [ frac ] [ exp ]. Only the int-only form is an
  // integer token; a token with a fraction or exponent is read as its double, as before.
  it.each(['9007199254740993.0', '9.007199254740993e15', '9007199254740993e0'])('reads %s as its double', token => {
    expect(fromContext(`{"n":${token}}`, direct)).toEqual(resolved('9007199254740993'))
  })

  it('lets generic operators see the nearest double', () => {
    expect(fromContext('{"n":9007199254740993}', { '===': [{ var: 'n' }, 9007199254740992] })).toEqual({ state: 'Resolved', value: true })
    expect(fromContext('{"n":9007199254740993}', { '+': [{ var: 'n' }, 0] })).toEqual({ state: 'Resolved', value: 9007199254740992 })
    expect(fromContext('{"n":9007199254740993}', { cat: [{ var: 'n' }] })).toEqual(resolved('9007199254740992'))
    expect(fromContext('{"n":9007199254740993}', { '===': [9007199254740992, { var: 'n' }] })).toEqual({ state: 'Resolved', value: true })
    expect(fromContext('{"n":9007199254740993}', { '==': [{ var: 'n' }, '9007199254740992'] })).toEqual({ state: 'Resolved', value: true })
    expect(fromContext('{"n":9007199254740993}', { '==': ['9007199254740992', { var: 'n' }] })).toEqual({ state: 'Resolved', value: true })
  })

  it('formats numeric values nested in report labels without changing stored money operands', () => {
    const input = '{"summary":{"amounts":[9007199254740997],"amount":9007199254740997,"label":"Total"},"amount":9007199254740997}'
    expect(fromContext(input, { cat: [{ var: 'summary' }] })).toEqual(resolved('{"amounts":[9007199254740996],"amount":9007199254740996,"label":"Total"}'))
    expect(fromContext(input, { 'money.add': [{ var: 'amount' }, '1'] })).toEqual(resolved('9007199254740998'))
  })

  it('treats caller-provided raw integer zero as numeric zero in a condition', () => {
    expect(fromContext('{}', { '!': [JSON.rawJSON('0')] })).toEqual({ state: 'Resolved', value: true })
    expect(fromContext('{}', { '!': [JSON.rawJSON('5')] })).toEqual({ state: 'Resolved', value: false })
  })

  it('exports form-ready computed numbers without rounding an internal money dependency', () => {
    const g = graph(
      compute('9007199254740993', 'display'),
      compute('[9007199254740993,1]', 'list'),
      compute({ 'money.add': [{ var: 'display' }, '1'] }, 'money'),
    )
    const result = g.evaluateInstance(RuleInstance.fromJsonText('{}'))
    const number = { state: 'Resolved', value: 9007199254740992 }
    expect(result.values.get('field:display')).toEqual(number)
    expect([...result.byRule.values()].find(outcome => outcome.ruleId === 'int.display')?.value).toEqual(number)
    expect(result.values.get('field:list')).toEqual({ state: 'Resolved', value: [9007199254740992, 1] })
    expect(result.values.get('field:money')).toEqual(resolved('9007199254740994'))
  })

  it('writes a token canonically as its nearest double', () => {
    expect(serializeComputedValue(fromContext('{"n":9007199254740993}', { var: 'n' }))).toBe('{"state":"Resolved","value":9007199254740992}')
  })

  it('types an integer token literal as a number at compile time', () => {
    // date.add takes a string date; a number literal there is refused, exact token or not.
    const dateOf = (literal: string) => () => compile([compute(`{"date.add":[${literal},1,"day"]}`)])
    expect(dateOf('5')).toThrow("operator 'date.add' cannot coerce")
    expect(dateOf('9007199254740993')).toThrow("operator 'date.add' cannot coerce")
  })

  // The exact token is a scalar: it is no JSON object to walk into, and no context or instance root.
  it('keeps an integer token a scalar', () => {
    expect(fromContext('{"n":9007199254740993}', { var: 'n.rawJSON' })).toEqual({ state: 'Resolved', value: null })
    expect(() => RuleContextSnapshot.fromJsonText('9007199254740993')).toThrow('rule context must be a JSON object')
    expect(() => RuleInstance.fromJsonText('9007199254740993')).toThrow('rule instance must be a JSON object')
  })

  it('sums a numeric table column as nearest doubles', () => {
    const result = graph(compute({ var: 'table.sum(items.n)' }, 'total'))
      .evaluateInstance(RuleInstance.fromJsonText('{"items":[{"_id":"a","n":9007199254740993},{"_id":"b","n":0}]}'))
    expect(result.values.get('field:total')).toEqual({ state: 'Resolved', value: 9007199254740992 })
  })
})
