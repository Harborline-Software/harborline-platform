import * as React from 'react'

import { Button } from '@harborline-platform/hlp.ui.button'
import { cn } from '@harborline-platform/hlp.ui.cn'
import { FormField } from '@harborline-platform/hlp.ui.form-field'
import { FormFieldContext, useFormFieldContext } from '@harborline-platform/hlp.ui.form-field-context'
import {
  resolveText,
  type ContentNode,
  type FormActionConfig,
  type FormValues,
  type FormViewField,
  type FormViewItem,
  type FormViewSection,
  type PresentationOutcome,
  type FormView,
  type ValidationError,
  type ValidationResult,
} from '@harborline-platform/hlp.ui.form-view'

import { controlAcceptsValue, DEFAULT_CONTROLS } from './controls'
import type {
  ControlArgs,
  ControlRegistry,
  RecordCreateOutcome,
  SchemaFormActionState,
  SchemaFormProps,
  SchemaFormStrings,
} from './SchemaForm.types'
import { useFormRuleGraph } from './useFormRuleGraph'
import { RecordCreateContext, RecordCreateFieldIdContext, type CreatedTarget, type RecordCreateState } from './RecordCreateContext'

const DEFAULT_STRINGS: SchemaFormStrings = {
  recordCreate: "Create {kind} '{text}'",
  recordCreatePrerequisite: "No {kind} you can see matches '{text}'. Creating {indefiniteKind} needs permission you don't have.",
  recordCreatePending: "Creating {kind} '{text}'…",
  recordCreateUnsaved: "Created {kind} '{text}'. This record is not saved yet.",
  submit: 'Submit',
  submitting: 'Submitting…',
  errorSummaryTitle: 'Please fix the following errors',
  redacted: 'Hidden',
  empty: 'This form has no fields to display.',
  addItem: 'Add',
  removeItem: 'Remove',
  itemLabel: 'Item {n}',
  controlUnavailable: 'Control unavailable: {control}',
  submitBlocked: 'Submission is unavailable while rules are pending or errored.',
}

const DEFAULT_LOCALE_CHAIN: readonly string[] = []
const BUILT_IN_HINTS = new Set(Object.keys(DEFAULT_CONTROLS))
const RTL_PRIMARY_SUBTAGS = new Set(['ar', 'fa', 'he', 'ps', 'ur'])

function getIn(root: unknown, path: readonly (string | number)[]): unknown {
  let current = root
  for (const segment of path) {
    if (current === null || typeof current !== 'object') return undefined
    current = (current as Record<string | number, unknown>)[segment]
  }
  return current
}

function setIn(node: unknown, path: readonly (string | number)[], value: unknown): unknown {
  if (path.length === 0) return value
  const [head, ...rest] = path
  if (typeof head === 'number') {
    const array = Array.isArray(node) ? [...node] : []
    array[head] = setIn(array[head], rest, value)
    return array
  }
  const object = node && typeof node === 'object' && !Array.isArray(node)
    ? { ...(node as Record<string, unknown>) }
    : {}
  object[head] = setIn(object[head], rest, value)
  return object
}

type ValuePath = readonly (string | number)[]
const EMPTY_ROWS: readonly unknown[] = []

function pathKey(path: ValuePath): string {
  return JSON.stringify(path)
}

class FormValueStore {
  private values: FormValues
  private readonly subscriptions = new Map<string, { path: ValuePath; listeners: Set<() => void> }>()
  private readonly collections = new Map<string, { path: ValuePath; rows: readonly unknown[]; keys: readonly number[] }>()
  private readonly rowEdits = new WeakMap<readonly unknown[], { before: unknown; keys?: readonly number[]; owner?: readonly number[] }>()
  private rowSequence = 0

  constructor(values: FormValues) {
    this.values = values
  }

  get(path: ValuePath): unknown {
    return getIn(this.values, path)
  }

  newRowKey(): number {
    return ++this.rowSequence
  }

  rowKeys(instancePath: ValuePath, rows: readonly unknown[]): readonly number[] {
    const key = pathKey(instancePath)
    let collection = this.collections.get(key)
    if (!collection) {
      collection = { path: instancePath, rows, keys: rows.map(() => this.newRowKey()) }
      this.collections.set(key, collection)
    }
    return collection.keys
  }

  proposeRows(before: unknown, after: readonly unknown[], keys: readonly number[], owner: readonly number[]): void {
    this.rowEdits.set(after, { before: before ?? EMPTY_ROWS, keys, owner })
  }

  proposeFieldEdit(path: ValuePath, next: FormValues): void {
    for (let index = 0; index < path.length; index += 1) {
      if (typeof path[index] !== 'number') continue
      const prefix = path.slice(0, index)
      const before = this.get(prefix)
      const after = getIn(next, prefix)
      if (Array.isArray(before) && Array.isArray(after)) this.rowEdits.set(after, { before })
    }
  }

  private valuePath(instancePath: ValuePath): ValuePath | undefined {
    const path: (string | number)[] = []
    for (let index = 1; index < instancePath.length; index += 1) {
      const segment = instancePath[index]!
      if (typeof segment === 'string') {
        path.push(segment)
      } else {
        const row = this.collections.get(pathKey(instancePath.slice(0, index)))?.keys.indexOf(segment) ?? -1
        if (row < 0) return undefined
        path.push(row)
      }
    }
    return path
  }

