import { Button } from '@harborline-platform/hlp.ui.button'
import { createFieldPreset, fieldPresetsFor, formulaCallOps, type FormulaCallOp, type RuleDefinitionExpression, type RuleDefinitionFormula, type RuleDefinitionTable, type RuleDefinitionValueType } from '@harborline-software/rule-authoring'
import { useEffect, useRef, useState, type ReactNode } from 'react'

export type RulesOutcomeKind = 'Value' | 'Validity' | 'Visibility' | 'Presentation' | 'Refusal' | 'Pending' | 'Uncomputable'
export type ExpressionSite = 'accept-when' | 'default' | 'rule'
export type RulesExpression = RuleDefinitionExpression
export type RulesRuleDraft = RuleDefinitionFormula | RuleDefinitionTable
export interface RulesExpressionContract { readonly site: ExpressionSite; readonly returnContract: string; readonly executionTimeContract: string; readonly palette: readonly { readonly id: string; readonly label: string; readonly valueType: RuleDefinitionValueType }[] }
export interface RulesReleaseBinding { readonly tenant: string; readonly definitionId: string; readonly versionId: string; readonly winningWatermark: string; readonly canonicalSource: string }
export interface RulesMaterialization { readonly bindings: readonly RulesReleaseBinding[]; readonly canonicalContent: string; readonly contentDigest: string }
export interface RulesDraft { readonly identity: string; readonly expectedRevision: string; readonly name: string; readonly versionSelection: 'Latest' | 'Pinned' | 'Draft'; readonly pinnedVersionId: string; readonly materialization?: RulesMaterialization; readonly draft: RulesRuleDraft }
/** A field the host exposes to Rules field-property controls. */
export interface RulesFieldBinding { readonly key: string; readonly label: string; readonly kind?: RuleDefinitionValueType }
/** The shared catalogue of ordinary editable Rules drafts. */
export interface RulesRuleCatalogue { readonly rules: readonly RulesDraft[] }
/** Host-supplied result of RulesLineage.Build, refreshed when drafts change. */
export interface RulesLineage { readonly consumersOf: Readonly<Record<string, readonly string[]>>; readonly calculationsReadBy: Readonly<Record<string, readonly string[]>>; readonly deadWeight: readonly string[] }
export interface RulesOutcome { readonly kind: RulesOutcomeKind; readonly inputLabel: string; readonly clockUtc: string; readonly requestId?: string; readonly identity?: string; readonly expectedRevision?: string; readonly generation?: number; readonly value?: string; readonly validity?: string; readonly visibility?: string; readonly presentation?: string; readonly code?: string; readonly ruleName?: string; readonly memberName?: string }
export interface RulesOperationRequest { readonly operation: 'save-draft' | 'preview' | 'publish' | 'archive'; readonly requestId: string; readonly identity: string; readonly expectedRevision: string; readonly generation: number; readonly draft: RulesDraft }
export interface RulesAuthoritativeState { readonly identity: string; readonly revision: string; readonly status: 'Draft' | 'Published' | 'Archived' }
export interface RulesOperationResponse { readonly requestId: string; readonly identity: string; readonly expectedRevision: string; readonly generation: number; readonly authoritative?: RulesAuthoritativeState; readonly outcome?: RulesOutcome; readonly materialization?: RulesMaterialization; readonly refusal?: RulesRefusalEnvelope }
/** A producer refusal the editor renders as given: a stable code at an RFC 6901 pointer (DefinitionRefusal). */
export interface RulesRefusal { readonly code: string; readonly pointer: string; readonly target?: string }
/** The lifecycle stage a refusal arose at (rules-eng-28): there is no default stage. */
export type RulesRefusalStage = 'author' | 'publish' | 'install' | 'render'
/** The C3 refusal envelope (DES-0014): one stage and the refusals it carries, rendered as given. */
export interface RulesRefusalEnvelope { readonly stage: RulesRefusalStage; readonly refusals: readonly RulesRefusal[] }
/** The host's Access verdicts over the Rules capability names (DES-0018 §6). The editor asks and never decides: a name absent from `granted` is denied. */
export interface RulesEditorAuthority { readonly granted: readonly string[] }
/** Host-supplied floor bindings for the exact sealed package content being edited. */
export interface RulesFloorPackageContent { readonly requirementId: string; readonly sealedVersion: string; readonly bindings: Readonly<Record<string, readonly { readonly requirementId: string; readonly packageVersion: string; readonly floor: number }[]>> }
export interface RulesFloorRequest { readonly requirementId: string; readonly packageVersion: string; readonly candidate: number }
export interface RulesAuthoringEditorProps { readonly value: RulesDraft; readonly expressionContracts: readonly RulesExpressionContract[]; readonly previewKind: 'sample' | 'real'; readonly outcome?: RulesOutcome; readonly response?: RulesOperationResponse; readonly authority?: RulesEditorAuthority; readonly packageContent?: RulesFloorPackageContent; readonly authorFloor?: (request: RulesFloorRequest) => Promise<{ readonly accepted: boolean; readonly refusal?: RulesRefusalEnvelope }>; readonly fieldBindings?: readonly RulesFieldBinding[]; readonly catalogue?: RulesRuleCatalogue; readonly lineage?: RulesLineage; readonly onCatalogueChange?: (catalogue: RulesRuleCatalogue) => void; /** Renders the definition link for a refusal's `target`; the host derives the link (C3). Called only when a refusal carries a target. */ readonly renderDefinitionLink?: (target: string) => ReactNode; readonly onChange: (value: RulesDraft) => void; readonly onOperation: (request: RulesOperationRequest) => void | RulesOperationResponse | Promise<void | RulesOperationResponse> }
export interface GuidedExpressionEditorProps { readonly site: ExpressionSite; readonly value: RulesExpression | null; readonly contract?: RulesExpressionContract; readonly onChange: (expression: RulesExpression) => void; readonly label?: string }

