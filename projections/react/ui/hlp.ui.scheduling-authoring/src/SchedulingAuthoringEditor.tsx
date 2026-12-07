import { Fragment, useEffect, useLayoutEffect, useId, useRef, useState } from 'react'
import { useHarborlineStrings } from '@harborline-platform/hlp.ui.locale-provider'

// This adapter edits the producer's JSON body. Admission remains server-owned;
// unknown members are preserved, including host-owned envelope metadata.
export interface ScheduleNumberToken { readonly rawJSON: string }
export type ScheduleJson = null | boolean | number | string | ScheduleNumberToken | ScheduleBody | readonly ScheduleJson[]
export interface ScheduleBody { readonly [member: string]: ScheduleJson | undefined }
export interface ScheduleOption { readonly id: string; readonly label: string }
export interface ScheduleBackend extends ScheduleOption { readonly guarantees: readonly string[] }
export interface ScheduleModule extends ScheduleOption { readonly scope: 'resource' | 'chain' | 'occurrence' }
export interface ScheduleCatalogue {
  readonly types?: readonly ScheduleOption[]
  readonly starts?: readonly ScheduleOption[]
  readonly legality?: readonly ScheduleOption[]
  readonly backends?: readonly ScheduleBackend[]
  /** Only admitted modules; naming one confers no backend support or certification. */
  readonly modules?: readonly ScheduleModule[]
}
export interface ScheduleRefusal { readonly code: string; readonly pointer: string; readonly detail?: ScheduleJson; readonly target?: string }
export interface SchedulingAuthoringEditorProps {
  /** Pass producer JSON text before JSON.parse can round its numeric tokens; serialize emitted bodies with stringifyScheduleBody for portable exact-number support. */
  readonly value: ScheduleBody | string
  readonly catalogue?: ScheduleCatalogue
  readonly refusals?: readonly ScheduleRefusal[]
  readonly readOnly?: boolean
  readonly onChange: (value: ScheduleBody) => void
  readonly onCreate?: (value: ScheduleBody) => void
}
export const emptyScheduleDraft = (): ScheduleBody => ({})
// Keep exact JSON number lexemes atomic; the fallback uses JSON.parse for all syntax validation.
const tokenJson = JSON as JSON & {
  rawJSON: (source: string) => ScheduleNumberToken
  isRawJSON: (value: unknown) => value is ScheduleNumberToken
}
const numberTokenBrand = Symbol('Schedule number token')
const isNumberToken = (value: unknown): value is ScheduleNumberToken => (tokenJson.isRawJSON?.(value) ?? false)
  || (value !== null && typeof value === 'object' && Object.hasOwn(value, numberTokenBrand))
