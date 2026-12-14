import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '../../hlp.ui.button/node_modules/@testing-library/user-event/dist/esm/index.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { formulaCallOps, generatePalette, serializeRuleDefinition, validateRuleDefinitionJson, type RecordFieldSet, type RuleDefinitionExpression } from '@harborline-software/rule-authoring'
import type { RuleScope } from '@harborline-software/rule-engine'
import { GuidedExpressionEditor, RulesAuthoringEditor, emptyRulesDraft, type RulesDraft, type RulesEditorAuthority, type RulesMaterialization, type RulesOperationRequest, type RulesRefusal, type RulesRefusalEnvelope } from './RulesAuthoringEditor'

const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.blocks.builder-definitions/rules-editor-contract-fixtures.json'), 'utf8')) as { lifecycle: { responses: readonly { materialization?: RulesMaterialization }[] }; preview: { clockUtc: string; label: string; outcomeKinds: readonly string[]; cases: readonly { expected: { kind: string; value?: string; validity?: string; visibility?: string; presentation?: string; code?: string; ruleName: string; memberName: string } }[] }; referenceForms: { palette: readonly { id: string; label: string; valueType: 'Number' | 'Text' | 'Boolean' }[]; cases: readonly { id: string; ref: string; action: string; scope: string; scopeTarget: string; lowered: unknown }[] } }
const authorityFixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.blocks.builder-definitions/rules-editor-authority-fixtures.json'), 'utf8')) as { denyAll: { authority: RulesEditorAuthority }; threeRefusals: { authority: RulesEditorAuthority; operation: RulesOperationRequest['operation']; refusals: readonly RulesRefusal[] }; grantCases: readonly { granted: readonly string[]; enabled: readonly string[] }[] }
type SliceRule = { identity: string; expectedRevision: string; name: string }
const sliceFixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/authority-and-refusal.json'), 'utf8')) as { publishOnce: { granted: readonly string[]; enabled: readonly string[]; operation: RulesOperationRequest['operation'] }; stageBearing: { granted: readonly string[]; operation: RulesOperationRequest['operation']; refusal: RulesRefusalEnvelope; expected: readonly { stage: string; code: string; pointer: string; text: string; definitionTarget: string | null }[] }; adversarial: { granted: readonly string[]; field: { key: string; label: string }; loaded: SliceRule & { scopeTarget: string; outputType: 'Validate'; inputRef: string }; catalogue: readonly SliceRule[] } }
const adversarialRule = (): RulesDraft => { const rule = sliceFixture.adversarial.loaded; return { ...emptyRulesDraft(), identity: rule.identity, expectedRevision: rule.expectedRevision, name: rule.name, draft: { kind: 'Formula', scope: 'Field', scopeTarget: rule.scopeTarget, outputType: rule.outputType, inputs: [{ id: rule.inputRef, ref: rule.inputRef, type: 'Number' }], expression: { kind: 'Ref', name: rule.inputRef } } } }
const adversarialCatalogue = () => ({ rules: sliceFixture.adversarial.catalogue.map(rule => rule.identity === sliceFixture.adversarial.loaded.identity ? adversarialRule() : { ...emptyRulesDraft(), ...rule }) })
const contracts = [{ site: 'rule', returnContract: 'typed value', executionTimeContract: 'preview', palette: [{ id: 'amount', label: 'Amount', valueType: 'Number' }] }] as const
const props = (overrides: Partial<React.ComponentProps<typeof RulesAuthoringEditor>> = {}) => ({ value: emptyRulesDraft(), expressionContracts: contracts, previewKind: 'real' as const, onChange: vi.fn(), onOperation: vi.fn(), ...overrides })