  fieldValue(fieldId: string, values: FormValues): unknown {
    const instancePath: ValuePath = JSON.parse(fieldId)
    // Structured items include the item key immediately before the field name.
    const fieldPath = instancePath.length === 2 ? instancePath : [...instancePath.slice(0, -2), instancePath.at(-1)!]
    const path = this.valuePath(fieldPath)
    return path && getIn(values, path)
  }

  private reconcileRows(values: FormValues): void {
    // Parents are registered before their descendants, so a nested path follows the parent's new index.
    for (const [key, collection] of this.collections) {
      const path = this.valuePath(collection.path)
      if (!path) {
        this.collections.delete(key)
        continue
      }
      const next = getIn(values, path)
      const rows = Array.isArray(next) ? next : EMPTY_ROWS
      if (rows === collection.rows) continue
      const proposal = this.rowEdits.get(rows)
      const oldIndexes = uniqueRowIndexes(collection.rows)
      const nextIndexes = uniqueRowIndexes(rows)
      const keys = proposal?.before === collection.rows && (!proposal.owner || proposal.owner === collection.keys)
        ? proposal.keys ?? collection.keys
        : rows.map(row => {
          const previous = oldIndexes.get(row)
          return previous !== undefined && nextIndexes.has(row) ? collection.keys[previous]! : this.newRowKey()
        })
      collection.rows = rows
      collection.keys = keys
    }
  }

  replace(values: FormValues): void {
    if (values === this.values) return
    const previous = this.values
    this.reconcileRows(values)
    this.values = values
    for (const { path, listeners } of this.subscriptions.values()) {
      if (Object.is(getIn(previous, path), getIn(values, path))) continue
      for (const listener of listeners) listener()
    }
  }

  replaceAtPath(values: FormValues, changedPath: ValuePath): void {
    if (values === this.values) return
    const previous = this.values
    this.reconcileRows(values)
    this.values = values
    for (let length = 1; length <= changedPath.length; length += 1) {
      const path = changedPath.slice(0, length)
      const subscription = this.subscriptions.get(pathKey(path))
      if (!subscription || Object.is(getIn(previous, path), getIn(values, path))) continue
      for (const listener of subscription.listeners) listener()
    }
  }

  subscribe(path: ValuePath, listener: () => void): () => void {
    const key = pathKey(path)
    const existing = this.subscriptions.get(key)
    const subscription = existing ?? { path: [...path], listeners: new Set() }
    if (!existing) this.subscriptions.set(key, subscription)
    subscription.listeners.add(listener)
    return () => {
      subscription.listeners.delete(listener)
      if (subscription.listeners.size === 0) this.subscriptions.delete(key)
    }
  }
}

function uniqueRowIndexes(rows: readonly unknown[]): Map<unknown, number> {
  const indexes = new Map<unknown, number>()
  const repeated = new Set<unknown>()
  rows.forEach((row, index) => {
    if (row === null || typeof row !== 'object' || repeated.has(row)) return
    if (indexes.delete(row)) repeated.add(row)
    else indexes.set(row, index)
  })
  return indexes
}

const FormValueStoreContext = React.createContext<FormValueStore | null>(null)

function useFormValueStore(): FormValueStore {
  const store = React.useContext(FormValueStoreContext)
  if (!store) throw new Error('schema-form-value-store-missing')
  return store
}

