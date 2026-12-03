import type { RuleDefinitionExpression, RuleDefinitionValueType } from '@harborline-software/rule-authoring'
import type { FormActionConfig, FormValues, FormView, ValidationResult } from '@harborline-platform/hlp.ui.form-view'
import type { RuleGraphLike, SchemaFormActionState } from '@harborline-platform/hlp.ui.schema-form'

export type LayoutMedium = 'screen' | 'page'
export type LayoutContainerToken = 'sm' | 'md' | 'lg'
export type LayoutIntent = 'capture' | 'observe' | 'issue'
export type LayoutContainerFlow = 'stack' | 'flow' | 'areas'
export type LayoutAlignment = 'start' | 'center' | 'end' | 'stretch'
export type LayoutSizing = 'hug' | 'fill' | 'fixed'

export interface LayoutRuntimeDiagnostic { readonly code: string; readonly pointer: string }
export interface LayoutRuntimeBlock { readonly id: string; readonly kind: string; readonly depth: number; readonly zone?: string }
/** DES-0052 C1, layout-eng-26: the authority the platform returned with the surface. The lane derives nothing from it. */
export interface LayoutRuntimeAuthority { readonly canSubmit: boolean }
export interface LayoutRuntimePlan {
  readonly definitionId: string
  readonly definitionVersionId: string
  readonly medium: LayoutMedium
  readonly flow: readonly LayoutRuntimeBlock[]
  readonly staticRegions: readonly LayoutRuntimeBlock[]
  readonly diagnostics?: readonly LayoutRuntimeDiagnostic[]
  /** Absent, the surface is read-only: no authority, no submit. */
  readonly authority?: LayoutRuntimeAuthority
}
/** `onSubmit` hands the submit to the host, which re-asks the platform's gate before any write. */
export interface LayoutRuntimeProps { readonly plan: LayoutRuntimePlan; readonly onSubmit?: () => void }

/** The five binding kinds a block may carry (DES-0052 layout-ck-21 to layout-ck-25). */
export type LayoutBindingKind = 'record_field' | 'query' | 'measure' | 'template' | 'static'

/**
 * One authored binding: the kind, and the name it resolves by. A binding whose `name` is
 * empty is the `needs a binding` state — the block is preserved and rebound one at a time
 * rather than deleted (layout-auth-31).
 */
export interface LayoutAuthoringBinding {
  readonly kind: LayoutBindingKind
  readonly name: string
}

/**
 * What a capture block narrows (layout-ck-30): it may add a requirement and name registered
 * validation rules (layout-auth-21), never remove what Records declared.
 */
export interface LayoutAuthoringCapture {
  /** layout-auth-29 (T-724 ruling 78): true adds a requirement; absent is no override. The editor never writes false. */
  readonly required?: true
  readonly validationRules?: readonly string[]
  /** layout-auth-22: the prompt this surface shows for the field, in its own context only. */
  readonly promptOverride?: string
  /** layout-bound-3: the registered field control this capture field uses; absent is the runtime's choice. */
  readonly control?: string
}

/** A Rules named predicate's exact pin (rules-ck-22): nothing floats. */
export interface LayoutPredicatePin { readonly name: string; readonly version: string; readonly digest: string }

/**
 * layout-ck-29: a guard holds exactly one of a Rules expression, compiled at publish, or a named
 * predicate by exact pin, resolved from the definition's pinned closure. Both fail closed.
 */
export type LayoutAuthoringShowWhen =
  | { readonly expression: string; readonly predicate?: never }
  | { readonly predicate: LayoutPredicatePin; readonly expression?: never }