// Generated from the R1 built-in register (rules-eng-27), never a hand list.
const formulaOperators = formulaCallOps
const actions = ['Visibility', 'Required', 'ReadOnly', 'Validate', 'Compute', 'Presentation', 'Options'] as const
const scopes = ['Field', 'Section', 'Schema', 'Row', 'Table'] as const
const compareOperators = ['==', '!=', '>', '>=', '<', '<='] as const
let intentSequence = 0

const emptyFormula = (): RuleDefinitionFormula => ({ kind: 'Formula', scope: 'Field', scopeTarget: '', outputType: 'Compute', inputs: [], expression: { kind: 'Literal', value: '', valueType: 'Text' } })
const emptyTable = (): RuleDefinitionTable => ({ kind: 'Table', scope: 'Field', scopeTarget: '', outputType: 'Compute', hitPolicy: 'FirstMatch', columns: [], rows: [], noMatch: { kind: 'Default', value: '' } })
export const emptyRulesDraft = (): RulesDraft => ({ identity: '', expectedRevision: '', name: '', versionSelection: 'Draft', pinnedVersionId: '', draft: emptyFormula() })
const literal = (): RuleDefinitionExpression => ({ kind: 'Literal', value: '', valueType: 'Text' })
const revisionKey = (value: RulesDraft) => `${value.identity}\u0000${value.expectedRevision}\u0000${value.materialization?.contentDigest ?? ''}`
const requestKey = (operation: RulesOperationRequest['operation'], value: RulesDraft, generation: number) => `${operation}\u0000${value.identity}\u0000${value.expectedRevision}\u0000${generation}`
const outcomeText = (value?: RulesOutcome) => {
  if (!value) return 'No preview has run.'
  const subject = [value.ruleName, value.memberName].filter(Boolean).join(' / ')
  const evidence = `${value.inputLabel} @ ${value.clockUtc}`
  const result = value.kind === 'Value' ? `Value: ${value.value ?? ''}` : value.kind === 'Validity' ? `Validity: ${value.validity ?? ''}` : value.kind === 'Visibility' ? `Visibility: ${value.visibility ?? ''}` : value.kind === 'Presentation' ? `Presentation: ${value.presentation ?? ''}` : value.kind === 'Pending' ? 'Preview pending.' : `${value.kind === 'Uncomputable' ? 'Uncomputable' : 'Refused'}: ${value.code ?? 'rule.uncomputable'}`
  return `${subject ? `${subject}: ` : ''}${result} (${evidence})`
}
// Mirrors RulesPermissions: preview evaluates over records, so it needs evaluate-explain paired with records:read.
const operationPermissions: Record<RulesOperationRequest['operation'], readonly string[]> = { 'save-draft': ['rules:author'], preview: ['rules:evaluate-explain', 'records:read'], publish: ['rules:publish'], archive: ['rules:author'] }
const fieldCheckboxes = [{ id: 'required', label: 'required', action: 'Required', value: 'true' }, { id: 'readOnly', label: 'read only', action: 'ReadOnly', value: 'true' }, { id: 'hidden', label: 'hidden', action: 'Visibility', value: 'false' }] as const
type FieldCheckbox = typeof fieldCheckboxes[number]
const fieldRuleIdentity = (field: RulesFieldBinding, checkbox: FieldCheckbox) => `field.${field.key}.${checkbox.id}`
const fieldCheckboxRule = (field: RulesFieldBinding, checkbox: FieldCheckbox): RulesDraft => ({ identity: fieldRuleIdentity(field, checkbox), expectedRevision: '', name: `${field.label} ${checkbox.action}`, versionSelection: 'Draft', pinnedVersionId: '', draft: { kind: 'Formula', scope: 'Field', scopeTarget: field.key, outputType: checkbox.action, inputs: [], expression: { kind: 'Literal', value: checkbox.value, valueType: 'Boolean' } } })

