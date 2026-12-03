import { act, fireEvent, render, screen } from '@testing-library/react'
import session from '../../../../../../_shared/layout/capture-surface-session.json'
import type { FormView } from '@harborline-platform/hlp.ui.form-view'
import { CaptureSurface } from '../CaptureSurface'
import { evaluation } from '../../../hlp.ui.schema-form/src/__tests__/fixtures'
import type { CaptureChange, CaptureDraft } from '../LayoutRuntime.types'

const text = (value: string) => ({ defaultLocale: 'en', values: { en: value } })
const view: FormView = {
  formId: 'capture', version: '1', title: text('Capture'),
  sections: [{ id: 'main', title: text('Main'), fields: [], items: [
    { kind: 'field', key: 'name', field: { name: 'name', label: text('Name'), isSensitive: false, isReadable: true, controlHint: 'text' } },
    { kind: 'action', key: 'preview', action: { kind: 'intent', label: text('Preview'), intentId: 'preview' } },
  ] }],
}
const loaded = session.loaded as CaptureDraft
const incoming = session.incoming as CaptureDraft
const generation = (container: HTMLElement) => container.querySelector('.hl-capture-surface')!.getAttribute('data-generation')
const nameInput = () => screen.getByRole('textbox', { name: 'Name' })

describe('CaptureSurface (T-1317 G1)', () => {
  it('adopts a replacement after a successful submit', async () => {
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} onSubmit={() => ({ status: 'accepted' })} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit' })) })
    rerender(<CaptureSurface binding="definition" draft={incoming} onSubmit={() => ({ status: 'accepted' })} view={view} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(nameInput()).toHaveValue('Renamed elsewhere')
  })
  it('keeps edits after a refused submit', async () => {
    const submit = () => ({ status: 'refused' as const, reasons: { isValid: false, errors: [] } })
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} onSubmit={submit} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Submit' })) })
    rerender(<CaptureSurface binding="definition" draft={incoming} onSubmit={submit} view={view} />)
    expect(screen.getByText('A newer revision arrived while you were editing.')).toBeInTheDocument()
    expect(nameInput()).toHaveValue(session.localName)
  })
  it('capture-surface.clean-replace: a new revision replaces a clean surface silently and advances the generation', () => {
    const { container, rerender } = render(<CaptureSurface binding="definition" draft={loaded} view={view} />)
    expect(generation(container)).toBe('0')
    rerender(<CaptureSurface binding="definition" draft={incoming} view={view} />)
    expect(nameInput()).toHaveValue('Renamed elsewhere')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(generation(container)).toBe('1')
  })

  it('capture-surface.held-replacement: dirty definition edits hold a new revision behind Keep or Discard and are never overwritten', () => {
    const changes: CaptureChange[] = []
    const { container, rerender } = render(<CaptureSurface binding="definition" draft={loaded} onChange={change => changes.push(change)} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    expect(changes.at(-1)).toStrictEqual({ identity: loaded.identity, revision: '9007199254740993', generation: 1, values: { name: session.localName, kept: { bytes: ['same'] } } })
    rerender(<CaptureSurface binding="definition" draft={incoming} onChange={change => changes.push(change)} view={view} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(nameInput()).toHaveValue(session.localName)
    expect(screen.getByRole('button', { name: 'Preview' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Keep edits' }))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(nameInput()).toHaveValue(session.localName)
    expect(generation(container)).toBe('1')
    // A kept revision offered again does not re-prompt.
    rerender(<CaptureSurface binding="definition" draft={{ ...incoming }} onChange={change => changes.push(change)} view={view} />)
    expect(screen.queryByRole('alert')).toBeNull()
    const newer = { ...incoming, revision: '9007199254740995' }
    rerender(<CaptureSurface binding="definition" draft={newer} onChange={change => changes.push(change)} view={view} />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect(nameInput()).toHaveValue('Renamed elsewhere')
    expect(changes.at(-1)).toStrictEqual({ identity: loaded.identity, revision: '9007199254740995', generation: 2, values: incoming.values })
  })

  it('keeps hidden intents hidden while a replacement is held', () => {
    const states = { preview: 'hidden' as const }
    const { rerender } = render(<CaptureSurface actionState={states} binding="definition" draft={loaded} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull()
    rerender(<CaptureSurface actionState={states} binding="definition" draft={incoming} view={view} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Preview' })).toBeNull()
  })

  it('clears a stale hold when the loaded revision is offered again', () => {
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    rerender(<CaptureSurface binding="definition" draft={incoming} view={view} />)
    expect(screen.getByRole('alert')).toBeInTheDocument()
    rerender(<CaptureSurface binding="definition" draft={{ ...loaded }} view={view} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(nameInput()).toHaveValue(session.localName)
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled()
  })

  it('forwards the rule graph to the form', () => {
    const graph = { evaluateInstance: vi.fn(() => evaluation({ visibility: [['field:name', { visible: false }]] })) }
    render(<CaptureSurface draft={loaded} ruleGraph={graph} view={view} />)
    expect(graph.evaluateInstance).toHaveBeenCalled()
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull()
  })

  it('capture-surface.record-binding: dirty record edits keep the local values without a prompt', () => {
    const { rerender } = render(<CaptureSurface draft={loaded} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    rerender(<CaptureSurface draft={incoming} view={view} />)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(nameInput()).toHaveValue(session.localName)
  })

  it('capture-surface.generation-fence: refusals show only for the current identity, revision and generation', () => {
    const refusal = { isValid: false, errors: [session.refusal as never] }
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    rerender(<CaptureSurface binding="definition" draft={loaded} validation={{ identity: loaded.identity, revision: loaded.revision, generation: 0, result: refusal }} view={view} />)
    expect(document.getElementById('name-error')).toBeNull()
    rerender(<CaptureSurface binding="definition" draft={loaded} validation={{ identity: loaded.identity, revision: '9007199254740994', generation: 1, result: refusal }} view={view} />)
    expect(document.getElementById('name-error')).toBeNull()
    rerender(<CaptureSurface binding="definition" draft={loaded} validation={{ identity: loaded.identity, revision: '9007199254740993', generation: 1, result: refusal }} view={view} />)
    expect(document.getElementById('name-error')).toHaveTextContent('That name is already used.')
  })

  it('capture-surface.revision-byte-exact: submit and intents carry the revision as given, never in the candidate; a non-canonical revision is refused', () => {
    const submits: CaptureChange[] = []
    const intents: [string | undefined, CaptureChange][] = []
    const { container, rerender } = render(<CaptureSurface binding="definition" draft={loaded} onIntent={(action, change) => intents.push([action.intentId, change])} onSubmit={change => submits.push(change)} view={view} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(submits).toStrictEqual([{ identity: loaded.identity, revision: '9007199254740993', generation: 0, values: loaded.values }])
    expect(intents).toStrictEqual([['preview', { identity: loaded.identity, revision: '9007199254740993', generation: 0, values: loaded.values }]])
    for (const revision of session.nonCanonicalRevisions) {
      rerender(<CaptureSurface binding="definition" draft={{ ...incoming, revision }} view={view} />)
      expect(nameInput()).toHaveValue('North berth')
      expect(container.querySelector('.hl-capture-surface__status')).toBeInTheDocument()
      expect(generation(container)).toBe('0')
    }
  })

  it('capture-surface.rejected-first-draft: a non-canonical first revision is not adopted, and a canonical draft then loads', () => {
    for (const revision of session.nonCanonicalRevisions) {
      const emitted = vi.fn()
      const { container, rerender, unmount } = render(<CaptureSurface binding="definition" draft={{ ...loaded, revision }} onChange={emitted} onIntent={emitted} onSubmit={emitted} view={view} />)
      expect(container.querySelector('.hl-capture-surface__status')).toBeInTheDocument()
      expect(screen.queryByRole('textbox')).toBeNull()
      expect(screen.queryByRole('button')).toBeNull()
      rerender(<CaptureSurface binding="definition" draft={loaded} onChange={emitted} onIntent={emitted} onSubmit={emitted} view={view} />)
      expect(container.querySelector('.hl-capture-surface__status')).toBeNull()
      expect(nameInput()).toHaveValue('North berth')
      fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
      expect(emitted).toHaveBeenCalledTimes(1)
      expect(emitted.mock.calls[0][0]).toMatchObject({ identity: loaded.identity, revision: '9007199254740993', values: loaded.values })
      unmount()
    }
  })

  it('capture-surface.async-submit: the form stays submitting until the host write settles', async () => {
    let settle!: () => void
    const write = new Promise<void>(resolve => { settle = resolve })
    render(<CaptureSurface binding="definition" draft={loaded} onSubmit={() => write} view={view} />)
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(await screen.findByRole('button', { name: 'Submitting…' })).toBeDisabled()
    expect(nameInput()).toBeDisabled()
    await act(async () => { settle(); await write })
    expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
  })

  it('disables hold decisions while a submit is in flight', async () => {
    let settle!: () => void
    const write = new Promise<void>(resolve => { settle = resolve })
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} onSubmit={() => write} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    rerender(<CaptureSurface binding="definition" draft={incoming} onSubmit={() => write} view={view} />)
    expect(screen.getByRole('button', { name: 'Keep edits' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Discard edits' })).toBeDisabled()
    await act(async () => { settle(); await write })
    expect(screen.getByRole('button', { name: 'Keep edits' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Discard edits' })).toBeEnabled()
  })

  it('capture-surface.read-only: read-only passes through, disables Keep and Discard, and emits nothing', () => {
    const emitted = vi.fn()
    const { rerender } = render(<CaptureSurface binding="definition" draft={loaded} onChange={emitted} view={view} />)
    fireEvent.change(nameInput(), { target: { value: session.localName } })
    emitted.mockClear()
    rerender(<CaptureSurface binding="definition" draft={incoming} onChange={emitted} onIntent={emitted} onSubmit={emitted} readOnly view={view} />)
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep edits' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard edits' }))
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull()
    expect(emitted).not.toHaveBeenCalled()
  })
})