const numberToken = (source: string): number | ScheduleNumberToken => {
  const number = Number(source)
  if (JSON.stringify(number) === source) return number
  if (typeof tokenJson.rawJSON === 'function' && typeof tokenJson.isRawJSON === 'function') return tokenJson.rawJSON(source)
  return Object.freeze({ rawJSON: source, [numberTokenBrand]: true, toJSON() {
    if (typeof tokenJson.rawJSON === 'function') return tokenJson.rawJSON(source)
    throw new TypeError('Use stringifyScheduleBody to serialize exact Schedule numbers on this runtime.')
  } })
}
const jsonLiteral = /"(?:\\.|[^"\\])*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/g
const parseBody = (source: string): ScheduleBody => {
  let hasSource = true
  let body: ScheduleJson = JSON.parse(source, (_key: string, value: ScheduleJson, context?: { source?: string }) => {
    if (typeof value !== 'number') return value
    if (context?.source === undefined) { hasSource = false; return value }
    return numberToken(context.source)
  })
  if (!hasSource) {
    // Choose a key absent even from escaped input strings, so host objects cannot impersonate tokens.
    const names = new Set((source.match(jsonLiteral) ?? []).filter(literal => literal.startsWith('"')).map(literal => JSON.parse(literal) as string))
    let marker = '$schedule.number'
    while (names.has(marker)) marker += '_'
    const protectedSource = source.replace(jsonLiteral, literal => literal.startsWith('"') ? literal : `{${JSON.stringify(marker)}:${JSON.stringify(literal)}}`)
    body = JSON.parse(protectedSource, (_key: string, value: ScheduleJson) => isObject(value) && Object.hasOwn(value, marker) ? numberToken(value[marker] as string) : value)
  }
  if (!isObject(body)) throw new TypeError('Schedule JSON must be an object.')
  return body
}
/** Serialize controlled Schedule bodies without rounding exact tokens, including without JSON.rawJSON. */
export function stringifyScheduleBody(value: ScheduleJson | undefined, space = 0): string | undefined {
  if (typeof tokenJson.rawJSON === 'function') return JSON.stringify(value, null, space)
  const indent = ' '.repeat(Math.max(0, Math.min(10, Math.trunc(space))))
  const ancestors = new Set<object>()
  const encode = (current: ScheduleJson | undefined, depth: number): string | undefined => {
    if (isNumberToken(current)) return current.rawJSON
    if (current === null || typeof current !== 'object') return JSON.stringify(current)
    if (ancestors.has(current)) throw new TypeError('Schedule JSON must not contain cycles.')
    ancestors.add(current)
    const array = Array.isArray(current)
    const parts = array ? Array.from(current, child => encode(child, depth + 1) ?? 'null')
      : Object.entries(current).filter(([, child]) => child !== undefined).map(([key, child]) => `${JSON.stringify(key)}:${indent ? ' ' : ''}${encode(child, depth + 1)}`)
    ancestors.delete(current)
    const open = array ? '[' : '{'; const close = array ? ']' : '}'
    if (!parts.length) return open + close
    const next = indent.repeat(depth + 1)
    return open + (indent ? '\n' + next : '') + parts.join(indent ? ',\n' + next : ',') + (indent ? '\n' + indent.repeat(depth) : '') + close
  }
  return encode(value, 0)
}
const isObject = (value: ScheduleJson | undefined): value is ScheduleBody => value !== null && typeof value === 'object' && !Array.isArray(value) && !isNumberToken(value)
const object = (value: ScheduleJson | undefined): ScheduleBody => isObject(value) ? value : {}
const text = (value: ScheduleJson | undefined): string => isNumberToken(value) ? value.rawJSON : typeof value === 'string' || typeof value === 'number' ? String(value) : ''
// Expand a stored token to plain decimal only when its exact value is a System.Decimal; otherwise show the token verbatim.
// The exact scale is bounded before any zero padding, so a huge exponent cannot allocate.
const numberText = (value: ScheduleJson | undefined): string => {
  const raw = text(value)
  if (typeof value !== 'number' && !isNumberToken(value)) return raw
  const match = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]\+?(-?[0-9]+))?$/.exec(raw)
  if (!match) return raw
  const [, sign, whole, fraction = '', exponent = '0'] = match
  const significant = (whole + fraction).replace(/^0+/, '')
  const coefficient = significant.replace(/0+$/, '')
  const scale = BigInt(fraction.length) - BigInt(exponent) - BigInt(significant.length - coefficient.length)
  // Zero gets the same ±28 window any nonzero Decimal can occupy, so huge-exponent zero tokens stay raw.
  if (scale > 28n || scale < -28n) return raw
  if (!coefficient) return '0'
  const places = Number(scale)
  const digits = places < 0 ? coefficient + '0'.repeat(-places) : coefficient
  const maximum = '79228162514264337593543950335'
  if (digits.length > maximum.length || (digits.length === maximum.length && digits > maximum)) return raw
  if (places <= 0) return sign + digits
  const padded = digits.padStart(places + 1, '0')
  return sign + padded.slice(0, -places) + '.' + padded.slice(-places)
}
const list = (value: ScheduleJson | undefined): readonly ScheduleJson[] => Array.isArray(value) ? value : []
const classes = ['None', 'Workforce', 'Timetabling', 'ProtocolAdmission', 'Project', 'JobShop', 'Mobility', 'CompositeRecovery']
const exactDecimalWire = (whole: string, fraction: string, parsed: number): boolean => {
  const [mantissa, exponent = '0'] = Math.abs(parsed).toString().split('e')
  const places = (mantissa.split('.')[1] ?? '').length
  const actual = BigInt(mantissa.replace('.', ''))
  const expected = BigInt(whole + fraction || '0')
  const shift = fraction.length + Number(exponent) - places
  return shift >= 0 ? actual * 10n ** BigInt(shift) === expected : actual === expected * 10n ** BigInt(-shift)
}
const parseNumber = (value: string, integer: boolean): number | undefined => {
  if (/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.exec(value)?.[0] !== value) return undefined
  const [digits, fraction = ''] = value.replace(/^[+-]/, '').split('.')
  const whole = digits.replace(/^0+/, '')
  // Compare decimal text before Number can round a value just beyond System.Decimal's bound.
  const maximum = '79228162514264337593543950335'
  if (whole.length > maximum.length || (whole.length === maximum.length && (whole > maximum || (whole === maximum && /[1-9]/.test(fraction))))) return undefined
  if (integer && /[1-9]/.test(fraction)) return undefined
  const normalizedFraction = fraction.replace(/0+$/, '')
  const significant = (whole + normalizedFraction).replace(/^0+/, '').replace(/0+$/, '')
  if (!integer && (significant.length > 15 || normalizedFraction.length > 28)) return undefined
  const parsed = Number(value)
  if (integer && (parsed < -2147483648 || parsed > 2147483647)) return undefined
  // Compare integer coefficients, so the JSON token must retain the entered decimal value exactly.
  if (!integer && !exactDecimalWire(whole, normalizedFraction, parsed)) return undefined
  return parsed === 0 ? 0 : parsed
}