describe('Rules authoring React projection', () => {
  it('rules-auth-8 raises a sealed floor and renders the producer refusal for a lowering', async () => {
    const packageContent = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/safety-floor.json'), 'utf8')) as { requirementId: string; sealedVersion: string; bindings: { retention: { requirementId: string; packageVersion: string; floor: number }[] } }
    const authorFloor = vi.fn(async (request: { candidate: number }) => request.candidate < 3 ? { accepted: false, refusal: { stage: 'author', refusals: [{ code: 'rules.floor.lowered', pointer: '/safetyFloors/retention' }] } } : { accepted: true })
    const floorProps = { authority: { granted: ['rules:author-floor'] } }
    const view = render(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent, authorFloor } as object)} />)
    const input = screen.getByLabelText('Floor for retention')
    expect(input).toHaveValue(3)
    expect(input).toHaveAttribute('aria-label', 'Floor for retention')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(authorFloor).toHaveBeenCalledWith(expect.objectContaining({ requirementId: 'retention', packageVersion: 'package-v1', candidate: 5 }))
    expect(await screen.findByText('Floor accepted.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    fireEvent.change(input, { target: { value: '2' } })
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(authorFloor).toHaveBeenLastCalledWith(expect.objectContaining({ requirementId: 'retention', packageVersion: 'package-v1', candidate: 2 }))
    expect(await screen.findByText('author: rules.floor.lowered at /safetyFloors/retention')).toBeInTheDocument()
    for (const bindings of [{}, { retention: [packageContent.bindings.retention[0], packageContent.bindings.retention[0]] }, { retention: [{ requirementId: 'retention', packageVersion: 'other-version', floor: 3 }] }, { retention: [{ requirementId: 'other', packageVersion: 'package-v1', floor: 3 }] }]) {
      authorFloor.mockClear()
      view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: { ...packageContent, bindings }, authorFloor } as object)} />)
      fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
      fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
      expect(screen.getByRole('alert')).toHaveTextContent('retention')
      expect(authorFloor).not.toHaveBeenCalled()
    }
    const missingVersion = { ...packageContent, sealedVersion: null, bindings: { retention: [{ requirementId: 'retention', packageVersion: null, floor: 3 }] } }
    view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: missingVersion, authorFloor } as object)} />)
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
    authorFloor.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(screen.getByRole('alert')).toHaveTextContent('retention')
    expect(authorFloor).not.toHaveBeenCalled()
    view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: { ...packageContent, bindings: { retention: [{ requirementId: 'retention', packageVersion: 'package-v1' }] } }, authorFloor } as object)} />)
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(screen.getByRole('alert')).toHaveTextContent('retention')
    expect(authorFloor).not.toHaveBeenCalled()
    for (const floor of [3.5, 2147483648]) {
      view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: { ...packageContent, bindings: { retention: [{ requirementId: 'retention', packageVersion: 'package-v1', floor }] } }, authorFloor } as object)} />)
      fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
      fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
      expect(screen.getByRole('alert')).toHaveTextContent('retention')
      expect(authorFloor).not.toHaveBeenCalled()
    }
    view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent, authorFloor } as object)} />)
    for (const value of ['', '1.5', '1e2', '-2147483649', '2147483648']) {
      fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value } })
      fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
      expect(screen.getByRole('alert')).toHaveTextContent('retention')
      expect(authorFloor).not.toHaveBeenCalled()
    }
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(authorFloor).toHaveBeenLastCalledWith(expect.objectContaining({ candidate: 10 }))
    expect(await screen.findByText('Floor accepted.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    for (const boundary of [-2147483648, 2147483647]) {
      fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: String(boundary) } })
      fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
      expect(authorFloor).toHaveBeenLastCalledWith(expect.objectContaining({ candidate: boundary }))
      await act(async () => {})
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    }
    authorFloor.mockClear()
    for (const invalid of [{ ...packageContent, sealedVersion: '', bindings: { retention: [{ requirementId: 'retention', packageVersion: '', floor: 3 }] } }, { ...packageContent, requirementId: '', bindings: { '': [{ requirementId: '', packageVersion: 'package-v1', floor: 3 }] } }, { ...packageContent, sealedVersion: undefined }, { ...packageContent, bindings: undefined }, { ...packageContent, bindings: null }, { ...packageContent, requirementId: '' }, { ...packageContent, requirementId: undefined }]) {
      view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: invalid, authorFloor } as object)} />)
      fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5' } })
      fireEvent.click(screen.getByRole('button', { name: /Set floor for/ }))
      expect(screen.getByRole('alert')).toHaveTextContent('binding unavailable')
      expect(authorFloor).not.toHaveBeenCalled()
    }
    view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent } as object)} />)
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(screen.getByRole('alert')).toHaveTextContent('retention')
    view.rerender(<RulesAuthoringEditor {...props()} {...({ packageContent, authorFloor } as object)} />)
    expect(screen.queryByLabelText('Floor for retention')).not.toBeInTheDocument()
    const mutableBindings = { retention: [...packageContent.bindings.retention] }
    view.rerender(<RulesAuthoringEditor {...props(floorProps)} {...({ packageContent: { ...packageContent, bindings: mutableBindings }, authorFloor } as object)} />)
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(await screen.findByText('Floor accepted.')).toBeInTheDocument()
    mutableBindings.retention.length = 0
    authorFloor.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(screen.getByRole('alert')).toHaveTextContent('retention')
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    expect(authorFloor).not.toHaveBeenCalled()
    view.rerender(<RulesAuthoringEditor {...props({ authority: { granted: ['rules:author'] } })} {...({ packageContent, authorFloor } as object)} />)
    expect(screen.queryByLabelText('Floor for retention')).not.toBeInTheDocument()
  })
  it('rules-auth-8 renders target links and rejects stale floor responses', async () => {
    const content = { requirementId: 'retention', sealedVersion: 'package-v1', bindings: { retention: [{ requirementId: 'retention', packageVersion: 'package-v1', floor: 3 }] } }
    const authority = { granted: ['rules:author-floor'] }
    const target = 'requirement:retention'
    const link = vi.fn(() => <a href="#definition">definition link</a>)
    const authorFloor = vi.fn(async () => ({ accepted: false, refusal: { stage: 'author', refusals: [{ code: 'rules.floor.lowered', pointer: '/safetyFloors/retention', target }] } }))
    const base = { packageContent: content, authority, authorFloor, renderDefinitionLink: link }
    const withoutTarget = vi.fn(async () => ({ accepted: false, refusal: { stage: 'author', refusals: [{ code: 'rules.floor.lowered', pointer: '/safetyFloors/retention' }] } }))
    const view = render(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: withoutTarget } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    await screen.findByText('author: rules.floor.lowered at /safetyFloors/retention')
    expect(link).not.toHaveBeenCalled()
    view.rerender(<RulesAuthoringEditor {...props()} {...(base as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    const list = await screen.findByLabelText('Refusals')
    expect(list).toHaveAttribute('data-stage', 'author')
    expect(list).toHaveTextContent('author: rules.floor.lowered at /safetyFloors/retention')
    expect(screen.getByText('definition link')).toBeInTheDocument()
    expect(link).toHaveBeenCalledWith(target)
    let resolve: (value: { accepted: boolean }) => void = () => {}
    const pending = vi.fn(() => new Promise<{ accepted: boolean }>(done => { resolve = done }))
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(screen.queryByLabelText('Refusals')).not.toBeInTheDocument()
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending, authority: { granted: [] } } as object)} />)
    await act(async () => resolve({ accepted: true }))
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending } as object)} />)
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    const mutableContent = { ...content, bindings: { retention: [{ ...content.bindings.retention[0] }] } }
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending, packageContent: mutableContent } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    mutableContent.bindings.retention[0].floor = 4
    await act(async () => resolve({ accepted: true }))
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending } as object)} />)
    const mutableGrant = { granted: ['rules:author-floor'] }
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending, authority: mutableGrant } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    mutableGrant.granted.length = 0
    await act(async () => resolve({ accepted: true }))
    mutableGrant.granted.push('rules:author-floor')
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending, authority: mutableGrant } as object)} />)
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '10' } })
    await act(async () => resolve({ accepted: true }))
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    view.rerender(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: pending, packageContent: { ...content, sealedVersion: 'package-v2' } } as object)} />)
    await act(async () => resolve({ accepted: true }))
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    view.unmount()
    const completions: Array<(value: { accepted: boolean; refusal?: RulesRefusalEnvelope }) => void> = []
    const ordered = vi.fn(() => new Promise<{ accepted: boolean; refusal?: RulesRefusalEnvelope }>(done => { completions.push(done) }))
    render(<RulesAuthoringEditor {...props()} {...({ ...base, authorFloor: ordered } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    await act(async () => completions[1]({ accepted: false, refusal: { stage: 'author', refusals: [{ code: 'rules.floor.lowered', pointer: '/safetyFloors/retention' }] } }))
    await act(async () => completions[0]({ accepted: true }))
    expect(screen.queryByText('Floor accepted.')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Refusals')).toHaveTextContent('author: rules.floor.lowered at /safetyFloors/retention')
  })
  it('rules-auth-8 shows retryable floor failures and ignores stale failures', async () => {
    const packageContent = { requirementId: 'retention', sealedVersion: 'package-v1', bindings: { retention: [{ requirementId: 'retention', packageVersion: 'package-v1', floor: 3 }] } }
    const authority = { granted: ['rules:author-floor'] }
    const authorFloor = vi.fn().mockRejectedValueOnce(new Error('private diagnostic')).mockResolvedValueOnce({ accepted: true })
    const view = render(<RulesAuthoringEditor {...props()} {...({ packageContent, authority, authorFloor } as object)} />)
    const input = screen.getByLabelText('Floor for retention')
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Floor authoring failed for retention. Try again.')
    expect(screen.queryByText('private diagnostic')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Refusals')).not.toBeInTheDocument()
    expect(input).toHaveValue(5)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    expect(await screen.findByText('Floor accepted.')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    let reject: (error: Error) => void = () => {}
    const pending = vi.fn(() => new Promise((_resolve, fail) => { reject = fail }))
    view.rerender(<RulesAuthoringEditor {...props()} {...({ packageContent, authority, authorFloor: pending } as object)} />)
    fireEvent.click(screen.getByRole('button', { name: 'Set floor for retention' }))
    fireEvent.change(screen.getByLabelText('Floor for retention'), { target: { value: '10' } })
    await act(async () => reject(new Error('stale diagnostic')))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('stale diagnostic')).not.toBeInTheDocument()
  })
  it.each([['Number', 'NonNegative', 0], ['Text', 'NotBlank', 1], ['Boolean', 'MustBeTrue', 2]] as const)('rules-auth-17 applies %s preset as an editable catalogue rule', (kind, preset, index) => {
    const expected = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.foundation.rule-authoring/field-presets.json'), 'utf8')).cases[index].source
    const changed = vi.fn()
    const onChange = vi.fn()
    const view = render(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount', kind }], catalogue: { rules: [] }, onCatalogueChange: changed, onChange })} />)
    fireEvent.click(screen.getByRole('button', { name: `Apply ${preset} to Amount` }))
    const catalogue = changed.mock.calls[0][0]
    expect(catalogue.rules[0].draft).toEqual(expected.draft)
    view.rerender(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount', kind }], catalogue, onCatalogueChange: changed, onChange })} />)
    fireEvent.click(screen.getByRole('button', { name: `Edit amount ${preset}` }))
    expect(onChange.mock.calls.at(-1)?.[0].draft).toEqual(expected.draft)
  })

  it('rules-auth-17 guards a preset identity added after render', () => {
    const rules: RulesDraft[] = []
    const changed = vi.fn()
    const fieldBindings = [{ key: 'amount', label: 'Amount', kind: 'Number' as const }]
    const view = render(<RulesAuthoringEditor {...props({ fieldBindings, catalogue: { rules } })} />)
    expect(screen.getByRole('button', { name: 'Apply NonNegative to Amount' })).toBeDisabled()
    view.rerender(<RulesAuthoringEditor {...props({ fieldBindings, catalogue: { rules }, onCatalogueChange: changed })} />)
    const trigger = screen.getByRole('button', { name: 'Apply NonNegative to Amount' })
    rules.push({ ...emptyRulesDraft(), identity: 'field.amount.NonNegative' })
    fireEvent.click(trigger)
    expect(changed).not.toHaveBeenCalled()
    view.rerender(<RulesAuthoringEditor {...props({ fieldBindings, catalogue: { rules }, onCatalogueChange: changed })} />)
    expect(screen.getByRole('button', { name: 'Apply NonNegative to Amount' })).toBeDisabled()
  })

  it('rules-auth-17 uses the secondary small button for presets', () => {
    const rule = { ...emptyRulesDraft(), identity: 'other', name: 'Other' }
    const changed = vi.fn()
    const view = render(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount', kind: 'Number' }], catalogue: { rules: [rule] }, onCatalogueChange: vi.fn(), onChange: changed })} />)
    expect(screen.getByRole('button', { name: 'Apply NonNegative to Amount' }).className).toBe(screen.getByRole('button', { name: 'Edit Other' }).className)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Other' }))
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({ identity: 'other', name: 'Other' }))
    view.rerender(<RulesAuthoringEditor {...props({ value: rule, fieldBindings: [{ key: 'amount', label: 'Amount', kind: 'Number' }], catalogue: { rules: [rule] }, onCatalogueChange: vi.fn(), onChange: changed })} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Updated' } })
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ identity: 'other', name: 'Updated' }))
  })

  it('rules-auth-18 refuses unsafe missing calls', () => {
    const rule = { ...emptyRulesDraft(), identity: 'check', name: 'Check', draft: { kind: 'Formula' as const, scope: 'Field' as const, scopeTarget: 'amount', outputType: 'Validate' as const, inputs: [{ id: 'self', ref: 'self', type: 'Number' as const }], expression: { kind: 'Call' as const, op: '!' as const, args: [{ kind: 'Call' as const, op: 'missing' as const, args: [{ kind: 'Literal' as const, value: 'self', valueType: 'Text' as const }] }] } } }
    const changed = vi.fn()
    render(<RulesAuthoringEditor {...props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: changed })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Promote Check' }))
    expect(changed).not.toHaveBeenCalled()
    const refusals = screen.getByLabelText('Refusals').querySelectorAll('li')
    expect(refusals).toHaveLength(1)
    expect(screen.getByLabelText('Refusals')).toHaveAttribute('data-stage', 'author')
    expect(refusals[0]).toHaveAttribute('data-code', 'rule.promote.missing_call')
    expect(refusals[0]).toHaveAttribute('data-pointer', '/draft')
  })

  it('rules-auth-18 retains the promoted reference as an option', () => {
    const rule = { ...emptyRulesDraft(), identity: 'check', name: 'Check', draft: { kind: 'Formula' as const, scope: 'Field' as const, scopeTarget: 'amount', outputType: 'Validate' as const, inputs: [{ id: 'field.amount', ref: 'field.amount', type: 'Number' as const }], expression: { kind: 'Ref' as const, name: 'field.amount' } } }
    render(<RulesAuthoringEditor {...props({ value: rule })} />)
    expect(screen.getByLabelText('Input 1 reference')).toHaveValue('field.amount')
    expect(screen.getByLabelText('Rule reference')).toHaveValue('field.amount')
    expect(screen.getAllByRole('option', { name: 'field.amount' })).toHaveLength(2)
  })

  it('rules-auth-18 returns focus and announces promotion', async () => {
    const f = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const rule = { ...emptyRulesDraft(), identity: 'amount-check', name: 'Amount check', draft: f.input.draft }
    render(<RulesAuthoringEditor {...props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: vi.fn() })} />)
    const button = screen.getByRole('button', { name: 'Promote Amount check' })
    button.focus(); await userEvent.keyboard('{Enter}')
    expect(screen.getByLabelText('Rule name')).toHaveFocus()
    expect(screen.getByRole('status', { name: 'Promotion status' })).toHaveTextContent('Promoted Amount check.')
  })

  it('rules-auth-18 refuses each saved ineligible snapshot from the shared fixture', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    for (const row of fixture.refused) {
      const rule = { ...emptyRulesDraft(), identity: 'amount-check', expectedRevision: '1', name: 'Amount check', draft: fixture.input.draft }
      const requests: RulesOperationRequest[] = []; const changed = vi.fn()
      const base = props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: changed, onOperation: request => { requests.push(request) } })
      const view = render(<RulesAuthoringEditor {...base} />)
      if (row.edit === 'compute') fireEvent.change(screen.getByLabelText('Rule action'), { target: { value: 'Compute' } })
      else fireEvent.change(screen.getByLabelText('Rule expression shape'), { target: { value: 'Literal' } })
      fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
      const request = requests[0]
      view.rerender(<RulesAuthoringEditor {...base} response={{ requestId: request.requestId, identity: 'amount-check', expectedRevision: '1', generation: request.generation, authoritative: { identity: 'amount-check', revision: '2', status: 'Draft' } }} />)
      fireEvent.click(screen.getByRole('button', { name: 'Promote Amount check' }))
      expect(changed).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Refusals')).toHaveAttribute('data-stage', 'author')
      expect(screen.getByLabelText('Refusals')).toHaveTextContent('author: rule.promote.ineligible at /draft')
      expect(screen.queryByText('Promoted Amount check.')).toBeNull()
      view.unmount()
    }
  })

  it('rules-auth-18 promotes the saved snapshot when the catalogue is stale', () => {
    const f = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const rule = { ...emptyRulesDraft(), identity: 'amount-check', expectedRevision: '1', name: 'Amount check', draft: f.input.draft }
    const requests: RulesOperationRequest[] = []; const changed = vi.fn(); const onChange = vi.fn()
    const base = props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: changed, onChange, onOperation: request => { requests.push(request) } })
    const view = render(<RulesAuthoringEditor {...base} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Saved check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    const request = requests[0]
    view.rerender(<RulesAuthoringEditor {...base} response={{ requestId: request.requestId, identity: 'amount-check', expectedRevision: '1', generation: request.generation, authoritative: { identity: 'amount-check', revision: '2', status: 'Draft' }, materialization: { bindings: [], canonicalContent: 'saved', contentDigest: 'digest-2' } }} />)
    fireEvent.click(screen.getByRole('button', { name: 'Promote Amount check' }))
    expect(changed).toHaveBeenCalledWith({ rules: [expect.objectContaining({ identity: 'amount-check', name: 'Saved check', expectedRevision: '2', materialization: { bindings: [], canonicalContent: 'saved', contentDigest: 'digest-2' }, draft: expect.objectContaining({ inputs: [{ id: 'field.amount', ref: 'field.amount', type: 'Number' }] }) })] })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(requests[1].draft).toEqual(expect.objectContaining({ name: 'Saved check', expectedRevision: '2', materialization: { bindings: [], canonicalContent: 'saved', contentDigest: 'digest-2' } }))
  })

  it('rules-auth-18 saves the promoted loaded rule', () => {
    const f = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const rule = { ...emptyRulesDraft(), identity: 'amount-check', expectedRevision: '7', name: 'Amount check', materialization: { bindings: [], canonicalContent: 'content', contentDigest: 'digest-1' }, draft: f.input.draft }
    const requested = vi.fn()
    render(<RulesAuthoringEditor {...props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: vi.fn(), onOperation: requested })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Promote Amount check' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(requested).toHaveBeenCalledWith(expect.objectContaining({ identity: 'amount-check', expectedRevision: '7', draft: expect.objectContaining({ identity: 'amount-check', expectedRevision: '7', materialization: expect.objectContaining({ contentDigest: 'digest-1' }), draft: expect.objectContaining({ scopeTarget: 'amount', inputs: [{ id: 'field.amount', ref: 'field.amount', type: 'Number' }], expression: { kind: 'Call', op: '>=', args: [{ kind: 'Ref', name: 'field.amount' }, { kind: 'Literal', value: '0', valueType: 'Number' }] } }) }) }))
  })

  it('rules-auth-18 refuses to promote a loaded rule with unsaved edits', () => {
    const f = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const rule = { ...emptyRulesDraft(), identity: 'amount-check', name: 'Amount check', draft: f.input.draft }
    const changed = vi.fn()
    render(<RulesAuthoringEditor {...props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: changed })} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Edited' } })
    fireEvent.click(screen.getByRole('button', { name: 'Promote Amount check' }))
    expect(changed).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Rule name')).toHaveValue('Edited')
    const refusals = screen.getByLabelText('Refusals').querySelectorAll('li')
    expect(refusals).toHaveLength(1)
    expect(screen.getByLabelText('Refusals')).toHaveAttribute('data-stage', 'author')
    expect(refusals[0]).toHaveAttribute('data-code', 'rule.promote.unsaved_edits')
    expect(refusals[0]).toHaveAttribute('data-pointer', '/draft')
  })

  it('rules-auth-18 offers promotion only for the shared field-check cases', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const rules = fixture.eligibility.map((row: { document: { envelope: { id: string }; name: string; draft: RulesDraft['draft'] } }) => ({ ...emptyRulesDraft(), identity: row.document.envelope.id, name: row.document.name, draft: row.document.draft }))
    render(<RulesAuthoringEditor {...props({ catalogue: { rules }, onCatalogueChange: vi.fn() })} />)
    expect(screen.getByRole('button', { name: 'Promote eligible' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Promote calculation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Promote no-self' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Promote toggle' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Promote toggle-real' })).toBeNull()
  })

  it('rules-auth-18 promotes a field check in the shared catalogue', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/promotion.json'), 'utf8'))
    const doc = fixture.input
    const rule = { ...emptyRulesDraft(), identity: doc.envelope.id, name: doc.name, draft: doc.draft }
    const changed = vi.fn()
    render(<RulesAuthoringEditor {...props({ value: rule, catalogue: { rules: [rule] }, onCatalogueChange: changed })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Promote Amount check' }))
    expect(changed).toHaveBeenCalledWith({ rules: [{ ...rule, draft: fixture.expected.draft }] })
  })

  it('rules-auth-19 navigates consumer and calculation and names dead weight from producer lineage', () => {
    const fixture = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/lineage.json'), 'utf8'))
    const rules = fixture.documents.map((doc: { envelope: { id: string }; name: string; draft: unknown }) => ({ ...emptyRulesDraft(), identity: doc.envelope.id, name: doc.name, draft: doc.draft }))
    render(<RulesAuthoringEditor {...props({ value: rules[0], catalogue: { rules }, lineage: fixture.lineage })} />)
    expect(screen.getByRole('heading', { name: 'Total' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Calculations read by Total' })).toBeInTheDocument()
    expect(screen.getByText('1 consumers')).toBeInTheDocument()
    expect(screen.getByText('0 consumers — unreferenced calculation')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculation Unused' }))
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent('unused')
    fireEvent.click(screen.getByRole('button', { name: 'Edit Consumer' }))
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent('consumer')
    expect(screen.getByRole('heading', { name: 'Calculations read by Consumer' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Edit Total' }))
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent('total')
  })

  const lineageFixture = () => { const parsed = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.rule-authoring/lineage.json'), 'utf8')); return { lineage: parsed.lineage, rules: parsed.documents.map((doc: { envelope: { id: string }; name: string; draft: unknown }) => ({ ...emptyRulesDraft(), identity: doc.envelope.id, name: doc.name, draft: doc.draft })) } }

  it('rules-auth-19 states that lineage covers field calculations and names catalogue rules the producer refused', () => {
    const { lineage, rules } = lineageFixture()
    render(<RulesAuthoringEditor {...props({ value: rules[0], catalogue: { rules: [...rules, { ...emptyRulesDraft(), identity: 'broken', name: 'Broken' }] }, lineage })} />)
    expect(screen.getByText('Lineage covers field calculations.')).toBeInTheDocument()
    expect(screen.getByText('Not counted because the rule is refused: Broken')).toBeInTheDocument()
  })

  it('rules-auth-19 reads no calculations for an identity the lineage map does not hold, including an Object.prototype name', () => {
    const { lineage, rules } = lineageFixture()
    render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'constructor', name: 'Ctor' }, catalogue: { rules }, lineage })} />)
    expect(screen.getByRole('heading', { name: 'Calculations read by Ctor' })).toBeInTheDocument()
  })

  it('rules-auth-19 moves focus to the loaded rule after lineage navigation and after discarding edits', () => {
    const { lineage, rules } = lineageFixture()
    render(<RulesAuthoringEditor {...props({ value: rules[1], catalogue: { rules }, lineage })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Total' }))
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent('total')
    expect(screen.getByLabelText('Rule name')).toHaveFocus()
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Total edited' } })
    screen.getByRole('button', { name: 'Edit calculation Unused' }).focus()
    fireEvent.click(screen.getByRole('button', { name: 'Edit calculation Unused' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent('unused')
    expect(screen.getByLabelText('Rule name')).toHaveFocus()
  })

  it('replays every supplied producer preview outcome and lifecycle identity from the exact fixture', () => {
    expect(fixture.lifecycle.responses).toHaveLength(6)
    for (const item of fixture.preview.cases) { const expected = item.expected; const empty = emptyRulesDraft(); const { unmount } = render(<RulesAuthoringEditor {...props({ value: { ...empty, identity: expected.ruleName, draft: { ...empty.draft, scopeTarget: expected.memberName } }, outcome: { ...expected, kind: expected.kind as never, inputLabel: fixture.preview.label, clockUtc: fixture.preview.clockUtc } })} />); expect(screen.getByLabelText('Rule identity')).toHaveTextContent(expected.ruleName); expect(screen.getByText(new RegExp(expected.kind === 'Value' ? expected.value! : expected.kind === 'Validity' ? expected.validity! : expected.kind === 'Visibility' ? expected.visibility! : expected.kind === 'Presentation' ? expected.presentation! : expected.kind === 'Pending' ? 'Preview pending' : expected.code!))).toHaveTextContent(expected.ruleName); expect(screen.getByText(new RegExp(fixture.preview.clockUtc))).toBeInTheDocument(); unmount() }
  })
  it('authors a valid literal formula and a decision table from empty without raw JSON', () => {
    const changed = vi.fn(); const requested = vi.fn(); render(<RulesAuthoringEditor {...props({ onChange: changed, onOperation: requested })} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'Amount route' } })
    fireEvent.change(screen.getByLabelText('Target'), { target: { value: 'route' } })
    fireEvent.change(screen.getByLabelText('Rule literal value'), { target: { value: 'ready' } })
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(requested).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ name: 'Amount route', draft: expect.objectContaining({ kind: 'Formula', scopeTarget: 'route', expression: { kind: 'Literal', value: 'ready', valueType: 'Text' } }) }) }))

    fireEvent.click(screen.getByLabelText('Decision table')); fireEvent.click(screen.getByRole('button', { name: 'Add column' }))
    fireEvent.change(screen.getByLabelText('Column 1 input'), { target: { value: 'amount' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add row' }))
    fireEvent.change(screen.getByLabelText('Row 1 column-1 cell kind'), { target: { value: 'Range' } })
    fireEvent.change(screen.getByLabelText('Row 1 column-1 range lower bound'), { target: { value: '0' } })
    fireEvent.change(screen.getByLabelText('Row 1 column-1 range upper bound'), { target: { value: '100' } })
    fireEvent.change(screen.getByLabelText('Row 1 output'), { target: { value: 'low' } })
    fireEvent.change(screen.getByLabelText('Default output'), { target: { value: 'high' } })
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(requested).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ draft: expect.objectContaining({ kind: 'Table', scopeTarget: 'route', columns: [{ id: 'column-1', input: 'amount', valueType: 'Number' }], rows: [{ id: 'row-1', cells: { 'column-1': { kind: 'Range', lo: '0', hi: '100' } }, output: 'low', priority: 1 }], noMatch: { kind: 'Default', value: 'high' } }) }) }))
    expect(screen.queryByRole('textbox', { name: /json/i })).toBeNull()
  })
  it('offers the complete producer formula operator vocabulary', () => {
    render(<GuidedExpressionEditor site="rule" value={{ kind: 'Call', op: 'cat', args: [] }} contract={contracts[0]} onChange={vi.fn()} />)
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(expect.arrayContaining([
      'missing', 'missing_some', '==', '!=', '===', '!==', '!', '!!', 'and', 'or', 'if', '>', '>=', '<', '<=', '+', '-', '*', '/', '%', 'min', 'max', 'in', 'cat', 'agg', 'money.add', 'money.sub', 'money.mul', 'date.add', 'date.diff', 'date.today', 'coding.is',
    ]))
  })
  it('shares the guided editor across accept-when, default-value, and rule contexts, including editable call arguments', () => {
    for (const site of ['accept-when', 'default', 'rule'] as const) { const change = vi.fn(); const label = site === 'accept-when' ? 'Accept when' : site === 'default' ? 'Default value' : 'Rule'; const { unmount } = render(<GuidedExpressionEditor site={site} value={{ kind: 'Call', op: 'cat', args: [{ kind: 'Literal', value: 'A', valueType: 'Text' }] }} contract={contracts[0]} onChange={change} />); fireEvent.change(screen.getByLabelText(`${label} argument 1 literal value`), { target: { value: 'B' } }); expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ args: [{ kind: 'Literal', value: 'B', valueType: 'Text' }] })); unmount() }
  })
  it('authors nested Ref, Binary, If, and Call nodes and passes producer admission', () => {
    let authored: RuleDefinitionExpression = { kind: 'Literal', value: '', valueType: 'Text' }
    function Harness() { const [value, setValue] = useState<RuleDefinitionExpression>(authored); return <GuidedExpressionEditor site="rule" value={value} contract={contracts[0]} onChange={next => { authored = next; setValue(next) }} /> }
    render(<Harness />)
    fireEvent.change(screen.getByLabelText('Rule expression shape'), { target: { value: 'If' } })
    fireEvent.change(screen.getByLabelText('Rule condition left expression shape'), { target: { value: 'Ref' } })
    fireEvent.change(screen.getByLabelText('Rule then branch expression shape'), { target: { value: 'Binary' } })
    fireEvent.change(screen.getByLabelText('Rule then branch left operand expression shape'), { target: { value: 'Ref' } })
    fireEvent.change(screen.getByLabelText('Rule then branch right operand literal type'), { target: { value: 'Number' } })
    fireEvent.change(screen.getByLabelText('Rule then branch right operand literal value'), { target: { value: '1' } })
    fireEvent.change(screen.getByLabelText('Rule else branch expression shape'), { target: { value: 'Call' } })
    fireEvent.change(screen.getByLabelText('Rule else branch formula operator'), { target: { value: 'date.today' } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Rule else branch argument 1' }))
    const json = serializeRuleDefinition({ envelope: { id: 'nested', version: '1.0.0', tenant: 'tenant-a', cascadeLayer: 'domain-package', provenance: { kind: 'test' }, requires: [], contract: { major: 1, minor: 0 } }, name: 'Nested', tier: 'JsonLogic', draft: { kind: 'Formula', scope: 'Field', scopeTarget: 'total', outputType: 'Compute', inputs: [{ id: 'amount', ref: 'amount', type: 'Number' }], expression: authored } })
    expect(validateRuleDefinitionJson(json, 'Author').diagnostics).toEqual([])
  })
  it('edits compare values, range bounds, and a real Any catch-all row', () => {
    const changed = vi.fn(); render(<RulesAuthoringEditor {...props({ onChange: changed })} />); fireEvent.click(screen.getByLabelText('Decision table')); fireEvent.click(screen.getByRole('button', { name: 'Add column' })); fireEvent.click(screen.getByRole('button', { name: 'Add row' })); fireEvent.change(screen.getByLabelText('Row 1 column-1 cell kind'), { target: { value: 'Compare' } }); fireEvent.change(screen.getByLabelText('Row 1 column-1 compare value'), { target: { value: '10' } }); expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ rows: [expect.objectContaining({ cells: { 'column-1': { kind: 'Compare', op: '>=', value: '10' } } })] }) })); fireEvent.change(screen.getByLabelText('Row 1 column-1 cell kind'), { target: { value: 'Range' } }); fireEvent.change(screen.getByLabelText('Row 1 column-1 range lower bound'), { target: { value: '1' } }); fireEvent.change(screen.getByLabelText('Row 1 column-1 range upper bound'), { target: { value: '9' } }); fireEvent.click(screen.getByRole('button', { name: 'Add catch-all row' })); expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ draft: expect.objectContaining({ noMatch: { kind: 'CatchAll' }, rows: expect.arrayContaining([expect.objectContaining({ cells: { 'column-1': { kind: 'Any' } } })]) }) }))
  })
  it('exposes immutable pin selection and reuses an intent id for a retry until a matching response arrives', () => {
    const requests: RulesOperationRequest[] = []
    render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }, onOperation: request => { requests.push(request) } })} />)
    fireEvent.change(screen.getByLabelText('Version selection'), { target: { value: 'Pinned' } })
    fireEvent.change(screen.getByLabelText('Pinned version'), { target: { value: 'fixture-v1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(requests).toHaveLength(2)
    expect(requests[1].requestId).toBe(requests[0].requestId)
    expect(requests[1].draft).toEqual(expect.objectContaining({ versionSelection: 'Pinned', pinnedVersionId: 'fixture-v1' }))
  })
  it('retains dirty local edits, replaces distinct identities on discard, and fences an out-of-order response', async () => {
    const changed = vi.fn(); const requests: RulesOperationRequest[] = []; let resolveFirst: ((value: unknown) => void) | undefined; const first = new Promise(resolve => { resolveFirst = resolve }); const view = render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }, onChange: changed, onOperation: request => { requests.push(request); return requests.length === 1 ? first as Promise<never> : undefined } })} />); fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'local' } }); view.rerender(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '2', name: 'server' }, onChange: changed, onOperation: request => { requests.push(request); return undefined } })} />); expect(screen.getByRole('alert')).toHaveTextContent('Revision changed'); fireEvent.click(screen.getByRole('button', { name: 'Keep edits' })); expect(screen.getByLabelText('Rule name')).toHaveValue('local'); fireEvent.click(screen.getByRole('button', { name: 'Preview' })); resolveFirst?.({ requestId: requests[0].requestId, identity: 'amount-rule', expectedRevision: '1', generation: requests[0].generation, outcome: { kind: 'Value', value: 'stale', inputLabel: 'sample', clockUtc: fixture.preview.clockUtc } }); await Promise.resolve(); expect(screen.queryByText(/Value: stale/)).toBeNull(); view.rerender(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'other-rule', expectedRevision: '1', name: 'other' }, onChange: changed, onOperation: vi.fn() })} />); fireEvent.click(screen.getByRole('button', { name: 'Discard edits' })); expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ identity: 'other-rule', name: 'other' }))
  })
  it('advances authoritative revisions and materializes Latest as a concrete immutable pin', async () => {
    const changed = vi.fn(); let request!: RulesOperationRequest
    const view = render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1', versionSelection: 'Latest' }, onChange: changed, onOperation: value => { request = value } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    const materialization = fixture.lifecycle.responses[4].materialization!
    view.rerender(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1', versionSelection: 'Latest' }, onChange: changed, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, authoritative: { identity: 'amount-rule', revision: '2', status: 'Published' }, materialization } })} />)
    await Promise.resolve()
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ expectedRevision: '2', versionSelection: 'Pinned', pinnedVersionId: 'fixture-v1' }))
    expect(screen.getByLabelText('Version selection')).toHaveValue('Pinned')
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ materialization }))
  })
  // T-712: DES-0018 rules-auth-1, -3 and -5 at the editor (rules-auth-2 and -6 are the shared-editor and catch-all tests above).
  it('rules-auth-1: holds exactly the one action the author picks, for every action', () => {
    const requested = vi.fn(); render(<RulesAuthoringEditor {...props({ onOperation: requested })} />)
    const offered = Array.from((screen.getByLabelText('Rule action') as HTMLSelectElement).options).map(option => option.value)
    expect(offered).toEqual(['Visibility', 'Required', 'ReadOnly', 'Validate', 'Compute', 'Presentation', 'Options'])
    for (const action of offered) {
      fireEvent.change(screen.getByLabelText('Rule action'), { target: { value: action } })
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
      expect(requested.mock.lastCall![0].draft.draft.outputType).toBe(action)
      expect(screen.getByLabelText('Rule action')).toHaveValue(action)
    }
  })
  it('rules-auth-3: carries every reference form through producer admission and receives the reference the producer lowered', () => {
    const palette = [{ site: 'rule' as const, returnContract: 'typed value', executionTimeContract: 'preview', palette: fixture.referenceForms.palette }]
    for (const item of fixture.referenceForms.cases) {
      const requested = vi.fn(); const { unmount } = render(<RulesAuthoringEditor {...props({ expressionContracts: palette, onOperation: requested })} />)
      fireEvent.change(screen.getByLabelText('Rule action'), { target: { value: item.action } })
      fireEvent.change(screen.getByLabelText('Rule scope'), { target: { value: item.scope } })
      fireEvent.change(screen.getByLabelText('Target'), { target: { value: item.scopeTarget } })
      // Producer admission refuses an undeclared reference, so the author declares it first.
      fireEvent.click(screen.getByRole('button', { name: 'Add declared input' }))
      fireEvent.change(screen.getByLabelText('Input 1 reference'), { target: { value: item.ref } })
      fireEvent.change(screen.getByLabelText('Rule expression shape'), { target: { value: 'Ref' } })
      fireEvent.change(screen.getByLabelText('Rule reference'), { target: { value: item.ref } })
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
      const draft = requested.mock.lastCall![0].draft.draft
      expect(draft.expression, item.id).toEqual({ kind: 'Ref', name: item.ref })
      const json = serializeRuleDefinition({ envelope: { id: item.id, version: '1.0.0', tenant: 'tenant-a', cascadeLayer: 'domain-package', provenance: { kind: 'test' }, requires: [], contract: { major: 1, minor: 0 } }, name: item.id, tier: 'JsonLogic', draft })
      const admitted = validateRuleDefinitionJson(json, 'Author')
      expect(admitted.diagnostics, item.id).toEqual([])
      expect(admitted.lowered, item.id).toEqual(item.lowered)
      unmount()
    }
  })
  it('rules-auth-20, rules-auth-3: the React lane authors every fixture reference form from the palette generated from the register and Records fields', () => {
    const records: RecordFieldSet = { fields: [{ key: 'total', label: 'total', valueType: 'Number' }, { key: 'x', label: 'x', valueType: 'Number' }, { key: 'z', label: 'z', valueType: 'Number' }, { key: 'f', label: 'f', valueType: 'Number', section: 's' }], tables: [{ key: 'lines', columns: [{ key: 'y', label: 'y', valueType: 'Number' }, { key: 'amount', label: 'amount', valueType: 'Number' }] }] }
    for (const item of fixture.referenceForms.cases) {
      const generated = generatePalette(records, item.scope as RuleScope, item.scopeTarget)
      const requested = vi.fn(); const { unmount } = render(<RulesAuthoringEditor {...props({ expressionContracts: [{ site: 'rule', returnContract: 'typed value', executionTimeContract: 'preview', palette: generated.references }], onOperation: requested })} />)
      fireEvent.change(screen.getByLabelText('Rule action'), { target: { value: item.action } })
      fireEvent.change(screen.getByLabelText('Rule scope'), { target: { value: item.scope } })
      fireEvent.change(screen.getByLabelText('Target'), { target: { value: item.scopeTarget } })
      fireEvent.click(screen.getByRole('button', { name: 'Add declared input' }))
      expect(Array.from((screen.getByLabelText('Input 1 reference') as HTMLSelectElement).options).map(option => option.value), item.id).toContain(item.ref)
      fireEvent.change(screen.getByLabelText('Input 1 reference'), { target: { value: item.ref } })
      fireEvent.change(screen.getByLabelText('Rule expression shape'), { target: { value: 'Ref' } })
      fireEvent.change(screen.getByLabelText('Rule reference'), { target: { value: item.ref } })
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
      const draft = requested.mock.lastCall![0].draft.draft
      const json = serializeRuleDefinition({ envelope: { id: item.id, version: '1.0.0', tenant: 'tenant-a', cascadeLayer: 'domain-package', provenance: { kind: 'test' }, requires: [], contract: { major: 1, minor: 0 } }, name: item.id, tier: 'JsonLogic', draft })
      const admitted = validateRuleDefinitionJson(json, 'Author')
      expect(admitted.diagnostics, item.id).toEqual([])
      expect(admitted.lowered, item.id).toEqual(item.lowered)
      unmount()
    }
  })
  it('rules-auth-20, rules-eng-27: the React call-operator choices are the register authorable built-ins', () => {
    render(<RulesAuthoringEditor {...props()} />)
    fireEvent.change(screen.getByLabelText('Rule expression shape'), { target: { value: 'Call' } })
    expect(Array.from((screen.getByLabelText('Rule formula operator') as HTMLSelectElement).options).map(option => option.value)).toEqual([...formulaCallOps])
  })
  it('rules-auth-5: offers exactly FirstMatch and Priority and round-trips the choice', () => {
    const requested = vi.fn(); render(<RulesAuthoringEditor {...props({ onOperation: requested })} />)
    fireEvent.click(screen.getByLabelText('Decision table'))
    // Fails if a third policy becomes selectable.
    expect(Array.from((screen.getByLabelText('Hit policy') as HTMLSelectElement).options).map(option => option.value)).toEqual(['FirstMatch', 'Priority'])
    for (const policy of ['Priority', 'FirstMatch']) {
      fireEvent.change(screen.getByLabelText('Hit policy'), { target: { value: policy } })
      fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
      expect(requested.mock.lastCall![0].draft.draft.hitPolicy).toBe(policy)
    }
  })
  it('acknowledges a correlated outcome so the next retry receives a new intent id', () => {
    const requests: RulesOperationRequest[] = []
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }
    const view = render(<RulesAuthoringEditor {...props({ value, onOperation: request => { requests.push(request) } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    const first = requests[0]
    view.rerender(<RulesAuthoringEditor {...props({ value, onOperation: request => { requests.push(request) }, outcome: { kind: 'Value', inputLabel: 'sample', clockUtc: fixture.preview.clockUtc, value: 'ready', requestId: first.requestId, identity: first.identity, expectedRevision: first.expectedRevision, generation: first.generation } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(requests[1].requestId).not.toBe(first.requestId)
    expect(screen.getByRole('heading', { name: 'Preview (sample input)' })).toBeInTheDocument()
  })
  // T-740 part 1: DES-0018 §6 authority and producer refusals at the editor, from the fixture shared with the Blazor lane.
  it('deny_all_authority_renders_zero_enabled_publish_controls', () => {
    const requested = vi.fn(); const { container } = render(<RulesAuthoringEditor {...props({ authority: authorityFixture.denyAll.authority, onOperation: requested })} />)
    expect(container.querySelector('form')).toHaveAttribute('data-read-only')
    const lifecycle = Array.from(screen.getByRole('group', { name: 'Rule lifecycle' }).querySelectorAll('button'))
    expect(lifecycle.map(button => button.textContent)).toEqual(['Save draft', 'Preview', 'Publish', 'Archive'])
    expect(lifecycle.filter(button => !(button as HTMLButtonElement).disabled)).toHaveLength(0)
    for (const control of Array.from(container.querySelectorAll('input, select, button'))) expect(control, control.getAttribute('aria-label') ?? control.textContent ?? '').toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(requested).not.toHaveBeenCalled()
  })
  it('three_refusal_payload_renders_exactly_its_code_pointer_refusals', async () => {
    const item = authorityFixture.threeRefusals; let request!: RulesOperationRequest
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }
    const view = render(<RulesAuthoringEditor {...props({ value, authority: item.authority, onOperation: next => { request = next } })} />)
    expect(screen.queryByRole('list', { name: 'Refusals' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect(request.operation).toBe(item.operation)
    view.rerender(<RulesAuthoringEditor {...props({ value, authority: item.authority, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, refusal: { stage: 'author', refusals: item.refusals } } })} />)
    await Promise.resolve()
    const rendered = Array.from(screen.getByRole('list', { name: 'Refusals' }).querySelectorAll('li'))
    expect(item.refusals).toHaveLength(3)
    expect(rendered.map(entry => [entry.getAttribute('data-code'), entry.getAttribute('data-pointer'), entry.textContent])).toEqual(item.refusals.map(refusal => [refusal.code, refusal.pointer, `author: ${refusal.code} at ${refusal.pointer}`]))
  })
  it('host_echo_of_an_accepted_revision_keeps_the_response_refusals_and_outcome', async () => {
    const item = authorityFixture.threeRefusals; let request!: RulesOperationRequest; const changed = vi.fn()
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }
    const view = render(<RulesAuthoringEditor {...props({ value, authority: item.authority, onChange: changed, onOperation: next => { request = next } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    view.rerender(<RulesAuthoringEditor {...props({ value, authority: item.authority, onChange: changed, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, authoritative: { identity: 'amount-rule', revision: '2', status: 'Draft' }, outcome: { kind: 'Value', value: 'kept', inputLabel: 'sample', clockUtc: fixture.preview.clockUtc }, refusal: { stage: 'author', refusals: item.refusals } } })} />)
    await Promise.resolve()
    // The host binds value to what onChange reported.
    view.rerender(<RulesAuthoringEditor {...props({ value: changed.mock.lastCall![0], authority: item.authority, onChange: changed, onOperation: vi.fn() })} />)
    expect(screen.getByRole('list', { name: 'Refusals' }).querySelectorAll('li')).toHaveLength(3)
    expect(screen.getByText(/Value: kept/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('host_revision_change_without_local_edits_clears_the_response_refusals_and_outcome', async () => {
    const item = authorityFixture.threeRefusals; let request!: RulesOperationRequest
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }
    const view = render(<RulesAuthoringEditor {...props({ value, authority: item.authority, onOperation: next => { request = next } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    view.rerender(<RulesAuthoringEditor {...props({ value, authority: item.authority, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, outcome: { kind: 'Value', value: 'stale', inputLabel: 'sample', clockUtc: fixture.preview.clockUtc }, refusal: { stage: 'author', refusals: item.refusals } } })} />)
    await Promise.resolve()
    expect(screen.getByRole('list', { name: 'Refusals' }).querySelectorAll('li')).toHaveLength(3)
    expect(screen.getByText(/Value: stale/)).toBeInTheDocument()
    view.rerender(<RulesAuthoringEditor {...props({ value: { ...value, expectedRevision: '3', name: 'server' }, authority: item.authority, onOperation: vi.fn() })} />)
    expect(screen.getByLabelText('Rule name')).toHaveValue('server')
    expect(screen.queryByRole('list', { name: 'Refusals' })).toBeNull()
    expect(screen.queryByText(/Value: stale/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('each_partial_grant_enables_exactly_its_lifecycle_controls', () => {
    for (const item of authorityFixture.grantCases) {
      const { unmount } = render(<RulesAuthoringEditor {...props({ authority: { granted: item.granted } })} />)
      const enabled = Array.from(screen.getByRole('group', { name: 'Rule lifecycle' }).querySelectorAll('button')).filter(button => !button.disabled).map(button => button.textContent)
      expect(enabled, item.granted.join(',')).toEqual(item.enabled)
      unmount()
    }
  })
  // T-740 authority-and-refusal-completion: T-591's moved publish-once line and DES-0018 §9 A5, A6 and A9, from the fixture shared with the Blazor lane.
  it('one_admitted_publish_control_publishes_exactly_once', () => {
    const item = sliceFixture.publishOnce; const requests: RulesOperationRequest[] = []
    render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }, authority: { granted: item.granted }, onOperation: request => { requests.push(request) } })} />)
    const live = Array.from(screen.getByRole('group', { name: 'Rule lifecycle' }).querySelectorAll('button')).filter(button => !button.disabled)
    expect(live.map(button => button.textContent)).toEqual(item.enabled)
    fireEvent.click(live[0])
    expect(requests.map(request => request.operation)).toEqual([item.operation])
    // Repeating the act on the same snapshot re-sends the same intent, so the producer publishes once.
    fireEvent.click(live[0])
    expect(requests.map(request => [request.operation, request.requestId])).toEqual([[item.operation, requests[0].requestId], [item.operation, requests[0].requestId]])
  })
  it('a5_stage_bearing_refusal_renders_its_stage_and_definition_link', async () => {
    const item = sliceFixture.stageBearing; let request!: RulesOperationRequest
    const definitionLink = vi.fn((target: string) => <a href="#definition">{target}</a>)
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }
    const view = render(<RulesAuthoringEditor {...props({ value, authority: { granted: item.granted }, renderDefinitionLink: definitionLink, onOperation: next => { request = next } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(request.operation).toBe(item.operation)
    view.rerender(<RulesAuthoringEditor {...props({ value, authority: { granted: item.granted }, renderDefinitionLink: definitionLink, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, refusal: item.refusal } })} />)
    await Promise.resolve()
    const list = screen.getByRole('list', { name: 'Refusals' })
    expect(list).toHaveAttribute('data-stage', item.refusal.stage)
    const rendered = Array.from(list.querySelectorAll('li')).map(entry => [entry.getAttribute('data-code'), entry.getAttribute('data-pointer'), entry.getAttribute('data-target'), entry.textContent, entry.querySelector('a')?.textContent ?? null])
    expect(rendered).toEqual(item.expected.map(expected => [expected.code, expected.pointer, expected.definitionTarget, expected.definitionTarget === null ? expected.text : `${expected.text} ${expected.definitionTarget}`, expected.definitionTarget]))
    // An omitted target asks the host for no definition, so nothing hidden is fetched (DES-0014 C3).
    expect([...new Set(definitionLink.mock.calls.map(([target]) => target))]).toEqual(item.expected.flatMap(expected => expected.definitionTarget === null ? [] : [expected.definitionTarget]))
  })
  it('an_empty_refusal_envelope_renders_no_refusal_list', async () => {
    const value = { ...emptyRulesDraft(), identity: 'amount-rule', expectedRevision: '1' }; let request!: RulesOperationRequest
    const view = render(<RulesAuthoringEditor {...props({ value, onOperation: next => { request = next } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    view.rerender(<RulesAuthoringEditor {...props({ value, onOperation: vi.fn(), response: { requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, refusal: { stage: 'publish', refusals: [] } } })} />)
    await Promise.resolve()
    expect(screen.queryByRole('list', { name: 'Refusals' })).toBeNull()
  })
  it('a6_deny_all_authority_with_full_rule_data_renders_read_only_with_no_live_control', () => {
    const item = sliceFixture.adversarial; const requested = vi.fn(); const changed = vi.fn()
    const { container } = render(<RulesAuthoringEditor {...props({ value: adversarialRule(), authority: { granted: item.granted }, catalogue: adversarialCatalogue(), fieldBindings: [item.field], onCatalogueChange: changed, onOperation: requested })} />)
    expect(container.querySelector('form')).toHaveAttribute('data-read-only')
    // The full rule data still renders.
    expect(screen.getByLabelText('Rule name')).toHaveValue(item.loaded.name)
    expect(screen.getByLabelText('Target')).toHaveValue(item.loaded.scopeTarget)
    expect(screen.getByLabelText('Rule action')).toHaveValue(item.loaded.outputType)
    expect(screen.getByLabelText('Rule identity')).toHaveTextContent(item.loaded.identity)
    expect(screen.getByLabelText('Expected revision')).toHaveTextContent(item.loaded.expectedRevision)
    expect(screen.getByRole('button', { name: `Edit ${item.catalogue[2].name}` })).toBeInTheDocument()
    const controls = Array.from(container.querySelectorAll('input, select, textarea, button'))
    expect(controls.length).toBeGreaterThan(item.catalogue.length + 4)
    for (const control of controls) expect(control, control.getAttribute('aria-label') ?? control.textContent ?? '').toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }))
    expect(requested).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
  })
  it('a9_returned_catalogue_renders_every_rule_without_client_filtering', () => {
    const item = sliceFixture.adversarial
    for (const granted of [item.granted, sliceFixture.stageBearing.granted]) {
      const { unmount } = render(<RulesAuthoringEditor {...props({ value: adversarialRule(), authority: { granted }, catalogue: adversarialCatalogue(), fieldBindings: [item.field], onCatalogueChange: vi.fn() })} />)
      const listed = Array.from(screen.getByRole('list', { name: 'Rule catalogue' }).querySelectorAll('li')).map(entry => [entry.getAttribute('data-rule-id'), entry.childNodes[0].textContent])
      expect(listed, granted.join(',')).toEqual(item.catalogue.map(rule => [rule.identity, rule.name]))
      unmount()
    }
  })
  it('rules-auth-16: a field-property checkbox writes and clears an ordinary editable rule in the shared catalogue', () => {
    function Host() {
      const [catalogue, setCatalogue] = useState({ rules: [] as readonly ReturnType<typeof emptyRulesDraft>[] })
      return <RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue, onCatalogueChange: setCatalogue })} />
    }
    render(<Host />)

    fireEvent.click(screen.getByLabelText('Amount is required'))
    expect(screen.getByRole('list', { name: 'Rule catalogue' })).toHaveTextContent('Amount Required')
    expect(screen.getByRole('list', { name: 'Rule catalogue' }).querySelector('[data-rule-id="field.amount.required"]')).toHaveTextContent('Amount Required')
    fireEvent.click(screen.getByRole('button', { name: 'Edit Amount Required' }))
    expect(screen.getByLabelText('Target')).toHaveValue('amount')
    expect(screen.getByLabelText('Rule action')).toHaveValue('Required')

    fireEvent.click(screen.getByLabelText('Amount is required'))
    expect(screen.getByRole('list', { name: 'Rule catalogue' })).toBeEmptyDOMElement()
  })
  it('rules-auth-16: the field-property checkbox is disabled without onCatalogueChange and persists with it', () => {
    const readOnly = render(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue: { rules: [] } })} />)
    expect(screen.getByLabelText('Amount is required')).toBeDisabled()
    readOnly.unmount()

    const onCatalogueChange = vi.fn()
    render(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue: { rules: [] }, onCatalogueChange })} />)
    expect(screen.getByLabelText('Amount is required')).toBeEnabled()
    fireEvent.click(screen.getByLabelText('Amount is required'))
    expect(onCatalogueChange.mock.calls[0][0].rules.map((rule: { identity: string }) => rule.identity)).toEqual(['field.amount.required'])
  })
  it('rules-auth-16: opening one catalogue rule after another with no edits asks nothing', () => {
    const rule = (identity: string, name: string) => ({ ...emptyRulesDraft(), identity, expectedRevision: '1', name })
    function Host() {
      const [value, setValue] = useState(emptyRulesDraft())
      return <RulesAuthoringEditor {...props({ value, onChange: setValue, fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue: { rules: [rule('rule-a', 'Rule A'), rule('rule-b', 'Rule B')] }, onCatalogueChange: vi.fn() })} />
    }
    render(<Host />)

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rule A' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit Rule B' }))

    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Rule name')).toHaveValue('Rule B')
  })
  it('rules-auth-16: discarding a previewed draft for a catalogue rule leaves no stale preview or refusals', async () => {
    const onOperation = async (request: RulesOperationRequest) => ({ requestId: request.requestId, identity: request.identity, expectedRevision: request.expectedRevision, generation: request.generation, outcome: { kind: 'Value' as const, inputLabel: 'sample', clockUtc: '2026-06-30T00:00:00.0000000Z', value: 'stale' }, refusal: { stage: 'author' as const, refusals: [{ code: 'rules.stale', pointer: '/draft' }] } })
    render(<RulesAuthoringEditor {...props({ value: { ...emptyRulesDraft(), identity: 'rule-a', expectedRevision: '1' }, onOperation, fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue: { rules: [{ ...emptyRulesDraft(), identity: 'rule-b', expectedRevision: '1', name: 'Rule B' }] }, onCatalogueChange: vi.fn() })} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'local' } })
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(await screen.findByText(/Value: stale/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Refusals' })).toHaveAttribute('data-stage', 'author')

    fireEvent.click(screen.getByRole('button', { name: 'Edit Rule B' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))

    expect(screen.queryByText(/Value: stale/)).toBeNull()
    expect(screen.queryByRole('list', { name: 'Refusals' })).toBeNull()
  })
  it('rules-auth-16: editing a catalogue rule over a dirty draft keeps the draft on Keep edits and replaces it on Discard edits', () => {
    const catalogue = { rules: [{ ...emptyRulesDraft(), identity: 'field.amount.required', name: 'Amount Required', draft: { ...emptyRulesDraft().draft, scopeTarget: 'amount' } }] }
    render(<RulesAuthoringEditor {...props({ fieldBindings: [{ key: 'amount', label: 'Amount' }], catalogue, onCatalogueChange: vi.fn() })} />)
    fireEvent.change(screen.getByLabelText('Rule name'), { target: { value: 'local' } })

    fireEvent.click(screen.getByRole('button', { name: 'Edit Amount Required' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Editing Amount Required replaces unsaved edits.')
    fireEvent.click(screen.getByRole('button', { name: 'Keep edits' }))
    expect(screen.getByLabelText('Rule name')).toHaveValue('local')
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit Amount Required' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect(screen.getByLabelText('Rule name')).toHaveValue('Amount Required')
    expect(screen.getByLabelText('Target')).toHaveValue('amount')
  })
})