export interface LayoutAuthoringBlock {
  readonly id: string
  readonly kind: string
  readonly binding?: LayoutAuthoringBinding
  /** The block this one is authored inside; absent means the surface root. */
  readonly parentId?: string
  /** layout-auth-18: the block repeats its children once per row of its collection binding. */
  readonly repeating?: boolean
  /** The flow this block arranges its children in; admission requires one on a repeating block or any parent (T-724 ruling 41). */
  readonly container?: LayoutContainerFlow
  /** layout-auth-19: the declared Records relationship this block observes; only the key is stored. */
  readonly relatedRelationship?: string
  /** layout-ck-29, layout-auth-20: the block's guard, holding exactly one form; absent, the block always shows. */
  readonly showWhen?: LayoutAuthoringShowWhen
  /** The guided expression `showWhen` was lowered from; absent when the guard was written as raw text (T-724 ruling 39). */
  readonly showWhenGuide?: RuleDefinitionExpression
  /** The capture properties a capture block narrows with (layout-ck-30). */
  readonly capture?: LayoutAuthoringCapture
  /** layout-auth-33: the selection this block opens with. Authored; the live selection is never stored. */
  readonly defaultSelection?: string
  /** layout-auth-34: the ids of the other blocks on this surface this block's selection filters. */
  readonly filterTargets?: readonly string[]
  readonly intent?: LayoutIntent
  readonly zone?: string
  readonly width?: LayoutSizing
  readonly height?: LayoutSizing
  readonly justifySelf?: LayoutAlignment
  readonly alignSelf?: LayoutAlignment
  readonly staticRegion?: string
  readonly widgetId?: string
  readonly breakBefore?: boolean
  readonly avoidPageBreak?: boolean
}
export interface LayoutAuthoringPageRun { readonly id: string; readonly pageLayoutId: string; readonly pageMasterId: string }
export interface LayoutAuthoringDraft {
  readonly name: string
  readonly medium: LayoutMedium
  readonly defaultIntent?: LayoutIntent
  readonly containerFlow?: LayoutContainerFlow
  readonly collapseBelow?: LayoutContainerToken
  readonly density?: 'comfortable' | 'compact'
  readonly gap?: number
  readonly blocks: readonly LayoutAuthoringBlock[]
  readonly pageRuns?: readonly LayoutAuthoringPageRun[]
  /** layout-auth-35: the released surfaces a reader may drill through to from this one. */
  readonly drillThroughTargets?: readonly string[]
}
/** One name a binding picker can offer for its kind. */
export interface LayoutBindableName { readonly id: string; readonly label: string }

export interface LayoutAuthoringCatalogue {
  readonly blockKinds: readonly { readonly id: string; readonly label: string }[]
  readonly zones: readonly string[]
  /** The names offered per binding kind; `static` is authored on the block, so it is absent. */
  readonly bindables?: Partial<Record<Exclude<LayoutBindingKind, 'static'>, readonly LayoutBindableName[]>>
  readonly pageLayouts?: readonly { readonly id: string; readonly label: string }[]
  readonly pageMasters?: readonly { readonly id: string; readonly label: string }[]
  readonly staticRegions?: readonly string[]
  readonly helmWidgets?: readonly { readonly id: string; readonly label: string }[]
  /** The Records relationships declared on the surface's record type, by key (layout-auth-19). */
  readonly relationships?: readonly LayoutBindableName[]
  /** The record fields Records declares required; a capture block cannot drop them (layout-auth-21). */
  readonly requiredFields?: readonly string[]
  /** The registered validation rules a capture block may name (layout-auth-21, layout-bound-8). */
  readonly validationRules?: readonly LayoutBindableName[]
  /** The released surfaces a drill-through may name (layout-auth-35). */
  readonly drillTargets?: readonly LayoutBindableName[]
  /** The field controls the host registers for capture fields (layout-bound-3). */
  readonly fieldControls?: readonly LayoutBindableName[]
  /** The record fields whose value domain picks their editor; they take no authored control (layout-bound-10). */
  readonly valueDomainFields?: readonly string[]
  /** The references a show_when guard may read, offered by the guided expression editor (layout-auth-20). */
  readonly guardReferences?: readonly { readonly id: string; readonly label: string; readonly valueType: RuleDefinitionValueType }[]
  /** The named predicates a show_when guard may cite, each by its exact pin (layout-ck-29). */
  readonly predicates?: readonly { readonly label: string; readonly pin: LayoutPredicatePin }[]
}
/** T-724 rulings 61 and 80: the stage that refused. Always stated; there is no default (ruling 79). */
export type LayoutRefusalStage = 'author' | 'publish' | 'install' | 'render'
/** One stable refusal tuple; `target` names the fetchable definition and is present only when the platform judged it safe to reveal. */
export interface LayoutRefusal { readonly code: string; readonly pointer: string; readonly target?: string }
/** The shared refusal envelope, `{ stage, refusals: [{ code, pointer, target? }] }`, as the platform returned it (T-583 item 2). */
export interface LayoutRefusalEnvelope { readonly stage: LayoutRefusalStage; readonly refusals: readonly LayoutRefusal[] }
export interface LayoutAuthoringEditorProps {
  readonly value: LayoutAuthoringDraft
  readonly catalogue: LayoutAuthoringCatalogue
  readonly onChange: (value: LayoutAuthoringDraft) => void
  /** The platform's refusal of this draft, displayed verbatim: the editor adds no message or policy of its own. */
  readonly refusal?: LayoutRefusalEnvelope
}

