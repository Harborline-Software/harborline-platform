import type * as React from 'react'

import type { RuleEvaluationResult, RuleInstance } from '@harborline-software/rule-engine'
import type {
  FormActionConfig,
  FormValues,
  FormView,
  FormViewField,
  ValidationResult,
} from '@harborline-platform/hlp.ui.form-view'

export interface SchemaFormStrings {
  recordCreate: string
  recordCreatePrerequisite: string
  recordCreatePending: string
  recordCreateUnsaved: string
  submit: string
  submitting: string
  errorSummaryTitle: string
  redacted: string
  empty: string
  addItem: string
  removeItem: string
  itemLabel: string
  controlUnavailable: string
  submitBlocked: string
}

export interface RuleGraphLike {
  evaluateInstance(instance: RuleInstance): RuleEvaluationResult
}

export interface ControlArgs {
  field: FormViewField
  chain: readonly string[]
  value: unknown
  strValue: string
  hasError: boolean
  required: boolean
  disabled: boolean
  strings: SchemaFormStrings
  onChange: (value: unknown) => void
}

export type ControlRenderer = (args: ControlArgs) => React.ReactElement

export type ControlRegistry = Record<string, ControlRenderer> & { text: ControlRenderer }

export interface SchemaFormProps {
  recordCreateCapabilities?: Readonly<Record<string, RecordCreateCapability>>
  /** Raised by a RecordPicker's create entry. Return a promise of the host's outcome to have the form select a created target; a rejected promise counts as failed. */
  onRecordCreate?: (request: RecordCreateRequest) => PromiseLike<RecordCreateOutcome> | void
  view: FormView
  ruleGraph?: RuleGraphLike | null
  initialValues?: FormValues
  values?: FormValues
  onSubmit: (values: FormValues) => Promise<ValidationResult | void> | ValidationResult | void
  onChange?: (values: FormValues) => void
  onValuesChange?: (values: FormValues) => void
  strings?: Partial<SchemaFormStrings>
  localeChain?: readonly string[]
  className?: string
  disabled?: boolean
  /** Display values without submission or host mutation callbacks. */
  readOnly?: boolean
  controls?: Record<string, ControlRenderer>
  onBlockAction?: (action: FormActionConfig) => void
  /**
   * Refusals the host holds outside a submit, from T-1317 G2, placed by the same rules as a submit
   * result and merged with it (react-jsonschema-form `extraErrors` precedent).
   */
  validation?: ValidationResult | null
  /**
   * The host's state per intent id for `intent` action blocks (T-1317 G5); an intent it does not
   * name is enabled.
   */
  actionState?: Readonly<Record<string, 'enabled' | 'disabled' | 'busy' | 'hidden'>>
}

/** What the host says an intent action may do now. */
export type SchemaFormActionState = NonNullable<SchemaFormProps['actionState']>[string]

export interface RecordCreateCapability {
  targetKind: string
  displayName: string
  indefiniteName: string
  canCreate: boolean
}

export interface RecordCreateRequest { fieldName: string; targetKind: string; text: string }

/** How the host's target form ended: saved with this id and display text, cancelled, or not saved. */
export type RecordCreateOutcome =
  | { status: 'created'; id: string; displayText: string }
  | { status: 'cancelled' }
  | { status: 'failed' }
