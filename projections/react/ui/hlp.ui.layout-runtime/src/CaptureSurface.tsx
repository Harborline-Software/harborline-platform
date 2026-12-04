import * as React from 'react'
import { Button } from '@harborline-platform/hlp.ui.button'
import type { FormActionConfig, FormValues, FormView, FormViewItem } from '@harborline-platform/hlp.ui.form-view'
import { SchemaForm, type SchemaFormActionState } from '@harborline-platform/hlp.ui.schema-form'
import type { CaptureChange, CaptureDraft, CaptureSurfaceProps, CaptureSurfaceStrings } from './LayoutRuntime.types'

const DEFAULT_STRINGS: CaptureSurfaceStrings = {
  held: 'A newer revision arrived while you were editing.',
  keep: 'Keep edits',
  discard: 'Discard edits',
  revisionRejected: 'The host supplied a revision that is not canonical; it was not loaded.',
}

const MAX_REVISION = '9223372036854775807'
/** A canonical ASCII decimal Int64 string: no sign, no leading zero, at most Int64.MaxValue. */
export function isCanonicalRevision(revision: string | undefined): boolean {
  if (revision === undefined) return true
  if (!/^(0|[1-9][0-9]*)$/.test(revision)) return false
  return revision.length < MAX_REVISION.length || (revision.length === MAX_REVISION.length && revision <= MAX_REVISION)
}

function sameBase(left: CaptureDraft, right: CaptureDraft | null): boolean {
  return left.identity === right?.identity && left.revision === right.revision
}

function intentIds(items: readonly FormViewItem[]): string[] {
  return items.flatMap(item => item.kind === 'action' && item.action.kind === 'intent' && item.action.intentId !== undefined
    ? [item.action.intentId]
    : item.kind === 'group' || item.kind === 'collection' ? intentIds(item.items) : [])
}

function allIntents(view: FormView): string[] {
  return view.sections.flatMap(section => intentIds(section.items ?? []))
}

interface Session {
  /** Null until a draft with a canonical revision arrives; a refused first draft is never adopted. */
  base: CaptureDraft | null
  values: FormValues
  generation: number
  dirty: boolean
  held: CaptureDraft | null
  kept: CaptureDraft | null
  rejected: boolean
}

/**
 * The layout runtime's capture-surface host (T-1317 G1): renders a capture block's FormView
 * through SchemaForm over a bound draft. It owns the local generation that fences refusals,
 * holds a replacement behind Keep or Discard while a definition is edited, carries the revision
 * outside the candidate, and passes read-only through. Writes stay with the host.
 */
export function CaptureSurface({
  view, draft, ruleGraph, binding = 'record', readOnly = false, validation, actionState, onChange, onSubmit, onIntent, strings,
}: CaptureSurfaceProps) {
  const copy = { ...DEFAULT_STRINGS, ...strings }
  const [submitting, setSubmitting] = React.useState(false)
  const [session, setSession] = React.useState<Session>(() => isCanonicalRevision(draft.revision)
    ? { base: draft, values: draft.values, generation: 0, dirty: false, held: null, kept: null, rejected: false }
    : { base: null, values: {}, generation: 0, dirty: false, held: null, kept: null, rejected: true })
  // Adjusting state while rendering, React's pattern for state derived from a changed prop.
  const [offered, setOffered] = React.useState(draft)
  if (offered !== draft) {
    setOffered(draft)
    const next = adopt(session, draft, binding)
    if (next !== session) setSession(next)
  }

  // Only reachable from the form, which renders only once a draft is adopted.
  const change = (state: Session): CaptureChange => ({ identity: state.base!.identity, revision: state.base!.revision, generation: state.generation, values: state.values })
  const emit = (state: Session) => { if (!readOnly) onChange?.(change(state)) }

  const edit = (values: FormValues) => {
    if (readOnly) return
    const next = { ...session, values, generation: session.generation + 1, dirty: true }
    setSession(next)
    emit(next)
  }
  const keep = () => {
    if (readOnly || submitting || !session.held) return
    setSession({ ...session, held: null, kept: session.held })
  }
  const discard = () => {
    if (readOnly || submitting || !session.held) return
    const next = { ...session, base: session.held, values: session.held.values, generation: session.generation + 1, dirty: false, held: null, kept: null }
    setSession(next)
    emit(next)
  }

  const fenced = validation
    && validation.identity === session.base?.identity
    && validation.revision === session.base?.revision
    && validation.generation === session.generation
    ? validation.result
    : null
  const states = React.useMemo<Readonly<Record<string, SchemaFormActionState>> | undefined>(() => session.held
    ? Object.fromEntries(allIntents(view).map(id => [id, actionState?.[id] === 'hidden' ? 'hidden' as const : 'disabled' as const]))
    : actionState, [actionState, session.held, view])

  return (
    <div className="hl-capture-surface" data-capture-binding={binding} data-generation={session.generation}>
      {session.rejected ? <p className="hl-capture-surface__status" role="status">{copy.revisionRejected}</p> : null}
      {session.held ? (
        <div className="hl-capture-surface__held" role="alert">
          <p>{copy.held}</p>
          <Button disabled={readOnly || submitting} onClick={keep} type="button">{copy.keep}</Button>
          <Button disabled={readOnly || submitting} onClick={discard} type="button">{copy.discard}</Button>
        </div>
      ) : null}
      {session.base ? <SchemaForm
        actionState={states}
        onBlockAction={(action: FormActionConfig) => { if (!readOnly && !session.held && action.kind === 'intent') onIntent?.(action, change(session)) }}
        onChange={edit}
        onSubmit={async () => {
          if (readOnly) return
          const submitted = session
          setSubmitting(true)
          try {
            const outcome = await onSubmit?.(change(submitted))
            if (outcome?.status === 'accepted') setSession(current => current.generation === submitted.generation && current.base === submitted.base ? { ...current, dirty: false } : current)
            return outcome?.status === 'refused' ? outcome.reasons : undefined
          } finally {
            setSubmitting(false)
          }
        }}
        readOnly={readOnly}
        ruleGraph={ruleGraph}
        validation={fenced}
        values={session.values}
        view={view}
      /> : null}
    </div>
  )
}

/** How an offered draft lands: an echo or a refused revision changes nothing, a clean surface takes it. */
function adopt(session: Session, draft: CaptureDraft, binding: CaptureSurfaceProps['binding']): Session {
  if (!isCanonicalRevision(draft.revision)) return session.rejected ? session : { ...session, rejected: true }
  const settled = session.rejected ? { ...session, rejected: false } : session
  if (sameBase(draft, settled.base)) return settled.held ? { ...settled, held: null } : settled
  if (!settled.dirty) return { ...settled, base: draft, values: draft.values, generation: settled.generation + 1, held: null, kept: null }
  if (binding !== 'definition') return settled
  if (settled.kept && sameBase(draft, settled.kept)) return settled.held ? { ...settled, held: null } : settled
  return { ...settled, held: draft }
}