function useValueAtPath(store: FormValueStore, path: ValuePath): unknown {
  const subscribe = React.useCallback((listener: () => void) => store.subscribe(path, listener), [path, store])
  const getSnapshot = React.useCallback(() => store.get(path), [path, store])
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/**
 * A refusal blocks unless it says it is a `warn` or `info` note (forms contract revision 10);
 * a severity outside the contract fails closed and blocks.
 */
function isBlocking(error: ValidationError): boolean {
  return error.severity !== 'warn' && error.severity !== 'info'
}

function pointerOf(path: ValuePath): string {
  return path.map(segment => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')
}

function pointerTokens(pointer: string): string[] | null {
  if (pointer === '' || !pointer.startsWith('/')) return null
  return pointer.slice(1).split('/').map(token => token.replace(/~1/g, '/').replace(/~0/g, '~'))
}

const ARRAY_INDEX = /^(0|[1-9][0-9]*)$/

/** A hidden, sensitive or unreadable field renders no labelled control, so it cannot carry a refusal. */
function showsNotes(field: FormViewField): boolean {
  return field.isReadable && !field.isSensitive && (field.controlHint ?? 'text').toLocaleLowerCase() !== 'hidden'
}

/** A stable signature, so an unchanged placement keeps its identity and fields do not re-render. */
function placementSignature(placement: Placement): string {
  return JSON.stringify([[...placement.byTarget], placement.summary, placement.unplacedNotes])
}

/**
 * The deepest rendered field or collection row whose path is a prefix of the pointer, or null
 * when nothing rendered is (T-1317 G3). Rows count only while the candidate holds them.
 */
function placeTokens(items: readonly FormViewItem[], tokens: readonly string[], path: ValuePath, values: FormValues): ValuePath | null {
  const [head, ...rest] = tokens
  for (const item of items) {
    if (item.kind === 'field' && item.field.name === head) return showsNotes(item.field) ? [...path, head] : null
    if (item.kind === 'group' && item.key === head) return placeTokens(item.items, rest, [...path, head], values)
    if (item.kind === 'collection' && item.key === head) {
      const index = rest[0]
      const rows = getIn(values, [...path, head])
      if (index === undefined || !ARRAY_INDEX.test(index) || !Array.isArray(rows) || Number(index) >= rows.length) return null
      const row = [...path, head, Number(index)]
      return placeTokens(item.items, rest.slice(1), row, values) ?? row
    }
  }
  return null
}

function placeError(view: FormView, pointer: string, values: FormValues): string | null {
  const tokens = pointerTokens(pointer)
  if (!tokens) return null
  for (const section of view.sections) {
    const placed = section.items && section.items.length > 0
      ? placeTokens(section.items, tokens, [], values)
      : section.fields.some(candidate => candidate.name === tokens[0] && showsNotes(candidate)) ? [tokens[0]!] : null
    if (placed) return pointerOf(placed)
  }
  return null
}

interface PlacedNotes {
  error?: string
  notes: readonly ValidationError[]
}

interface Placement {
  byTarget: ReadonlyMap<string, PlacedNotes>
  summary: string[]
  unplacedNotes: ValidationError[]
}

const EMPTY_PLACEMENT: Placement = { byTarget: new Map(), summary: [], unplacedNotes: [] }
const NO_NOTES: PlacedNotes = { notes: [] }

function mergeValidation(left: ValidationResult | null, right: ValidationResult | null | undefined): ValidationResult | null {
  if (!right) return left
  if (!left) return right
  return { isValid: left.isValid && right.isValid, errors: [...left.errors, ...right.errors] }
}

/**
 * Places each refusal at its deepest rendered target. Blocking refusals show only while the
 * result is invalid; the first per target goes inline and the rest, with unplaced ones, to the
 * summary. Non-blocking notes always show, inline or in the notes region.
 */
function placeValidation(view: FormView, result: ValidationResult | null, values: FormValues): Placement {
  if (!result) return EMPTY_PLACEMENT
  const byTarget = new Map<string, { error?: string; notes: ValidationError[] }>()
  const formLevel: string[] = []
  const inline: string[] = []
  const unplacedNotes: ValidationError[] = []
  for (const error of result.errors) {
    const blocking = isBlocking(error)
    if (blocking && result.isValid) continue
    const target = placeError(view, error.jsonPointer, values)
    if (target === null) {
      if (blocking) formLevel.push(error.message)
      else unplacedNotes.push(error)
      continue
    }
    const entry = byTarget.get(target) ?? { notes: [] }
    byTarget.set(target, entry)
    if (!blocking) entry.notes.push(error)
    else if (entry.error === undefined) {
      entry.error = error.message
      inline.push(error.message)
    } else formLevel.push(error.message)
  }
  return { byTarget, summary: formLevel.length > 0 ? formLevel : inline, unplacedNotes }
}

const PlacementContext = React.createContext<ReadonlyMap<string, PlacedNotes>>(EMPTY_PLACEMENT.byTarget)

function usePlacedNotes(path: ValuePath): PlacedNotes {
  return React.useContext(PlacementContext).get(pointerOf(path)) ?? NO_NOTES
}

function noteId(name: string, index: number): string {
  return `${name}-note-${index}`
}

function Notes({ notes, describes }: { notes: readonly ValidationError[]; describes?: string }) {
  return <>{notes.map((note, index) => (
    <p className="hl-schema-form__note" data-severity={note.severity ?? 'error'} id={describes === undefined ? undefined : noteId(describes, index)} key={`${index}:${note.message}`}>{note.message}</p>
  ))}</>
}

/**
 * Each note at a field describes its control after the form field's hint and error. Always
 * rendered, so a note appearing never remounts the control under the caret.
 */
function DescribedByNotes({ name, count, children }: { name: string; count: number; children: React.ReactNode }) {
  const outer = useFormFieldContext()
  const describedBy = [outer.describedBy, ...Array.from({ length: count }, (_, index) => noteId(name, index))].filter(Boolean).join(' ') || undefined
  const value = React.useMemo(() => ({ ...outer, describedBy }), [outer, describedBy])
  return <FormFieldContext.Provider value={value}>{children}</FormFieldContext.Provider>
}

function unavailableControl(args: ControlArgs, hint: string): React.ReactElement {
  return (
    <output
      aria-disabled="true"
      className="hl-schema-form__unavailable"
      data-error-code="schema-form.unavailable-value"
      id={args.field.name}
    >
      {args.strings.controlUnavailable.replace('{control}', hint)}
    </output>
  )
}

function readOnlyValue(
  field: FormViewField,
  value: unknown,
  chain: readonly string[],
): { available: true; text: string } | { available: false } {
  const hint = (field.controlHint ?? 'text').toLocaleLowerCase()
  const optionLabel = (candidate: string): string => {
    const option = (field.options ?? []).find(item => item.value === candidate)
    if (!option) return candidate
    return typeof option.label === 'string' ? option.label : resolveText(option.label, chain, candidate)
  }

  if (value === null || value === undefined) return { available: true, text: '' }
  if (hint === 'multiselect') {
    if (!Array.isArray(value) || !value.every(item => ['string', 'number', 'boolean'].includes(typeof item))) {
      return { available: false }
    }
    const values = value.map(item => String(item))
    if (!values.every(item => (field.options ?? []).some(option => option.value === item))) {
      return { available: false }
    }
    return { available: true, text: values.map(optionLabel).join(', ') }
  }
  if (typeof value === 'object') return { available: false }
  if (!['string', 'number', 'boolean'].includes(typeof value)) return { available: false }
  const text = String(value)
  return { available: true, text: hint === 'select' ? optionLabel(text) : text }
}

function renderControl(args: ControlArgs, registry: ControlRegistry): React.ReactElement {
  const hint = (args.field.controlHint ?? 'text').toLocaleLowerCase()
  const renderer = registry[hint]
  if (renderer) {
    if (BUILT_IN_HINTS.has(hint) && !controlAcceptsValue(hint, args.value)) {
      return unavailableControl(args, hint)
    }
    return renderer(args)
  }
  const structured = args.value !== null && typeof args.value === 'object'
  if (structured || (args.field.valueKind !== undefined && args.field.valueKind !== 'string')) {
    return unavailableControl(args, hint)
  }
  return registry.text(args)
}

function Presentation({ value, chain }: { value: PresentationOutcome; chain: readonly string[] }) {
  const badge = resolveText(value.badge, chain)
  if (!badge) return null
  return (
    <span
      className="hl-schema-form__presentation"
      data-severity={value.severity ?? 'info'}
      data-style-token={value.styleToken}
    >
      {badge}
    </span>
  )
}

const ReadOnlyContext = React.createContext(false)

interface SchemaFieldProps {
  field: FormViewField
  chain: readonly string[]
  path: readonly (string | number)[]
  instancePath: ValuePath
  disabled: boolean
  strings: SchemaFormStrings
  onSet: (path: readonly (string | number)[], value: unknown) => void
}

function equalPath(left: readonly (string | number)[], right: readonly (string | number)[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index])
}

function equalSchemaFieldProps(previous: SchemaFieldProps, next: SchemaFieldProps): boolean {
  return previous.field === next.field
    && previous.chain === next.chain
    && equalPath(previous.path, next.path)
    && equalPath(previous.instancePath, next.instancePath)
    && previous.disabled === next.disabled
    && previous.strings === next.strings
    && previous.onSet === next.onSet
}

const SchemaField = React.memo(function SchemaField({
  field,
  chain,
  path,
  instancePath,
  disabled,
  strings,
  onSet,
}: SchemaFieldProps) {
  const notePrefix = React.useId()
  const readOnly = React.useContext(ReadOnlyContext)
  const { error, notes } = usePlacedNotes(path)
  const value = useValueAtPath(useFormValueStore(), path)
  const label = resolveText(field.label, chain)
  const hint = resolveText(field.helpText, chain) || undefined
  const required = field.required ?? false
  const controlHint = (field.controlHint ?? 'text').toLocaleLowerCase()
  const registry = React.useContext(ControlRegistryContext)
  const display = readOnly ? readOnlyValue(field, value, chain) : null
  const strValue = value === null || value === undefined || typeof value === 'object' ? '' : String(value)
  const onChange = React.useCallback((next: unknown) => onSet(path, next), [onSet, path])

  if (controlHint === 'hidden' && (field.isSensitive || !field.isReadable)) return null

  if (field.isSensitive || !field.isReadable) {
    return (
      <FormField disabled hint={hint} label={label} name={field.name}>
        <output aria-disabled="true" className="hl-schema-form__readonly" id={field.name}>
          {strings.redacted}
        </output>
      </FormField>
    )
  }

  if (controlHint === 'hidden') {
    return renderControl({
      field, chain, value, strValue, hasError: false, required, disabled, strings, onChange,
    }, registry)
  }

  if (readOnly) return (
    <FormField hint={hint} label={label} name={field.name}>
      {!display?.available
        ? unavailableControl({ field, chain, value, strValue, hasError: false, required, disabled: true, strings, onChange }, controlHint)
        : <output className="hl-schema-form__readonly" id={field.name}>{display.text}</output>}
      <Notes notes={error === undefined ? notes : [{ jsonPointer: pointerOf(path), message: error, kind: 'Schema' }, ...notes]} />
    </FormField>
  )
  const effectiveDisabled = disabled || Boolean(field.readOnly)
  const control = renderControl({
    field,
    chain,
    value,
    strValue,
    hasError: Boolean(error),
    required,
    disabled: effectiveDisabled,
    strings,
    onChange,
  }, registry)

  return (
    <FormField
      data-presentation-severity={field.presentation?.severity ?? undefined}
      data-presentation-style-token={field.presentation?.styleToken}
      data-read-only={field.readOnly || undefined}
      error={error}
      hint={hint}
      label={label}
      name={field.name}
      required={required}
    >
      <DescribedByNotes count={notes.length} name={notePrefix}>
        {controlHint === 'recordpicker'
          ? <RecordCreateFieldIdContext.Provider value={pathKey([...instancePath, field.name])}>{control}</RecordCreateFieldIdContext.Provider>
          : control}
      </DescribedByNotes>
      {field.presentation ? <Presentation chain={chain} value={field.presentation} /> : null}
      <Notes describes={notePrefix} notes={notes} />
    </FormField>
  )
}, equalSchemaFieldProps)

function ContentBlock({ content, chain }: { content: readonly ContentNode[]; chain: readonly string[] }) {
  return (
    <div className="hl-schema-form__content">
      {content.map((node, index) => node.kind === 'heading'
        ? <h3 key={index}>{resolveText(node.text, chain)}</h3>
        : <p key={index}>{resolveText(node.text, chain)}</p>)}
    </div>
  )
}

interface SchemaItemsProps {
  items: readonly FormViewItem[]
  path: readonly (string | number)[]
  instancePath: ValuePath
  chain: readonly string[]
  disabled: boolean
  strings: SchemaFormStrings
  onSet: (path: readonly (string | number)[], value: unknown) => void
  onAction: (action: FormActionConfig) => void
}

function ActionItem({ config, chain, disabled, onAction }: {
  config: FormActionConfig
  chain: readonly string[]
  disabled: boolean
  onAction: (action: FormActionConfig) => void
}) {
  const states = React.useContext(ActionStateContext)
  const state = config.kind === 'intent' && config.intentId !== undefined ? states?.[config.intentId] ?? 'enabled' : 'enabled'
  if (state === 'hidden') return null
  return (
    <Button
      className="hl-schema-form__secondary-action"
      disabled={disabled || state === 'disabled'}
      loading={state === 'busy'}
      onClick={() => onAction(config)}
      type="button"
    >
      {resolveText(config.label, chain)}
    </Button>
  )
}

function SchemaItems({ items, path, instancePath, chain, disabled, strings, onSet, onAction }: SchemaItemsProps) {
  return (
    <div className="hl-schema-form__items">
      {items.map(item => {
        if (item.kind === 'field') {
          const fieldPath = [...path, item.field.name]
          return (
            <SchemaField
              chain={chain}
              disabled={disabled}
              field={item.field}
              instancePath={[...instancePath, item.key]}
              key={item.key}
              onSet={onSet}
              path={fieldPath}
              strings={strings}
            />
          )
        }
        if (item.kind === 'content') return <ContentBlock chain={chain} content={item.content} key={item.key} />
        if (item.kind === 'action') {
          return <ActionItem chain={chain} config={item.action} disabled={disabled} key={item.key} onAction={onAction} />
        }
        if (item.kind === 'group') {
          return (
            <fieldset className="hl-schema-form__group" data-testid={`group-${item.key}`} key={item.key}>
              {item.title ? <legend>{resolveText(item.title, chain)}</legend> : null}
              <SchemaItems
                chain={chain}
                disabled={disabled}
                instancePath={[...instancePath, item.key]}
                items={item.items}
                onAction={onAction}
                onSet={onSet}
                path={[...path, item.key]}
                strings={strings}
              />
            </fieldset>
          )
        }
        return (
          <CollectionField
            chain={chain}
            disabled={disabled}
            instancePath={[...instancePath, item.key]}
            item={item}
            key={item.key}
            onAction={onAction}
            onSet={onSet}
            path={path}
            strings={strings}
          />
        )
      })}
    </div>
  )
}

interface CollectionFieldProps extends Omit<SchemaItemsProps, 'items'> {
  item: Extract<FormViewItem, { kind: 'collection' }>
}

function CollectionField({ item, path, instancePath, chain, disabled, strings, onSet, onAction }: CollectionFieldProps) {
  const collectionPath = [...path, item.key]
  const store = useFormValueStore()
  const current = useValueAtPath(store, collectionPath)
  const rows = Array.isArray(current) ? current : EMPTY_ROWS
  const minimum = item.cardinality?.min ?? 0
  const maximum = item.cardinality?.max ?? null
  const canAdd = maximum === null || maximum === undefined || rows.length < maximum
  const canRemove = rows.length > minimum
  const rowKeys = store.rowKeys(instancePath, rows)

  const add = () => {
    if (disabled || !canAdd) return
    const next = [...rows, {}]
    store.proposeRows(rows, next, [...rowKeys, store.newRowKey()], rowKeys)
    onSet(collectionPath, next)
  }
  const remove = (index: number) => {
    if (disabled || !canRemove) return
    const next = rows.filter((_, candidate) => candidate !== index)
    store.proposeRows(rows, next, rowKeys.filter((_, candidate) => candidate !== index), rowKeys)
    onSet(collectionPath, next)
  }

  return (
    <fieldset className="hl-schema-form__collection" data-testid={`collection-${item.key}`}>
      {item.title ? <legend>{resolveText(item.title, chain)}</legend> : null}
      <div className="hl-schema-form__collection-rows">
        {rows.map((_, index) => {
          const itemText = strings.itemLabel.replace('{n}', String(index + 1))
          const rowKey = rowKeys[index]!
          return (
            <fieldset
              className="hl-schema-form__collection-row"
              data-testid={`collection-${item.key}-instance`}
              key={rowKey}
            >
              <legend>{itemText}</legend>
              <RowNotes path={[...collectionPath, index]} />
              <Button
                aria-label={`${strings.removeItem} ${itemText}`}
                className="hl-schema-form__remove"
                disabled={disabled || !canRemove}
                onClick={() => remove(index)}
                type="button"
              >
                {strings.removeItem}
              </Button>
              <SchemaItems
                chain={chain}
                disabled={disabled}
                instancePath={[...instancePath, rowKey]}
                items={item.items}
                onAction={onAction}
                onSet={onSet}
                path={[...collectionPath, index]}
                strings={strings}
              />
            </fieldset>
          )
        })}
      </div>
      <Button
        className="hl-schema-form__add"
        data-testid={`collection-${item.key}-add`}
        disabled={disabled || !canAdd}
        onClick={add}
        type="button"
      >
        {strings.addItem}
      </Button>
    </fieldset>
  )
}

function RowNotes({ path }: { path: ValuePath }) {
  const { error, notes } = usePlacedNotes(path)
  return <Notes notes={error === undefined ? notes : [{ jsonPointer: pointerOf(path), message: error, kind: 'Schema' }, ...notes]} />
}

const ControlRegistryContext = React.createContext<ControlRegistry>(DEFAULT_CONTROLS)
const ActionStateContext = React.createContext<Readonly<Record<string, SchemaFormActionState>> | undefined>(undefined)

interface SchemaSectionProps {
  section: FormViewSection
  chain: readonly string[]
  disabled: boolean
  strings: SchemaFormStrings
  onSet: (path: ValuePath, value: unknown) => void
  onAction: (action: FormActionConfig) => void
  setSectionRef: (id: string, element: HTMLFieldSetElement | null) => void
}

const SchemaSection = React.memo(function SchemaSection({
  section,
  chain,
  disabled,
  strings,
  onSet,
  onAction,
  setSectionRef,
}: SchemaSectionProps) {
  return (
    <fieldset
      className="hl-schema-form__section"
      data-schemaform-section={section.id}
      ref={element => setSectionRef(section.id, element)}
    >
      <legend>{resolveText(section.title, chain)}</legend>
      {section.items && section.items.length > 0 ? (
        <SchemaItems
          chain={chain}
          disabled={disabled}
          instancePath={[section.id]}
          items={section.items}
          onAction={onAction}
          onSet={onSet}
          path={[]}
          strings={strings}
        />
      ) : (
        <div className="hl-schema-form__fields">
          {section.fields.map(field => (
            <SchemaField
              chain={chain}
              disabled={disabled}
              field={field}
              instancePath={[section.id]}
              key={field.name}
              onSet={onSet}
              path={[field.name]}
              strings={strings}
            />
          ))}
        </div>
      )}
    </fieldset>
  )
})

export function SchemaForm({
  view: baseView,
  ruleGraph = null,
  initialValues,
  values: controlledValues,
  onSubmit,
  onChange,
  onValuesChange,
  strings,
  localeChain = DEFAULT_LOCALE_CHAIN,
  className,
  disabled = false,
  readOnly = false,
  controls,
  onBlockAction,
  validation: hostValidation,
  actionState,
  recordCreateCapabilities,
  onRecordCreate,
}: SchemaFormProps) {
  const copy = React.useMemo(() => ({ ...DEFAULT_STRINGS, ...strings }), [strings])
  // ADR-0176 decisions 6 to 9: one outstanding request; a created target is selected and kept until the record saves.
  const [pendingCreate, setPendingCreate] = React.useState<RecordCreateState['pending']>(null)
  const pendingCreateRef = React.useRef(false)
  const [createdTargets, setCreatedTargets] = React.useState<Readonly<Record<string, CreatedTarget>>>({})
  const submittingRef = React.useRef(false)
  const livePickers = React.useRef(new Map<string, (id: string) => void>())
  const registerPicker = React.useCallback<NonNullable<RecordCreateState['registerPicker']>>((fieldId, select) => {
    livePickers.current.set(fieldId, select)
    return () => {
      if (livePickers.current.get(fieldId) === select) livePickers.current.delete(fieldId)
    }
  }, [])
  // A request settling after the form unmounts reports nothing: the host's onChange never hears from a closed form.
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])
  const requestRecordCreate = React.useCallback<NonNullable<RecordCreateState['requestRecordCreate']>>((request, kindName, fieldId) => {
    if (pendingCreateRef.current || submittingRef.current || !onRecordCreate) return
    let result: ReturnType<typeof onRecordCreate>
    pendingCreateRef.current = true
    // A handler that throws before returning has failed, as a rejected one has (and as Blazor maps it): nothing is selected.
    try { result = onRecordCreate(request) } catch { result = undefined }
    if (!result || typeof result.then !== 'function') {
      pendingCreateRef.current = false
      return
    }
    setPendingCreate({ fieldId, text: request.text })
    const settle = (outcome: RecordCreateOutcome | undefined) => {
      try {
        if (!mountedRef.current || outcome?.status !== 'created') return
        const select = livePickers.current.get(fieldId)
        if (!select) return
        setCreatedTargets(previous => ({ ...previous, [fieldId]: { id: outcome.id, displayText: outcome.displayText, kindName, saveStatus: 'unsubmitted' } }))
        select(outcome.id)
      } finally {
        pendingCreateRef.current = false
        if (mountedRef.current) setPendingCreate(null)
      }
    }
    result.then(settle, () => settle({ status: 'failed' }))
  }, [onRecordCreate])
  const recordCreate = React.useMemo(() => ({
    recordCreateCapabilities, registerPicker, requestRecordCreate, pending: pendingCreate, created: createdTargets,
  }), [recordCreateCapabilities, registerPicker, requestRecordCreate, pendingCreate, createdTargets])
  const registry = React.useMemo<ControlRegistry>(() => ({
    ...DEFAULT_CONTROLS,
    ...controls,
    text: controls?.text ?? DEFAULT_CONTROLS.text,
  }), [controls])
  const projected = useFormRuleGraph(ruleGraph, baseView, {
    initialValues,
    values: controlledValues,
    onChange,
    onValuesChange,
  })
  const { view, values, setValues, saveBlocked } = projected
  const valueStoreRef = React.useRef<FormValueStore | null>(null)
  if (valueStoreRef.current === null) valueStoreRef.current = new FormValueStore(values)
  const valueStore = valueStoreRef.current
  const valuesRef = React.useRef(values)
  const [validation, setValidation] = React.useState<ValidationResult | null>(null)
  const [submitting, setSubmitting] = React.useState(false)
  const [blockedAttempt, setBlockedAttempt] = React.useState(false)
  // Bumped by each submit attempt that ends refused, so only a new attempt moves focus.
  const [summaryFocus, setSummaryFocus] = React.useState(0)
  const formRef = React.useRef<HTMLFormElement>(null)
  const summaryRef = React.useRef<HTMLDivElement>(null)
  const emptyRef = React.useRef<HTMLParagraphElement>(null)
  const focusBeforeChange = React.useRef<HTMLElement | null>(null)
  const sectionRefs = React.useRef<Record<string, HTMLFieldSetElement | null>>({})

  const hostValidationRef = React.useRef(hostValidation)
  React.useLayoutEffect(() => { hostValidationRef.current = hostValidation }, [hostValidation])

  const shown = React.useMemo(() => mergeValidation(validation, hostValidation), [validation, hostValidation])
  // Rows come and go with the candidate, so placement follows the values; a signature keeps an
  // unchanged placement's identity, so a keystroke re-renders no field.
  const placedRef = React.useRef<{ signature: string; placement: Placement }>({ signature: placementSignature(EMPTY_PLACEMENT), placement: EMPTY_PLACEMENT })
  // Scanned once per result, not per keystroke.
  const hasPlaceable = React.useMemo(() => shown !== null && shown.errors.some(error => !shown.isValid || !isBlocking(error)), [shown])
  const placement = React.useMemo(() => {
    // Nothing to place (no result, or a valid one with no notes): a keystroke pays nothing for placement.
    if (!hasPlaceable) {
      placedRef.current = { signature: '', placement: EMPTY_PLACEMENT }
      return EMPTY_PLACEMENT
    }
    const next = placeValidation(view, shown!, values)
    const signature = placementSignature(next)
    if (signature !== placedRef.current.signature) placedRef.current = { signature, placement: next }
    return placedRef.current.placement
  }, [view, shown, hasPlaceable, values])

  React.useLayoutEffect(() => {
    valuesRef.current = values
    valueStore.replace(values)
  }, [valueStore, values])

  // A host result moves focus when it turns invalid, not each time it arrives as a new object.
  const hostInvalid = hostValidation?.isValid === false
  React.useEffect(() => {
    if (hostInvalid) setSummaryFocus(count => count + 1)
  }, [hostInvalid])

  React.useEffect(() => {
    if (summaryFocus > 0) summaryRef.current?.focus()
  }, [summaryFocus])

  React.useEffect(() => {
    const previous = focusBeforeChange.current
    focusBeforeChange.current = null
    if (previous && !previous.isConnected) {
      const submit = formRef.current?.querySelector<HTMLButtonElement>('button.hl-schema-form__submit[type="submit"]')
      const fallback = submit ?? emptyRef.current
      fallback?.focus()
    }
  }, [view])

  React.useEffect(() => {
    if (!saveBlocked) setBlockedAttempt(false)
  }, [saveBlocked])

  const commit = React.useCallback((next: FormValues, changedPath: ValuePath) => {
    if (readOnly) return
    valueStore.proposeFieldEdit(changedPath, next)
    const active = document.activeElement
    focusBeforeChange.current = active instanceof HTMLElement && formRef.current?.contains(active) ? active : null
    if (controlledValues === undefined) {
      valuesRef.current = next
      valueStore.replaceAtPath(next, changedPath)
    }
    setValues(next)
  }, [controlledValues, readOnly, setValues, valueStore])

  const setValueAtPath = React.useCallback((path: readonly (string | number)[], value: unknown) => {
    commit(setIn(valuesRef.current, path, value) as FormValues, path)
  }, [commit])

  const handleSubmit = React.useCallback(async () => {
    if (disabled || readOnly || submittingRef.current || pendingCreateRef.current || pendingCreate) return
    if (saveBlocked) {
      setBlockedAttempt(true)
      setSummaryFocus(count => count + 1)
      return
    }
    setBlockedAttempt(false)
    const snapshot = valuesRef.current
    const attempted = Object.entries(createdTargets).filter(([key, target]) =>
      target.saveStatus !== 'saved' && valueStore.fieldValue(key, snapshot) === target.id)
    submittingRef.current = true
    setSubmitting(true)
    let failed = true
    try {
      const result = await onSubmit(snapshot)
      const next = result && typeof result === 'object' ? result : null
      setValidation(next)
      failed = next?.isValid === false || hostValidationRef.current?.isValid === false
      if (failed) setSummaryFocus(count => count + 1)
    } finally {
      const saveStatus = failed ? 'failed' : 'saved'
      if (attempted.length > 0) setCreatedTargets(previous => {
        const next = { ...previous }
        for (const [key, target] of attempted) {
          if (next[key] === target) next[key] = { ...target, saveStatus }
        }
        return next
      })
      submittingRef.current = false
      setSubmitting(false)
    }
  }, [disabled, readOnly, onSubmit, saveBlocked, pendingCreate, createdTargets, valueStore])

  const handleAction = React.useCallback((action: FormActionConfig) => {
    if (readOnly) return
    if (action.kind === 'scroll-to-section') {
      const section = action.sectionId ? sectionRefs.current[action.sectionId] : null
      if (section) {
        section.scrollIntoView({ block: 'start' })
        section.tabIndex = -1
        section.focus({ preventScroll: true })
      }
      return
    }
    onBlockAction?.(action)
  }, [onBlockAction, readOnly])

  const setSectionRef = React.useCallback((id: string, element: HTMLFieldSetElement | null) => {
    sectionRefs.current[id] = element
  }, [])

  const visibleSections = view.sections.filter(section => section.fields.length > 0 || (section.items?.length ?? 0) > 0)
  const title = resolveText(view.title, localeChain)
  const description = resolveText(view.description, localeChain)

  return (
    <ReadOnlyContext.Provider value={readOnly}>
    <ActionStateContext.Provider value={actionState}>
    <PlacementContext.Provider value={placement.byTarget}>
    <ControlRegistryContext.Provider value={registry}>
      <FormValueStoreContext.Provider value={valueStore}>
        <RecordCreateContext.Provider value={recordCreate}><form
          aria-label={title || undefined}
          className={cn('hl-schema-form', className)}
          dir={RTL_PRIMARY_SUBTAGS.has(localeChain[0]?.split('-')[0]?.toLocaleLowerCase() ?? '') ? 'rtl' : undefined}
          noValidate
          onSubmit={event => {
            event.preventDefault()
            void handleSubmit()
          }}
          ref={formRef}
        >
        {description ? <p className="hl-schema-form__description">{description}</p> : null}

        {blockedAttempt || (shown && !shown.isValid) ? (
          <div
            className="hl-schema-form__summary"
            data-error-code={blockedAttempt ? 'schema-form.submit-blocked' : undefined}
            ref={summaryRef}
            role="alert"
            tabIndex={-1}
          >
            <h2>{copy.errorSummaryTitle}</h2>
            {blockedAttempt ? <p>{copy.submitBlocked}</p> : (
              <ul>{placement.summary.map((message, index) => <li key={`${index}:${message}`}>{message}</li>)}</ul>
            )}
          </div>
        ) : null}

        {placement.unplacedNotes.length > 0 ? (
          <div className="hl-schema-form__notes" role="status">
            <ul>{placement.unplacedNotes.map((note, index) => (
              <li data-severity={note.severity} key={`${index}:${note.message}`}>{note.message}</li>
            ))}</ul>
          </div>
        ) : null}

        {visibleSections.length === 0 ? (
          <p className="hl-schema-form__empty" ref={emptyRef} tabIndex={-1}>{copy.empty}</p>
        ) : (
          visibleSections.map(section => (
            <SchemaSection
              chain={localeChain}
              disabled={disabled || readOnly || submitting}
              key={section.id}
              onAction={handleAction}
              onSet={setValueAtPath}
              section={section}
              setSectionRef={setSectionRef}
              strings={copy}
            />
          ))
        )}

        {visibleSections.length > 0 && !readOnly ? (
          <Button
            className="hl-schema-form__submit"
            variant="primary"
            loading={submitting}
            disabled={disabled || submitting || saveBlocked || Boolean(pendingCreate)}
            type="submit"
          >
            {submitting ? copy.submitting : copy.submit}
          </Button>
        ) : null}
        </form></RecordCreateContext.Provider>
      </FormValueStoreContext.Provider>
    </ControlRegistryContext.Provider>
    </PlacementContext.Provider>
    </ActionStateContext.Provider>
    </ReadOnlyContext.Provider>
  )
}

export type { ControlArgs, ControlRegistry, SchemaFormActionState, SchemaFormProps, SchemaFormStrings } from './SchemaForm.types'
export type { FormValues, FormView, ValidationError, ValidationResult } from '@harborline-platform/hlp.ui.form-view'