type Message = (localize: (key: string, vars?: Record<string, string | number>) => string) => string

/** Controlled Schedule body editor. The host supplies authoritative refusals for this value before publishing. */
export function SchedulingAuthoringEditor({ value: suppliedValue, catalogue = {}, refusals = [], readOnly, onChange, onCreate }: SchedulingAuthoringEditorProps) {
  const value = typeof suppliedValue === 'string' ? parseBody(suppliedValue) : suppliedValue
  // Every label, message and action resolves through the locale provider; option words are keyed by their wire id.
  const { t } = useHarborlineStrings()
  const L = (key: string, vars?: Record<string, string | number>) => t(`schedulingAuthoring.${key}`, vars)
  const id = useId()
  const fieldId = (key: string) => `${id}-field-${encodeURIComponent(key)}`
  const errorId = (key: string) => `${id}-error-${encodeURIComponent(key)}`
  const latest = useRef(value)
  useLayoutEffect(() => { latest.current = value })
  // An error keeps how to say it, not the words: it re-resolves through the current locale on every render.
  const [errors, setErrors] = useState<Readonly<Record<string, { message: Message | undefined, canonical: string | undefined }>>>({})
  const setError = (controlKey: string, message?: Message, canonical?: string) => setErrors(previous => ({ ...previous, [controlKey]: { message, canonical } }))
  const change = (member: string, next: ScheduleJson | undefined) => {
    const body = { ...latest.current }
    if (next === undefined) delete body[member]
    else body[member] = next
    onChange(body)
  }
  const nested = (member: string, key: string, next: ScheduleJson) => {
    if (member === 'solver' && key === 'backend_id' && next === '') return change(member, undefined)
    const group: ScheduleBody = { ...(member === 'solver' ? { parameters: {} } : {}), ...object(latest.current[member]), [key]: next }
    // Clearing both fields drops the group only when it holds nothing else; host members leave through Remove escalation.
    change(member, member === 'escalation' && !text(group.after) && !text(group.to) && Object.keys(group).every(key => key === 'after' || key === 'to') ? undefined : group)
  }
  // Controls are identified by their catalog key (plus the node index), never by their translated label.
  const input = (key: string, current: ScheduleJson | undefined, update: (next: string) => void, index?: number) => {
    const label = index === undefined ? L(key) : L(key, { index: index + 1 })
    const control = index === undefined ? key : `${key}.${index}`
    return <label htmlFor={fieldId(control)}>{label}<input id={fieldId(control)} aria-label={label} value={text(current)} onChange={event => update(event.currentTarget.value)} /></label>
  }
  const numberInput = (key: string, current: ScheduleJson | undefined, update: (next: number | null) => void, integer = false) => { const label = L(key); return <label htmlFor={fieldId(key)}>{label}<input id={fieldId(key)} key={`${key === 'workBudget' && Object.hasOwn(value, 'solver')}:${numberText(current)}`} aria-label={label} aria-invalid={errors[key]?.message ? true : undefined} aria-describedby={errors[key]?.message ? errorId(key) : undefined} inputMode="decimal" defaultValue={numberText(current)} onBlur={event => {
    const raw = event.currentTarget.value
    const trimmed = raw.replace(/^[ \t\r\n\f\v]+|[ \t\r\n\f\v]+$/g, '')
    if (trimmed === numberText(current)) { setError(key); return }
    const parsed = trimmed === '' ? null : parseNumber(trimmed, integer)
    if (parsed === undefined) { setError(key, l => l(integer ? 'integerInvalid' : 'decimalInvalid', { label: l(key) }), errorValues[key]); return }
    event.currentTarget.value = numberText(parsed)
    setError(key); update(parsed)
  }} /></label> }
  const pick = (key: string, current: string, options: readonly ScheduleOption[], update: (next: string) => void) => { const label = L(key); return <label htmlFor={fieldId(key)}>{label}<select id={fieldId(key)} aria-label={label} value={current} onChange={event => update(event.currentTarget.value)}><option value="">{L('choose')}</option>{current && !options.some(option => option.id === current) && <option value={current}>{L('notOffered', { value: current })}</option>}{options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}</select></label> }
  // Producer vocabulary: the stored value stays the wire id; only the displayed word is localized.
  const words = (values: readonly string[]): ScheduleOption[] => values.map(word => ({ id: word, label: L(`option.${word}`) }))
  // Host data: guarantees are the backend's own terms and display as supplied.
  const hostWords = (values: readonly string[]): ScheduleOption[] => values.map(word => ({ id: word, label: word }))
  const basis = object(value.basis)
  const starts = object(value.starts)
  const solver = object(value.solver)
  const nodes = list(basis.nodes)
  const modules = list(value.modules)
  const errorValues: Record<string, string | undefined> = { backendParameters: `${Object.hasOwn(value, 'solver')}:${stringifyScheduleBody(solver.parameters)}`, workBudget: `${Object.hasOwn(value, 'solver')}:${numberText(solver.work_budget)}`,
    ...(basis.kind === 'threshold' ? { threshold: numberText(basis.value) } : {}),
    ...Object.fromEntries((catalogue.modules ?? []).flatMap(module => { const entry = modules.find(entry => object(entry).module === module.id); return entry ? [[`module.parameters.${module.id}`, stringifyScheduleBody(object(entry).parameters)]] : [] })) }
  const errorControls = new Set(Object.keys(errorValues))
  useEffect(() => {
    if (Object.entries(errors).some(([key, error]) => !errorControls.has(key) || (error.message && error.canonical !== errorValues[key])))
      setErrors(previous => Object.fromEntries(Object.entries(previous).filter(([key, error]) => errorControls.has(key) && (!error.message || error.canonical === errorValues[key]))))
  })
  const updateNode = (index: number, key: string, next: ScheduleJson | undefined) => nested('basis', 'nodes', nodes.map((node, position) => {
    if (position !== index) return node
    const updated = { ...object(node) }
    if (next === undefined) delete updated[key]
    else updated[key] = next
    return updated
  }))
  const parameters = (labelled: Message, current: ScheduleJson | undefined, update: (next: ScheduleBody) => void, controlKey: string) => { const label = labelled(L); return <label htmlFor={fieldId(controlKey)}>{label}<textarea id={fieldId(controlKey)} aria-label={label} aria-invalid={errors[controlKey]?.message ? true : undefined} aria-describedby={errors[controlKey]?.message ? errorId(controlKey) : undefined} key={`${controlKey === 'backendParameters' && Object.hasOwn(value, 'solver')}:${stringifyScheduleBody(current)}`} defaultValue={stringifyScheduleBody(current ?? {}, 2)} onBlur={event => {
    if (event.currentTarget.value === event.currentTarget.defaultValue) { setError(controlKey); return }
    let parsed: ScheduleBody
    try { parsed = parseBody(event.currentTarget.value) }
    catch { setError(controlKey, l => l('jsonObjectInvalid', { label: labelled(l) }), errorValues[controlKey]); return }
    setError(controlKey); update(parsed)
  }} /></label> }
  const refusalAt = (refusal: ScheduleRefusal) => L('refusalAt').split(/\{(\w+)\}/).map((part, index) => index % 2 === 0 ? part
    : part === 'code' ? <code key={index}>{refusal.code}</code> : part === 'pointer' ? <code key={index}>{refusal.pointer}</code> : `{${part}}`)
  return <form className="hl-scheduling-authoring" aria-label={L('editor')} onSubmit={event => event.preventDefault()}>
    <fieldset disabled={readOnly}><legend>{L('schedule')}</legend>
      {onCreate && <button type="button" onClick={() => onCreate(emptyScheduleDraft())}>{L('createSchedule')}</button>}
      {input('scheduleName', value.name, next => change('name', next))}
      {pick('recordType', text(value.on_type_id), catalogue.types ?? [], next => change('on_type_id', next || undefined))}
      {pick('startsKind', text(starts.kind), words(['form', 'workflow', 'work_item']), next => nested('starts', 'kind', next))}
      {catalogue.starts ? pick('startsTarget', text(starts.target_id), catalogue.starts, next => nested('starts', 'target_id', next)) : input('startsTarget', starts.target_id, next => nested('starts', 'target_id', next))}
      {pick('basis', text(basis.kind), words(['fixed_calendar', 'completion_offset', 'threshold', 'event_anchored_chain']), next => {
        const body = { ...latest.current }
        if (next) { body.basis = { kind: next }; delete body.due_date }
        else delete body.basis
        onChange(body)
      })}
      {!basis.kind && input('dueDate', value.due_date, next => change('due_date', next))}
      {basis.kind === 'fixed_calendar' && input('recurrenceRule', basis.rrule, next => nested('basis', 'rrule', next))}
      {basis.kind === 'completion_offset' && input('completionOffset', basis.offset, next => nested('basis', 'offset', next))}
      {basis.kind === 'threshold' && <>{input('reading', basis.reading, next => nested('basis', 'reading', next))}{pick('crossing', text(basis.crossing), words(['above', 'below']), next => nested('basis', 'crossing', next))}{numberInput('threshold', basis.value, next => nested('basis', 'value', next))}</>}
      {basis.kind === 'event_anchored_chain' && <fieldset><legend>{L('chain')}</legend>
        {input('chainAnchor', basis.anchor, next => nested('basis', 'anchor', next))}
        {nodes.map((entry, index) => { const node = object(entry); return <fieldset key={index}><legend>{L('node', { index: index + 1 })}</legend>
          {input('nodeId', node.node_id, next => updateNode(index, 'node_id', next), index)}
          {input('nodeFollows', node.after_node_id, next => updateNode(index, 'after_node_id', next || null), index)}
          {input('nodeOffset', node.offset, next => updateNode(index, 'offset', next), index)}
          {([['early', 'nodeToleranceEarly'], ['late', 'nodeToleranceLate']] as const).map(([side, key]) => <Fragment key={side}>{input(key, object(node.tolerance)[side], next => updateNode(index, 'tolerance', { ...object(node.tolerance), [side]: next }), index)}</Fragment>)}
          {([['earliest', 'nodeEarliest'], ['latest', 'nodeLatest']] as const).map(([side, key]) => <Fragment key={side}>{input(key, object(node.window)[side], next => updateNode(index, 'window', { ...object(node.window), [side]: next }), index)}</Fragment>)}
          {Object.hasOwn(node, 'window') && <button type="button" onClick={() => updateNode(index, 'window', undefined)}>{L('removeNodeWindow', { index: index + 1 })}</button>}
          <button type="button" onClick={() => nested('basis', 'nodes', nodes.filter((_, position) => position !== index))}>{L('removeNode', { index: index + 1 })}</button>
        </fieldset> })}
        <button type="button" onClick={() => nested('basis', 'nodes', [...nodes, { node_id: '', after_node_id: null, offset: '', tolerance: { early: '', late: '' } }])}>{L('addNode')}</button>
      </fieldset>}
      <fieldset><legend>{L('validityWindow')}</legend>{([['earliest', 'windowEarliest'], ['latest', 'windowLatest']] as const).map(([side, key]) => <Fragment key={side}>{input(key, object(value.window)[side], next => nested('window', side, next))}</Fragment>)}{Object.hasOwn(value, 'window') && <button type="button" onClick={() => change('window', undefined)}>{L('removeValidityWindow')}</button>}</fieldset>
      <fieldset><legend>{L('tolerance')}</legend>{([['early', 'toleranceEarly'], ['late', 'toleranceLate']] as const).map(([side, key]) => <Fragment key={side}>{input(key, object(value.tolerance)[side], next => nested('tolerance', side, next))}</Fragment>)}{Object.hasOwn(value, 'tolerance') && <button type="button" onClick={() => change('tolerance', undefined)}>{L('removeTolerance')}</button>}</fieldset>
      {input('grace', value.grace, next => change('grace', next || undefined))}
      {pick('missedBehaviour', text(value.missed_behaviour), words(['record_and_replan', 'window_closed']), next => change('missed_behaviour', next || undefined))}
      {input('escalationAfter', object(value.escalation).after, next => nested('escalation', 'after', next))}
      {input('escalationTo', object(value.escalation).to, next => nested('escalation', 'to', next))}
      {Object.hasOwn(value, 'escalation') && <button type="button" onClick={() => change('escalation', undefined)}>{L('removeEscalation')}</button>}
      {pick('problemClass', text(value.problem_class) || 'None', words(classes), next => change('problem_class', next))}
      {pick('legalityCitation', text(value.legality_ref), catalogue.legality ?? [], next => change('legality_ref', next || undefined))}
      <fieldset><legend>{L('solverBinding')}</legend>
        {Object.hasOwn(value, 'solver') && <button type="button" onClick={() => change('solver', undefined)}>{L('removeSolverBinding')}</button>}
        {pick('backend', text(solver.backend_id), catalogue.backends ?? [], next => nested('solver', 'backend_id', next))}
        {pick('guarantee', text(solver.guarantee), hostWords(catalogue.backends?.find(backend => backend.id === solver.backend_id)?.guarantees ?? []), next => nested('solver', 'guarantee', next))}
        {numberInput('workBudget', solver.work_budget, next => nested('solver', 'work_budget', next), true)}
        {parameters(l => l('backendParameters'), solver.parameters, next => nested('solver', 'parameters', next), 'backendParameters')}
      </fieldset>
      <fieldset><legend>{L('admittedModules')}</legend><p>{L('modulesNotice')}</p>
        {(catalogue.modules ?? []).map(module => { const entry = modules.find(candidate => object(candidate).module === module.id); return <div key={module.id} data-scope={module.scope}>
          <label htmlFor={fieldId(`module.selected.${module.id}`)}><input id={fieldId(`module.selected.${module.id}`)} type="checkbox" checked={entry !== undefined} onChange={event => change('modules', event.currentTarget.checked ? [...modules, { module: module.id, parameters: {} }] : modules.filter(candidate => object(candidate).module !== module.id))} />{L(module.scope === 'chain' ? 'moduleOptionOptIn' : 'moduleOption', { label: module.label, scope: L(`option.${module.scope}`) })}</label>
          {entry && parameters(l => l('moduleParameters', { label: module.label }), object(entry).parameters, next => change('modules', modules.map(candidate => object(candidate).module === module.id ? { ...object(candidate), parameters: next } : candidate)), `module.parameters.${module.id}`)}
        </div> })}
        {modules.map((entry, index) => { const moduleId = text(object(entry).module); return catalogue.modules?.some(module => object(entry).module === module.id) ? null : <div key={`${moduleId}-${index}`}><span>{L('unavailableModule', { module: moduleId })}</span> <button type="button" aria-label={L('removeUnavailableModule', { module: moduleId })} onClick={() => change('modules', modules.filter((_, position) => position !== index))}>{t('common.remove')}</button></div> })}
      </fieldset>
    </fieldset>
    <p>{L('availabilityNotice')}</p>
    {Object.entries(errors).map(([key, error]) => errorControls.has(key) && error.message && <p key={key} id={errorId(key)} role="alert">{error.message(L)}</p>)}
    <section aria-labelledby={`${id}-refusals`} aria-live="polite" aria-atomic="true"><h2 id={`${id}-refusals`}>{L('refusalList')}</h2>
      {refusals.length === 0 ? <p>{L('refusalsEmpty')}</p> : <ul>{refusals.map((refusal, index) => <li key={index}>{refusalAt(refusal)}{refusal.target && <span> {refusal.target}</span>}{refusal.detail != null && <pre>{stringifyScheduleBody(refusal.detail, 2)}</pre>}</li>)}</ul>}
    </section>
  </form>
}