const renameSelf = (expression: RulesExpression, key: string): RulesExpression => {
  switch (expression.kind) {
    case 'Ref': return expression.name === 'self' ? { ...expression, name: key } : expression
    case 'Binary': return { ...expression, left: renameSelf(expression.left, key), right: renameSelf(expression.right, key) }
    case 'Call': return { ...expression, args: expression.args.map(arg => renameSelf(arg, key)) }
    case 'If': return { ...expression, when: { ...expression.when, left: renameSelf(expression.when.left, key), right: renameSelf(expression.when.right, key) }, then: renameSelf(expression.then, key), else: renameSelf(expression.else, key) }
    default: return expression
  }
}
const readsSelf = (expression: RulesExpression | null): boolean => {
  if (!expression) return false
  switch (expression.kind) {
    case 'Ref': return expression.name === 'self'
    case 'Call': return expression.args.some(arg => readsSelf(arg) || ((expression.op === 'missing' || expression.op === 'missing_some') && arg.kind === 'Literal' && arg.valueType === 'Text' && arg.value === 'self'))
    case 'Binary': return readsSelf(expression.left) || readsSelf(expression.right)
    case 'If': return readsSelf(expression.when.left) || readsSelf(expression.when.right) || readsSelf(expression.then) || readsSelf(expression.else)
    default: return false
  }
}
const isFieldCheck = (draft: RulesRuleDraft): boolean => draft.kind === 'Formula' && draft.scope === 'Field' && draft.outputType === 'Validate' && readsSelf(draft.expression)
const hasMissingCall = (expression: RulesExpression | null): boolean => {
  if (!expression) return false
  switch (expression.kind) {
    case 'Call': return expression.op === 'missing' || expression.op === 'missing_some' || expression.args.some(hasMissingCall)
    case 'Binary': return hasMissingCall(expression.left) || hasMissingCall(expression.right)
    case 'If': return hasMissingCall(expression.when.left) || hasMissingCall(expression.when.right) || hasMissingCall(expression.then) || hasMissingCall(expression.else)
    default: return false
  }
}
const promote = (rule: RulesDraft): RulesDraft => {
  if (rule.draft.kind !== 'Formula' || rule.draft.scope !== 'Field') return rule
  const key = `field.${rule.draft.scopeTarget}`
  return { ...rule, draft: { ...rule.draft, inputs: rule.draft.inputs.map(input => input.ref === 'self' ? { ...input, id: key, ref: key } : input), expression: rule.draft.expression && renameSelf(rule.draft.expression, key) } }
}