/** DES-0056 execution-runtime-ck-4: one execution-trace step, verbatim. */
export interface LayoutExecutionTraceStep { readonly ordinal: number; readonly phase: string; readonly status: string }
/** DES-0056 execution-runtime-ck-3, as the host's authorized read returned it; `accessDecisionId` null is no recorded decision. */
export interface LayoutRunReceipt {
  readonly runId: string
  readonly status: string
  readonly accessDecisionId: string | null
  readonly trace: readonly LayoutExecutionTraceStep[]
}
/** What following the Access decision link yielded; the platform classifies it (LayoutExecutionObservation). */
export type LayoutAccessEvidence = 'absent' | 'missing' | 'forbidden' | 'malformed' | 'valid'
export interface LayoutAccessTraceStage { readonly ordinal: number; readonly stage: string; readonly facts: readonly string[] }
export interface LayoutAccessTrace {
  readonly evidence: LayoutAccessEvidence
  readonly version: number | null
  readonly stages: readonly LayoutAccessTraceStage[]
  readonly decidingGrant: string | null
}
/** layout-eng-30: `readAccessTrace` is asked only when the disclosure opens, by the receipt's decision identity. */
export interface LayoutExecutionReceiptProps {
  readonly receipt: LayoutRunReceipt
  readonly readAccessTrace: (accessDecisionId: string) => Promise<LayoutAccessTrace>
}

/**
 * T-1317 G1 (ADR-0092 decision 4, DES-0052): the content a capture surface is bound to. `revision`
 * is the store's expected revision, carried byte-exactly as a canonical decimal Int64 string and
 * never placed in `values`.
 */
export interface CaptureDraft {
  readonly identity: string
  readonly revision?: string
  readonly values: FormValues
}
/** What the surface reports after a local edit, on Discard, and with each submit or intent. */
export interface CaptureChange extends CaptureDraft {
  /** The surface's local generation; it is never derived from or compared with the revision. */
  readonly generation: number
}
/** Refusals the host holds for one write, shown only while identity, revision and generation match. */
export interface CaptureValidation {
  readonly identity: string
  readonly revision?: string
  readonly generation: number
  readonly result: ValidationResult
}
/** `definition` holds a replacement behind Keep or Discard while edited; `record` keeps edits silently. */
export type CaptureBinding = 'definition' | 'record'
export interface CaptureSurfaceStrings {
  readonly held: string
  readonly keep: string
  readonly discard: string
  readonly revisionRejected: string
}
export type CaptureSubmitOutcome = { readonly status: 'accepted' } | { readonly status: 'refused'; readonly reasons: ValidationResult }
export interface CaptureSurfaceProps {
  readonly view: FormView
  readonly draft: CaptureDraft
  readonly binding?: CaptureBinding
  readonly readOnly?: boolean
  readonly ruleGraph?: RuleGraphLike | null
  readonly validation?: CaptureValidation
  /** The host's state per intent id; while a replacement is held every intent is disabled. */
  readonly actionState?: Readonly<Record<string, SchemaFormActionState>>
  readonly onChange?: (change: CaptureChange) => void
  /** The host writes the draft (the definition-draft route for a definition binding) and answers with `validation`; the form stays submitting until a returned promise settles. */
  readonly onSubmit?: ((change: CaptureChange) => void) | ((change: CaptureChange) => CaptureSubmitOutcome | Promise<CaptureSubmitOutcome>)
  readonly onIntent?: (action: FormActionConfig, change: CaptureChange) => void
  readonly strings?: Partial<CaptureSurfaceStrings>
}