/** Shared guided expression control used by rule, accept-when, and default-value hosts. */
export function GuidedExpressionEditor({ site, value, contract, onChange, label: suppliedLabel }: GuidedExpressionEditorProps) {
  const label = suppliedLabel ?? (site === 'accept-when' ? 'Accept when' : site === 'default' ? 'Default value' : 'Rule')
  const expression = value ?? literal()
  const setShape = (kind: string) => onChange(kind === 'Ref' ? { kind: 'Ref', name: contract?.palette[0]?.id ?? '' } : kind === 'Call' ? { kind: 'Call', op: 'cat', args: [literal()] } : kind === 'Binary' ? { kind: 'Binary', op: '+', left: literal(), right: literal() } : kind === 'If' ? { kind: 'If', when: { op: '==', left: literal(), right: literal() }, then: literal(), else: literal() } : literal())
  return <fieldset className="hl-rules-authoring__expression">
    <legend>{label} expression</legend><p>Returns {contract?.returnContract ?? 'a producer value'}; runs at {contract?.executionTimeContract ?? 'producer time'}.</p>
    <label>{label} expression shape<select aria-label={`${label} expression shape`} value={expression.kind} onChange={event => setShape(event.currentTarget.value)}><option value="Literal">Typed literal</option><option value="Ref">Declared reference</option><option value="Call">Closed operator call</option><option value="Binary">Binary operator</option><option value="If">Conditional</option></select></label>
    {expression.kind === 'Literal' && <><label>Literal value<input aria-label={`${label} literal value`} value={expression.value} onChange={event => onChange({ ...expression, value: event.currentTarget.value })} /></label><label>Literal type<select aria-label={`${label} literal type`} value={expression.valueType} onChange={event => onChange({ ...expression, valueType: event.currentTarget.value as RuleDefinitionValueType })}>{(['Text', 'Number', 'Boolean'] as const).map(type => <option key={type}>{type}</option>)}</select></label></>}
    {expression.kind === 'Ref' && <label>Reference<select aria-label={`${label} reference`} value={expression.name} onChange={event => onChange({ ...expression, name: event.currentTarget.value })}>{expression.name && !contract?.palette.some(item => item.id === expression.name) && <option value={expression.name}>{expression.name}</option>}{(contract?.palette ?? []).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>}
    {expression.kind === 'Call' && <><label>Formula operator<select aria-label={`${label} formula operator`} value={expression.op} onChange={event => onChange({ ...expression, op: event.currentTarget.value as FormulaCallOp })}>{formulaOperators.map(operator => <option key={operator}>{operator}</option>)}</select></label><div aria-label={`${label} call arguments`}>{expression.args.map((argument, index) => <div key={index}><GuidedExpressionEditor site={site} label={`${label} argument ${index + 1}`} value={argument} contract={contract} onChange={next => onChange({ ...expression, args: expression.args.map((item, current) => current === index ? next : item) })} /><Button type="button" intent="secondary" size="sm" onClick={() => onChange({ ...expression, args: expression.args.filter((_, current) => current !== index) })}>Remove {label} argument {index + 1}</Button></div>)}</div><Button type="button" intent="secondary" size="sm" onClick={() => onChange({ ...expression, args: [...expression.args, literal()] })}>Add argument</Button></>}
    {expression.kind === 'Binary' && <><label>Binary operator<select aria-label={`${label} binary operator`} value={expression.op} onChange={event => onChange({ ...expression, op: event.currentTarget.value as typeof expression.op })}>{(['+', '-', '*', '/'] as const).map(operator => <option key={operator}>{operator}</option>)}</select></label><GuidedExpressionEditor site={site} label={`${label} left operand`} value={expression.left} contract={contract} onChange={left => onChange({ ...expression, left })} /><GuidedExpressionEditor site={site} label={`${label} right operand`} value={expression.right} contract={contract} onChange={right => onChange({ ...expression, right })} /></>}
    {expression.kind === 'If' && <><label>Condition operator<select aria-label={`${label} condition operator`} value={expression.when.op} onChange={event => onChange({ ...expression, when: { ...expression.when, op: event.currentTarget.value as typeof expression.when.op } })}>{compareOperators.map(operator => <option key={operator}>{operator}</option>)}</select></label><GuidedExpressionEditor site={site} label={`${label} condition left`} value={expression.when.left} contract={contract} onChange={left => onChange({ ...expression, when: { ...expression.when, left } })} /><GuidedExpressionEditor site={site} label={`${label} condition right`} value={expression.when.right} contract={contract} onChange={right => onChange({ ...expression, when: { ...expression.when, right } })} /><GuidedExpressionEditor site={site} label={`${label} then branch`} value={expression.then} contract={contract} onChange={then => onChange({ ...expression, then })} /><GuidedExpressionEditor site={site} label={`${label} else branch`} value={expression.else} contract={contract} onChange={next => onChange({ ...expression, else: next })} /></>}
  </fieldset>
}

export function RulesAuthoringEditor(props: RulesAuthoringEditorProps) {
  const [value, setValue] = useState(props.value); const [incoming, setIncoming] = useState<{ draft: RulesDraft; reason: string }>(); const [result, setResult] = useState<RulesOutcome | undefined>(props.outcome); const [refusal, setRefusal] = useState<RulesRefusalEnvelope>()
  const nameInput = useRef<HTMLInputElement>(null); const focusName = useRef(false); const [promotionNotice, setPromotionNotice] = useState('')
  useEffect(() => { if (focusName.current) { focusName.current = false; nameInput.current?.focus() } })
  const dirty = useRef(false); const generation = useRef(0); const latest = useRef(value); const intentIds = useRef(new Map<string, string>()); const outstanding = useRef(new Set<string>())
  useEffect(() => { latest.current = value }, [value])
  useEffect(() => { if (revisionKey(props.value) === revisionKey(latest.current)) return; if (dirty.current) setIncoming({ draft: props.value, reason: 'Revision changed.' }); else { generation.current++; latest.current = props.value; setValue(props.value); setResult(undefined); setRefusal(undefined) } }, [props.value])
  const acceptResponse = (response?: RulesOperationResponse) => {
    if (!response || !outstanding.current.has(response.requestId) || response.identity !== latest.current.identity || response.expectedRevision !== latest.current.expectedRevision || response.generation !== generation.current) return
    outstanding.current.delete(response.requestId); for (const [key, id] of intentIds.current) if (id === response.requestId) intentIds.current.delete(key)
    if (response.outcome) setResult(response.outcome)
    setRefusal(response.refusal)
    if (response.authoritative || response.materialization) {
      const binding = response.materialization?.bindings.find(item => item.definitionId === (response.authoritative?.identity ?? latest.current.identity)) ?? response.materialization?.bindings[0]
      const next: RulesDraft = { ...latest.current, identity: response.authoritative?.identity ?? latest.current.identity, expectedRevision: response.authoritative?.revision ?? latest.current.expectedRevision, materialization: response.materialization ?? latest.current.materialization, ...(binding ? { versionSelection: 'Pinned', pinnedVersionId: binding.versionId } : {}) }
      dirty.current = false; latest.current = next; setValue(next); props.onChange(next)
    }
  }
  useEffect(() => { acceptResponse(props.response) }, [props.response])
  useEffect(() => { if (!props.outcome) return; if (!props.outcome.requestId && outstanding.current.size === 0) setResult(props.outcome); else if (props.outcome.requestId && outstanding.current.has(props.outcome.requestId) && props.outcome.identity === latest.current.identity && props.outcome.expectedRevision === latest.current.expectedRevision && props.outcome.generation === generation.current) { outstanding.current.delete(props.outcome.requestId); for (const [key, id] of intentIds.current) if (id === props.outcome.requestId) intentIds.current.delete(key); setResult(props.outcome) } }, [props.outcome])
  const change = (next: RulesDraft) => { dirty.current = true; generation.current++; latest.current = next; setValue(next); setResult(undefined); setRefusal(undefined); props.onChange(next) }
  const updateDraft = (draft: RulesRuleDraft) => change({ ...latest.current, draft })
  // A dirty draft is never replaced silently: the catalogue rule waits behind the same Keep/Discard choice as a changed revision.
  // A clean replacement: the loaded draft is the new baseline, so nothing earlier (preview, refusals, requests) survives.
  // Loading replaces the controls the author used to get here (T-730 Terra finding 5), so focus moves to the loaded rule's name.
  const load = (next: RulesDraft) => { focusName.current = true; dirty.current = false; generation.current++; latest.current = next; setValue(next); setIncoming(undefined); setResult(undefined); setRefusal(undefined); outstanding.current.clear(); intentIds.current.clear(); props.onChange(next) }
  const editRule = (rule: RulesDraft) => { if (dirty.current) setIncoming({ draft: rule, reason: `Editing ${rule.name} replaces unsaved edits.` }); else load(rule) }
  const formula = value.draft.kind === 'Formula' ? value.draft : undefined; const table = value.draft.kind === 'Table' ? value.draft : undefined; const contract = props.expressionContracts.find(item => item.site === 'rule')
  const toggleFieldCheckbox = (field: RulesFieldBinding, checkbox: FieldCheckbox, checked: boolean) => {
    if (!props.catalogue || !props.onCatalogueChange) return
    const identity = fieldRuleIdentity(field, checkbox)
    const without = props.catalogue.rules.filter(rule => rule.identity !== identity)
    props.onCatalogueChange({ rules: checked ? [...without, fieldCheckboxRule(field, checkbox)] : without })
  }
  const promoteRule = (rule: RulesDraft) => {
    if (!props.catalogue || !props.onCatalogueChange) return
    const loaded = rule.identity === latest.current.identity
    if (loaded && dirty.current) { setRefusal({ stage: 'author', refusals: [{ code: 'rule.promote.unsaved_edits', pointer: '/draft' }] }); return }
    const source = loaded ? latest.current : rule
    if (!isFieldCheck(source.draft)) { setRefusal({ stage: 'author', refusals: [{ code: 'rule.promote.ineligible', pointer: '/draft' }] }); return }
    if (source.draft.kind === 'Formula' && hasMissingCall(source.draft.expression)) { setRefusal({ stage: 'author', refusals: [{ code: 'rule.promote.missing_call', pointer: '/draft' }] }); return }
    const next = promote(source)
    props.onCatalogueChange({ rules: props.catalogue.rules.map(item => item.identity === rule.identity ? next : item) })
    if (loaded) change(next)
    focusName.current = true; setPromotionNotice(`Promoted ${rule.name}.`)
  }
  // Without an authority the host gates elsewhere; with one, an ungranted operation's control renders disabled. The producer still enforces the gate (T-591).
  const allowed = (operation: RulesOperationRequest['operation']) => !props.authority || operationPermissions[operation].every(permission => props.authority!.granted.includes(permission))
  const readOnly = !allowed('save-draft')
  const request = async (operation: RulesOperationRequest['operation']) => { const snapshot = latest.current; const requestGeneration = generation.current; const key = requestKey(operation, snapshot, requestGeneration); const requestId = intentIds.current.get(key) ?? `${snapshot.identity || 'new'}:${snapshot.expectedRevision || 'open'}:${operation}:${++intentSequence}`; intentIds.current.set(key, requestId); outstanding.current.add(requestId); const response = await props.onOperation({ operation, requestId, identity: snapshot.identity, expectedRevision: snapshot.expectedRevision, generation: requestGeneration, draft: snapshot }) as RulesOperationResponse | undefined; acceptResponse(response) }
  const body = <>
    <header className="hl-rules-authoring__header"><label>Rule name<input ref={nameInput} aria-label="Rule name" value={value.name} onChange={event => change({ ...value, name: event.currentTarget.value })} /></label><label>Target<input aria-label="Target" value={value.draft.scopeTarget} onChange={event => updateDraft({ ...value.draft, scopeTarget: event.currentTarget.value })} /></label><label>Action<select aria-label="Rule action" value={value.draft.outputType} onChange={event => updateDraft({ ...value.draft, outputType: event.currentTarget.value as typeof value.draft.outputType })}>{actions.map(action => <option key={action}>{action}</option>)}</select></label><label>Scope<select aria-label="Rule scope" value={value.draft.scope} onChange={event => updateDraft({ ...value.draft, scope: event.currentTarget.value as typeof value.draft.scope })}>{scopes.map(scope => <option key={scope}>{scope}</option>)}</select></label><label>Version selection<select aria-label="Version selection" value={value.versionSelection} onChange={event => change({ ...value, versionSelection: event.currentTarget.value as RulesDraft['versionSelection'] })}><option>Draft</option><option>Latest</option><option>Pinned</option></select></label>{value.versionSelection === 'Pinned' && <label>Pinned version<input aria-label="Pinned version" value={value.pinnedVersionId} onChange={event => change({ ...value, pinnedVersionId: event.currentTarget.value })} /></label>}<output aria-label="Rule identity">{value.identity || 'New rule'}</output><output aria-label="Expected revision">{value.expectedRevision || 'New revision'}</output>{value.materialization && <output aria-label="Materialization">{value.materialization.bindings.map(binding => `${binding.definitionId}@${binding.versionId} (${binding.winningWatermark})`).join(', ')}</output>}</header>
    <fieldset><legend>Rule shape</legend><label><input aria-label="Formula" type="radio" name="rule-shape" checked={!!formula} onChange={() => updateDraft({ ...emptyFormula(), scope: value.draft.scope, scopeTarget: value.draft.scopeTarget, outputType: value.draft.outputType })} />Formula</label><label><input aria-label="Decision table" type="radio" name="rule-shape" checked={!!table} onChange={() => updateDraft({ ...emptyTable(), scope: value.draft.scope, scopeTarget: value.draft.scopeTarget, outputType: value.draft.outputType })} />Decision table</label></fieldset>
    {formula && <FormulaEditor value={formula} contract={contract} onChange={updateDraft} />}{table && <DecisionTableEditor value={table} contract={contract} onChange={updateDraft} />}
    {props.catalogue && props.fieldBindings && <><fieldset><legend>Field properties</legend>{props.fieldBindings.map(field => <div key={field.key}>{field.kind && fieldPresetsFor(field.kind).map(preset => <Button key={preset} type="button" intent="secondary" size="sm" disabled={!props.onCatalogueChange || props.catalogue!.rules.some(rule => rule.identity === `field.${field.key}.${preset}`)} onClick={() => { const identity = `field.${field.key}.${preset}`; if (props.catalogue!.rules.some(rule => rule.identity === identity)) return; const document = createFieldPreset({ id: identity, version: '', tenant: '', cascadeLayer: '', provenance: {}, requires: [] }, field.key, field.kind!, preset); props.onCatalogueChange?.({ rules: [...props.catalogue!.rules, { ...emptyRulesDraft(), identity, name: document.name, draft: document.draft }] }) }}>Apply {preset} to {field.label}</Button>)}{fieldCheckboxes.map(checkbox => <label key={checkbox.id}><input aria-label={`${field.label} is ${checkbox.label}`} type="checkbox" checked={props.catalogue!.rules.some(rule => rule.identity === fieldRuleIdentity(field, checkbox))} disabled={!props.onCatalogueChange} onChange={event => toggleFieldCheckbox(field, checkbox, event.currentTarget.checked)} />{field.label} is {checkbox.label}</label>)}</div>)}</fieldset><section aria-label="Rule catalogue"><h2>Rule catalogue</h2><ul aria-label="Rule catalogue">{props.catalogue.rules.map(rule => <li key={rule.identity} data-rule-id={rule.identity}>{rule.name}<Button type="button" intent="secondary" size="sm" onClick={() => editRule(rule)}>Edit {rule.name}</Button></li>)}</ul></section></>}
    <div role="status" aria-label="Promotion status">{promotionNotice}</div>
    {props.catalogue && <section aria-label="Field check promotion">{props.catalogue.rules.filter(rule => isFieldCheck(rule.draft)).map(rule => <Button key={rule.identity} type="button" intent="secondary" size="sm" disabled={!props.onCatalogueChange} onClick={() => promoteRule(rule)}>Promote {rule.name}</Button>)}</section>}
    {props.lineage && props.catalogue && <section aria-label="Calculation lineage"><h2>Calculation lineage</h2><p>Lineage covers field calculations.</p>{(() => { const refused = props.catalogue!.rules.filter(rule => !Object.hasOwn(props.lineage!.calculationsReadBy, rule.identity)); return refused.length > 0 && <p>Not counted because the rule is refused: {refused.map(rule => rule.name || rule.identity).join(', ')}</p> })()}{Object.entries(props.lineage.consumersOf).map(([id, consumers]) => { const calculation = props.catalogue!.rules.find(rule => rule.identity === id); return <div key={id}><h3>{calculation?.name ?? id}</h3>{calculation && <Button type="button" intent="secondary" size="sm" onClick={() => editRule(calculation)}>Edit calculation {calculation.name}</Button>}<p>{consumers.length} consumers{props.lineage!.deadWeight.includes(id) ? ' — unreferenced calculation' : ''}</p><ul>{consumers.map(consumer => { const rule = props.catalogue!.rules.find(item => item.identity === consumer); return <li key={consumer}>{rule ? <Button type="button" intent="secondary" size="sm" onClick={() => editRule(rule)}>Edit {rule.name}</Button> : consumer}</li> })}</ul></div> })}<h3>Calculations read by {value.name || value.identity}</h3><ul>{(Object.hasOwn(props.lineage.calculationsReadBy, value.identity) ? props.lineage.calculationsReadBy[value.identity] : []).map(id => { const rule = props.catalogue!.rules.find(item => item.identity === id); return <li key={id}>{rule ? <Button type="button" intent="secondary" size="sm" onClick={() => editRule(rule)}>Edit {rule.name}</Button> : id}</li> })}</ul></section>}
  </>
  return <form className="hl-rules-authoring" data-read-only={readOnly ? '' : undefined} onSubmit={event => event.preventDefault()}>
    {readOnly ? <fieldset className="hl-rules-authoring__read-only" disabled>{body}</fieldset> : body}
    {props.packageContent && props.authority?.granted.includes('rules:author-floor') && <FloorEditor key={JSON.stringify(props.packageContent)} content={props.packageContent} authority={props.authority} authorFloor={props.authorFloor} renderDefinitionLink={props.renderDefinitionLink} />}
    <div className="hl-rules-authoring__actions" role="group" aria-label="Rule lifecycle"><Button type="button" disabled={!allowed('save-draft')} onClick={() => void request('save-draft')}>Save draft</Button><Button type="button" disabled={!allowed('preview')} onClick={() => void request('preview')}>Preview</Button><Button type="button" disabled={!allowed('publish')} onClick={() => void request('publish')}>Publish</Button><Button type="button" disabled={!allowed('archive')} onClick={() => void request('archive')}>Archive</Button></div>
    {refusal && refusal.refusals.length > 0 && <ul className="hl-rules-authoring__refusals" aria-label="Refusals" data-stage={refusal.stage}>{refusal.refusals.map((item, index) => <li key={index} data-code={item.code} data-pointer={item.pointer} data-target={item.target}>{`${refusal.stage}: ${item.code} at ${item.pointer}`}{item.target !== undefined && props.renderDefinitionLink && <> {props.renderDefinitionLink(item.target)}</>}</li>)}</ul>}
    {incoming && <aside role="alert">{incoming.reason}<Button type="button" onClick={() => setIncoming(undefined)}>Keep edits</Button><Button type="button" onClick={() => load(incoming.draft)}>Discard edits</Button></aside>}<aside className="hl-rules-authoring__preview" aria-live="polite"><h2>Preview ({result?.inputLabel ?? (props.previewKind === 'real' ? 'real' : 'sample')} input)</h2><p>{outcomeText(result)}</p></aside>
  </form>
}

function findFloorBinding(content: RulesFloorPackageContent) {
  const entries = content.bindings && Object.hasOwn(content.bindings, content.requirementId) ? content.bindings[content.requirementId] : undefined
  return typeof content.requirementId === 'string' && content.requirementId !== '' && typeof content.sealedVersion === 'string' && content.sealedVersion !== '' && Array.isArray(entries) && entries.length === 1 && entries[0]?.requirementId === content.requirementId && entries[0].packageVersion === content.sealedVersion && Number.isInteger(entries[0].floor) && entries[0].floor >= -2147483648 && entries[0].floor <= 2147483647 ? entries[0] : undefined
}
function FloorEditor({ content, authority, authorFloor, renderDefinitionLink }: { content: RulesFloorPackageContent; authority: RulesEditorAuthority; authorFloor?: RulesAuthoringEditorProps['authorFloor']; renderDefinitionLink?: RulesAuthoringEditorProps['renderDefinitionLink'] }) {
  const binding = findFloorBinding(content)
  const [candidate, setCandidate] = useState(binding ? String(binding.floor) : '')
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ readonly accepted: boolean; readonly refusal?: RulesRefusalEnvelope }>()
  const sequence = useRef(0)
  const current = useRef({ content, authority })
  current.current = { content, authority }
  const submitFloor = async () => {
    const version = ++sequence.current
    if (!findFloorBinding(content) || !content.requirementId || !authorFloor || !authority.granted.includes('rules:author-floor')) { setError(`Cannot author floor for ${content.requirementId}: binding unavailable.`); setResult(undefined); return }
    const value = Number(candidate)
    if (!/^-?\d+$/.test(candidate) || !Number.isInteger(value) || value < -2147483648 || value > 2147483647) { setError(`Invalid floor for ${content.requirementId}.`); setResult(undefined); return }
    setError(''); setResult(undefined)
    const snapshot = JSON.stringify(content)
    const isCurrent = () => version === sequence.current && snapshot === JSON.stringify(current.current.content) && current.current.authority.granted.includes('rules:author-floor')
    try {
      const response = await authorFloor({ requirementId: content.requirementId, packageVersion: content.sealedVersion, candidate: value })
      if (isCurrent()) setResult(response)
    } catch {
      if (isCurrent()) setError(`Floor authoring failed for ${content.requirementId}. Try again.`)
    }
  }
  return <fieldset><legend>Safety floor</legend><label>Floor for {content.requirementId}<input aria-label={`Floor for ${content.requirementId}`} type="number" step="1" value={candidate} onChange={event => { sequence.current++; setCandidate(event.currentTarget.value); setResult(undefined) }} /></label><Button type="button" onClick={() => void submitFloor()}>Set floor for {content.requirementId}</Button>{error && <p role="alert">{error}</p>}{result?.accepted && !result.refusal && <p role="status">Floor accepted.</p>}{result?.refusal && <ul className="hl-rules-authoring__refusals" aria-label="Refusals" data-stage={result.refusal.stage}>{result.refusal.refusals.map((item, index) => <li key={index} data-code={item.code} data-pointer={item.pointer} data-target={item.target}>{`${result.refusal!.stage}: ${item.code} at ${item.pointer}`}{item.target !== undefined && renderDefinitionLink && <> {renderDefinitionLink(item.target)}</>}</li>)}</ul>}</fieldset>
}

function FormulaEditor({ value, contract, onChange }: { value: RuleDefinitionFormula; contract?: RulesExpressionContract; onChange: (value: RuleDefinitionFormula) => void }) {
  return <><fieldset><legend>Declared inputs</legend>{value.inputs.map((input, index) => <div key={input.id}><label>Input {index + 1} reference<select aria-label={`Input ${index + 1} reference`} value={input.ref} onChange={event => onChange({ ...value, inputs: value.inputs.map((item, current) => current === index ? { ...item, ref: event.currentTarget.value } : item) })}>{input.ref && !contract?.palette.some(item => item.id === input.ref) && <option value={input.ref}>{input.ref}</option>}{(contract?.palette ?? []).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>Input {index + 1} type<select aria-label={`Input ${index + 1} type`} value={input.type} onChange={event => onChange({ ...value, inputs: value.inputs.map((item, current) => current === index ? { ...item, type: event.currentTarget.value as RuleDefinitionValueType } : item) })}>{(['Number', 'Text', 'Boolean'] as const).map(type => <option key={type}>{type}</option>)}</select></label></div>)}<Button type="button" intent="secondary" size="sm" onClick={() => onChange({ ...value, inputs: [...value.inputs, { id: contract?.palette[0]?.id ?? `input-${value.inputs.length + 1}`, ref: contract?.palette[0]?.id ?? '', type: contract?.palette[0]?.valueType ?? 'Number' }] })}>Add declared input</Button></fieldset><GuidedExpressionEditor site="rule" value={value.expression} contract={contract} onChange={expression => onChange({ ...value, expression })} /></>
}

function DecisionTableEditor({ value, contract, onChange }: { value: RuleDefinitionTable; contract?: RulesExpressionContract; onChange: (value: RuleDefinitionTable) => void }) {
  type Cell = RuleDefinitionTable['rows'][number]['cells'][string]
  const setCell = (rowIndex: number, columnId: string, cell: Cell) => onChange({ ...value, rows: value.rows.map((row, index) => index === rowIndex ? { ...row, cells: { ...row.cells, [columnId]: cell } } : row) })
  const addRow = (catchAll = false) => onChange({ ...value, noMatch: catchAll ? { kind: 'CatchAll' } : value.noMatch, rows: [...value.rows, { id: `${catchAll ? 'catch-all' : 'row'}-${value.rows.length + 1}`, cells: Object.fromEntries(value.columns.map(column => [column.id, { kind: 'Any' }])), output: '', priority: value.rows.length + 1 }] })
  return <fieldset><legend>Decision table</legend><label>Hit policy<select aria-label="Hit policy" value={value.hitPolicy} onChange={event => onChange({ ...value, hitPolicy: event.currentTarget.value as RuleDefinitionTable['hitPolicy'] })}><option>FirstMatch</option><option>Priority</option></select></label><div className="hl-rules-authoring__columns">{value.columns.map((column, index) => <div key={column.id}><label>Column {index + 1} input<select aria-label={`Column ${index + 1} input`} value={column.input} onChange={event => onChange({ ...value, columns: value.columns.map((item, current) => current === index ? { ...item, input: event.currentTarget.value } : item) })}>{(contract?.palette ?? []).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><label>Column {index + 1} type<select aria-label={`Column ${index + 1} type`} value={column.valueType} onChange={event => onChange({ ...value, columns: value.columns.map((item, current) => current === index ? { ...item, valueType: event.currentTarget.value as RuleDefinitionValueType } : item) })}>{(['Number', 'Text', 'Boolean'] as const).map(type => <option key={type}>{type}</option>)}</select></label></div>)}</div><div className="hl-rules-authoring__table-scroll" role="region" aria-label="Decision table"><table><thead><tr><th>Output</th><th>Priority</th>{value.columns.map(column => <th key={column.id}>{column.input || column.id}</th>)}</tr></thead><tbody>{value.rows.map((row, rowIndex) => <tr key={row.id} data-catch-all={value.columns.length > 0 && value.columns.every(column => row.cells[column.id]?.kind === 'Any') ? '' : undefined}><td><input aria-label={`Row ${rowIndex + 1} output`} value={row.output} onChange={event => onChange({ ...value, rows: value.rows.map((candidate, index) => index === rowIndex ? { ...candidate, output: event.currentTarget.value } : candidate) })} /></td><td><input type="number" aria-label={`Row ${rowIndex + 1} priority`} value={row.priority} onChange={event => onChange({ ...value, rows: value.rows.map((candidate, index) => index === rowIndex ? { ...candidate, priority: Number(event.currentTarget.value) } : candidate) })} /></td>{value.columns.map(column => <DecisionCellEditor key={column.id} cell={row.cells[column.id] ?? { kind: 'Any' }} rowIndex={rowIndex} columnId={column.id} setCell={setCell} />)}</tr>)}</tbody></table></div><Button type="button" onClick={() => { const item = contract?.palette[0]; onChange({ ...value, columns: [...value.columns, { id: `column-${value.columns.length + 1}`, input: item?.id ?? '', valueType: item?.valueType ?? 'Number' }] }) }}>Add column</Button><Button type="button" onClick={() => addRow()}>Add row</Button><Button type="button" onClick={() => addRow(true)}>Add catch-all row</Button><label>No-match posture<select aria-label="No-match posture" value={value.noMatch.kind} onChange={event => onChange({ ...value, noMatch: event.currentTarget.value === 'CatchAll' ? { kind: 'CatchAll' } : { kind: 'Default', value: '' } })}><option value="Default">Explicit default</option><option value="CatchAll">Catch-all row</option></select></label>{value.noMatch.kind === 'Default' && <label>Default output<input aria-label="Default output" value={value.noMatch.value} onChange={event => onChange({ ...value, noMatch: { kind: 'Default', value: event.currentTarget.value } })} /></label>}</fieldset>
}

function DecisionCellEditor({ cell, rowIndex, columnId, setCell }: { cell: RuleDefinitionTable['rows'][number]['cells'][string]; rowIndex: number; columnId: string; setCell: (row: number, column: string, cell: RuleDefinitionTable['rows'][number]['cells'][string]) => void }) {
  const label = `Row ${rowIndex + 1} ${columnId}`
  return <td><label>Cell kind<select aria-label={`${label} cell kind`} value={cell.kind} onChange={event => setCell(rowIndex, columnId, event.currentTarget.value === 'Compare' ? { kind: 'Compare', op: '>=', value: '' } : event.currentTarget.value === 'Range' ? { kind: 'Range', lo: '', hi: '' } : { kind: 'Any' })}><option>Any</option><option>Compare</option><option>Range</option></select></label>{cell.kind === 'Compare' && <><select aria-label={`${label} compare operator`} value={cell.op} onChange={event => setCell(rowIndex, columnId, { ...cell, op: event.currentTarget.value as typeof cell.op })}>{compareOperators.map(operator => <option key={operator}>{operator}</option>)}</select><input aria-label={`${label} compare value`} value={cell.value} onChange={event => setCell(rowIndex, columnId, { ...cell, value: event.currentTarget.value })} /></>}{cell.kind === 'Range' && <><input aria-label={`${label} range lower bound`} value={cell.lo} onChange={event => setCell(rowIndex, columnId, { ...cell, lo: event.currentTarget.value })} /><input aria-label={`${label} range upper bound`} value={cell.hi} onChange={event => setCell(rowIndex, columnId, { ...cell, hi: event.currentTarget.value })} /></>}</td>
}
