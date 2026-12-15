import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FormView } from '@harborline-platform/hlp.ui.form-view'
import { SchemaForm } from '../SchemaForm'
import type { RecordCreateOutcome } from '../SchemaForm.types'
import { evaluation, field, form, section } from './fixtures'

// T-1228/create-and-return. Oracles: ADR-0176 decisions 6 to 9 for the behaviour; hand-written
// values, ids and display text below for every expected value; never values read back from the form.
afterEach(cleanup)
const capability = { targetKind: 'facility.asset', displayName: 'asset', indefiniteName: 'an asset', canCreate: true }
const initial = { title: 'Leak', primaryAsset: 'Beta', notes: '' }
const edited = { title: 'Pump overheats', primaryAsset: 'Beta', notes: 'Check bearings' }
const created: RecordCreateOutcome = { status: 'created', id: 'asset-7', displayText: 'Pump 7 (north)' }

function view() {
  return FormView.normalize(form([section('main', [
    field('title', 'Title'),
    field('primaryAsset', 'Asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] }),
    field('notes', 'Notes'),
  ])]))
}

function deferred() {
  let resolve!: (outcome: RecordCreateOutcome) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<RecordCreateOutcome>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

function setUp(onSubmit: (values: Record<string, unknown>) => unknown = () => undefined) {
  const pending = deferred()
  const request = vi.fn((_: unknown) => pending.promise)
  const changed = vi.fn()
  const submit = vi.fn(onSubmit)
  render(<SchemaForm view={view()} initialValues={initial} recordCreateCapabilities={{ primaryAsset: capability }}
    onRecordCreate={request} onChange={changed} onSubmit={submit as never} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Pump overheats' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Check bearings' } })
  const picker = screen.getByRole('combobox', { name: 'Asset' }) as HTMLInputElement
  return { pending, request, changed, submit, picker }
}

function chooseCreate(picker: HTMLElement, text: string) {
  fireEvent.change(picker, { target: { value: text } })
  fireEvent.click(screen.getByText(`Create asset '${text}'`))
}

const formElement = () => screen.getByRole('form', { name: 'Fixture form' })

it('CR-1 created selects the new record, keeps both edits, reports the change and submits nothing', async () => {
  const { pending, request, changed, submit, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  expect(request).toHaveBeenCalledExactlyOnceWith({ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 7' })
  expect(screen.getByRole('status').textContent).toBe("Creating asset 'Pump 7'…")
  expect(changed).toHaveBeenLastCalledWith(edited)
  await act(async () => { pending.resolve(created) })
  expect(changed).toHaveBeenLastCalledWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
  expect(submit).not.toHaveBeenCalled()
  expect(screen.queryByRole('status')).toBeNull()
  expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Pump overheats')
  expect((screen.getByRole('textbox', { name: 'Notes' }) as HTMLInputElement).value).toBe('Check bearings')
  fireEvent.submit(formElement())
  expect(submit).toHaveBeenCalledExactlyOnceWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
})

it.each([
  ['cancelled', (p: ReturnType<typeof deferred>) => p.resolve({ status: 'cancelled' })],
  ['failed', (p: ReturnType<typeof deferred>) => p.resolve({ status: 'failed' })],
  ['rejected', (p: ReturnType<typeof deferred>) => p.reject(new Error('target save refused'))],
])('CR-2 %s keeps both edits and selects nothing', async (_, complete) => {
  const { pending, changed, submit, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  await act(async () => { complete(pending) })
  expect(changed).toHaveBeenLastCalledWith(edited)
  expect(picker.value).toBe('Beta')
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.submit(formElement())
  expect(submit).toHaveBeenCalledExactlyOnceWith(edited)
})

it('CR-3 a failed submit keeps the created selection, says the target exists, and a retry sends the same values', async () => {
  const results: unknown[] = [{ isValid: false, errors: [{ jsonPointer: '/title', message: 'Title is taken', kind: 'Schema' }] }, undefined]
  const { pending, submit, picker } = setUp(() => results.shift())
  chooseCreate(picker, 'Pump 7')
  await act(async () => { pending.resolve(created) })
  expect(screen.queryByText(/This record is not saved yet/)).toBeNull()
  await act(async () => { fireEvent.submit(formElement()) })
  const expected = { title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' }
  expect(picker.value).toBe('Pump 7 (north)')
  expect(screen.getByText("Created asset 'Pump 7 (north)'. This record is not saved yet.").getAttribute('role')).toBe('status')
  await act(async () => { fireEvent.submit(formElement()) })
  expect(submit).toHaveBeenCalledTimes(2)
  expect(submit).toHaveBeenNthCalledWith(1, expected)
  expect(submit).toHaveBeenNthCalledWith(2, expected)
  expect(picker.value).toBe('Pump 7 (north)')
  expect(screen.queryByText(/This record is not saved yet/)).toBeNull()
})

it('CR-4 a created id outside the permitted values is selected and listed once with its display text', async () => {
  const { pending, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  await act(async () => { pending.resolve(created) })
  expect(picker.value).toBe('Pump 7 (north)')
  fireEvent.change(picker, { target: { value: 'Pump' } })
  const options = screen.getAllByRole('option')
  expect(options.map(option => option.textContent)).toEqual(['✓Pump 7 (north)', "Create asset 'Pump'"])
  expect(options[0]!.getAttribute('aria-selected')).toBe('true')
})

it('CR-4 a created id already permitted is selected without a second entry', async () => {
  const { pending, picker } = setUp()
  chooseCreate(picker, 'Alp')
  await act(async () => { pending.resolve({ status: 'created', id: 'Alpha', displayText: 'Alpha' }) })
  expect(picker.value).toBe('Alpha')
  fireEvent.change(picker, { target: { value: 'Al' } })
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['✓Alpha', "Create asset 'Al'"])
})

it('CR-5 a second create request while one is outstanding raises nothing to the host', async () => {
  const { pending, request, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  chooseCreate(picker, 'Pump 8')
  expect(request).toHaveBeenCalledTimes(1)
  await act(async () => { pending.resolve({ status: 'cancelled' }) })
  chooseCreate(picker, 'Pump 8')
  expect(request).toHaveBeenCalledTimes(2)
  expect(request).toHaveBeenLastCalledWith({ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 8' })
})

it('CR-3 the unsaved note follows the created selection and stays gone once the record saves', async () => {
  const invalid = { isValid: false, errors: [{ jsonPointer: '/title', message: 'Title is taken', kind: 'Schema' }] }
  const results: unknown[] = [invalid, invalid, undefined, invalid]
  const { pending, changed, picker } = setUp(() => results.shift())
  const note = "Created asset 'Pump 7 (north)'. This record is not saved yet."
  chooseCreate(picker, 'Pump 7')
  await act(async () => { pending.resolve(created) })
  await act(async () => { fireEvent.submit(formElement()) })
  expect(screen.getByText(note)).toBeTruthy()
  fireEvent.change(picker, { target: { value: 'Al' } })
  fireEvent.click(screen.getByRole('option', { name: 'Alpha' }))
  expect(changed).toHaveBeenLastCalledWith({ title: 'Pump overheats', primaryAsset: 'Alpha', notes: 'Check bearings' })
  expect(screen.queryByText(note)).toBeNull()
  fireEvent.change(picker, { target: { value: 'Pump' } })
  fireEvent.click(screen.getByRole('option', { name: 'Pump 7 (north)' }))
  expect(changed).toHaveBeenLastCalledWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
  await act(async () => { fireEvent.submit(formElement()) })
  expect(screen.getByText(note)).toBeTruthy()
  await act(async () => { fireEvent.submit(formElement()) })
  expect(screen.queryByText(note)).toBeNull()
  await act(async () => { fireEvent.submit(formElement()) })
  expect(picker.value).toBe('Pump 7 (north)')
  expect(screen.queryByText(note)).toBeNull()
})

it('CR-5 a handler that returns nothing raises each request and leaves nothing outstanding', () => {
  const request = vi.fn()
  render(<SchemaForm view={view()} initialValues={initial} recordCreateCapabilities={{ primaryAsset: capability }}
    onRecordCreate={request} onSubmit={() => undefined} />)
  const picker = screen.getByRole('combobox', { name: 'Asset' })
  chooseCreate(picker, 'Pump 7')
  chooseCreate(picker, 'Pump 8')
  expect(request.mock.calls).toEqual([
    [{ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 7' }],
    [{ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 8' }],
  ])
  expect(screen.queryByRole('status')).toBeNull()
})

// Unblock items for platform #649. Oracles: ADR-0176 decision 9 (a failed save keeps the selection and says the target
// was created; nothing waits once the record saves) and the slice's scope line 6 (one pending target per field), with
// literal ids, display text and messages below.
function twoPickerView() {
  return FormView.normalize(form([section('main', [
    field('primaryAsset', 'Asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] }),
    field('backupAsset', 'Backup asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] }),
  ])]))
}

it('CR-3 a submit that throws is a failed save: the selection stays and the note says the target was created', async () => {
  const thrown = new Error('save refused by the host')
  const { pending, submit, picker } = setUp(() => { throw thrown })
  const rejections: unknown[] = []
  const vitestListeners = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', reason => { rejections.push(reason) })
  try {
    chooseCreate(picker, 'Pump 7')
    await act(async () => { pending.resolve(created) })
    await act(async () => { fireEvent.submit(formElement()) })
    await act(() => new Promise(resolve => setTimeout(resolve, 0)))
  } finally {
    process.removeAllListeners('unhandledRejection')
    for (const listener of vitestListeners) process.on('unhandledRejection', listener)
  }
  // The form rethrows a host's thrown save (unchanged behaviour); this test expects exactly that one rejection.
  expect(rejections).toEqual([thrown])
  expect(submit).toHaveBeenCalledExactlyOnceWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
  expect(picker.value).toBe('Pump 7 (north)')
  expect(screen.getByRole('status').textContent).toBe("Created asset 'Pump 7 (north)'. This record is not saved yet.")
})

it('CR-5 a create request goes to the handler the form holds now, not the one it was first given', () => {
  const first = vi.fn()
  const second = vi.fn()
  const { rerender } = render(<SchemaForm view={view()} initialValues={initial} recordCreateCapabilities={{ primaryAsset: capability }}
    onRecordCreate={first} onSubmit={() => undefined} />)
  rerender(<SchemaForm view={view()} initialValues={initial} recordCreateCapabilities={{ primaryAsset: capability }}
    onRecordCreate={second} onSubmit={() => undefined} />)
  chooseCreate(screen.getByRole('combobox', { name: 'Asset' }), 'Pump 7')
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledExactlyOnceWith({ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 7' })
})

it('CR-5 the pending note shows on the field that raised the request and on no other', () => {
  render(<SchemaForm view={twoPickerView()} initialValues={{ primaryAsset: 'Beta', backupAsset: 'Alpha' }}
    recordCreateCapabilities={{ primaryAsset: capability, backupAsset: capability }}
    onRecordCreate={() => deferred().promise} onSubmit={() => undefined} />)
  chooseCreate(screen.getByRole('combobox', { name: 'Asset' }), 'Pump 7')
  expect(screen.getAllByRole('status').map(status => status.textContent)).toEqual(["Creating asset 'Pump 7'…"])
})

it('CR-3 once the record saves, no created target waits on it, even when an earlier one had already been saved', async () => {
  const invalid = { isValid: false, errors: [{ jsonPointer: '/primaryAsset', message: 'Asset is retired', kind: 'Schema' }] }
  const results: unknown[] = [undefined, undefined, invalid]
  const outcomes = [deferred(), deferred()]
  const requests = [...outcomes]
  render(<SchemaForm view={twoPickerView()} initialValues={{ primaryAsset: 'Beta', backupAsset: 'Alpha' }}
    recordCreateCapabilities={{ primaryAsset: capability, backupAsset: capability }}
    onRecordCreate={() => requests.shift()!.promise} onSubmit={(() => results.shift()) as never} />)
  chooseCreate(screen.getByRole('combobox', { name: 'Asset' }), 'Pump 7')
  await act(async () => { outcomes[0]!.resolve(created) })
  await act(async () => { fireEvent.submit(formElement()) })
  chooseCreate(screen.getByRole('combobox', { name: 'Backup asset' }), 'Pump 8')
  await act(async () => { outcomes[1]!.resolve({ status: 'created', id: 'asset-8', displayText: 'Pump 8 (south)' }) })
  await act(async () => { fireEvent.submit(formElement()) })
  await act(async () => { fireEvent.submit(formElement()) })
  expect((screen.getByRole('combobox', { name: 'Asset' }) as HTMLInputElement).value).toBe('Pump 7 (north)')
  expect((screen.getByRole('combobox', { name: 'Backup asset' }) as HTMLInputElement).value).toBe('Pump 8 (south)')
  expect(screen.queryByText(/This record is not saved yet/)).toBeNull()
})

it('CR-2 a handler that throws before returning is a failed request: nothing is selected and the next request is raised', () => {
  const request = vi.fn(() => { throw new Error('target form unavailable') })
  const changed = vi.fn()
  render(<SchemaForm view={view()} initialValues={initial} recordCreateCapabilities={{ primaryAsset: capability }}
    onRecordCreate={request} onChange={changed} onSubmit={() => undefined} />)
  const picker = screen.getByRole('combobox', { name: 'Asset' }) as HTMLInputElement
  const reported: unknown[] = []
  const report = (event: ErrorEvent) => { reported.push(event.error); event.preventDefault() }
  window.addEventListener('error', report)
  try {
    chooseCreate(picker, 'Pump 7')
    chooseCreate(picker, 'Pump 8')
  } finally {
    window.removeEventListener('error', report)
  }
  expect(reported).toEqual([])
  expect(request).toHaveBeenCalledTimes(2)
  expect(changed).not.toHaveBeenCalled()
  expect(picker.value).toBe('Beta')
  expect(screen.queryByRole('status')).toBeNull()
})

it('CR-1 a request that settles after the form unmounts reports no change to the host', async () => {
  const { pending, changed, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  const before = changed.mock.calls.length
  cleanup()
  await act(async () => { pending.resolve(created) })
  expect(changed).toHaveBeenCalledTimes(before)
  expect(changed).not.toHaveBeenCalledWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
})

it('CR-1 a pending create selects in the same picker after it hides and returns', async () => {
  const pending = deferred()
  const changed = vi.fn()
  const request = vi.fn(() => pending.promise)
  const props = {
    view: twoPickerView(),
    initialValues: { primaryAsset: 'Beta', backupAsset: 'Alpha' },
    recordCreateCapabilities: { primaryAsset: capability, backupAsset: capability },
    onRecordCreate: request,
    onChange: changed,
    onSubmit: vi.fn(),
  } satisfies React.ComponentProps<typeof SchemaForm>
  const { rerender } = render(<SchemaForm {...props} />)
  const picker = () => screen.getByRole('combobox', { name: 'Asset' }) as HTMLInputElement
  const note = "Creating asset 'Pump 7'…"
  chooseCreate(picker(), 'Pump 7')

  for (const target of ['field:primaryAsset', 'section:main']) {
    const ruleGraph = { evaluateInstance: () => evaluation({ visibility: [[target, {
      visible: false, readOnly: false, required: false,
    }]] }) }
    rerender(<SchemaForm {...props} ruleGraph={ruleGraph} />)
    expect(screen.queryByRole('combobox', { name: 'Asset' })).toBeNull()
    expect(screen.queryByText(note)).toBeNull()
    rerender(<SchemaForm {...props} />)
    expect(picker().value).toBe('Beta')
    expect(screen.getByRole('status').textContent).toBe(note)
  }

  await act(async () => { pending.resolve(created) })
  expect(picker().value).toBe('Pump 7 (north)')
  expect(screen.getByRole('combobox', { name: 'Backup asset' })).toHaveValue('Alpha')
  expect(changed).toHaveBeenCalledExactlyOnceWith({ primaryAsset: 'asset-7', backupAsset: 'Alpha' })
  expect(request).toHaveBeenCalledExactlyOnceWith({ fieldName: 'primaryAsset', targetKind: 'facility.asset', text: 'Pump 7' })
  expect(screen.queryByText(note)).toBeNull()
  expect(props.onSubmit).not.toHaveBeenCalled()
})

function collectionPickers(...initialAssets: string[]) {
  const outcomes = [deferred(), deferred()]
  const request = vi.fn()
    .mockReturnValueOnce(outcomes[0]!.promise)
    .mockReturnValueOnce(outcomes[1]!.promise)
  const changed = vi.fn()
  const pickerField = field('asset', 'Asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] })
  render(<SchemaForm
    view={FormView.normalize(form([section('main', [], { items: [{
      kind: 'collection', key: 'lines', items: [{ kind: 'field', key: 'asset', field: pickerField }],
    }] })]))}
    initialValues={{ lines: initialAssets.map(asset => ({ asset })) }}
    recordCreateCapabilities={{ asset: capability }}
    onRecordCreate={request} onChange={changed} onSubmit={() => undefined}
  />)
  return { outcomes, changed }
}

const row = (index: number) => within(screen.getByRole('group', { name: `Item ${index}` }))
const rowPicker = (index: number) => row(index).getByRole('combobox') as HTMLInputElement
const removeRow = (index: number) => fireEvent.click(row(index).getByRole('button', { name: `Remove Item ${index}` }))

it('CR-1 controlled collection replacements keep a create only for a retained row', async () => {
  const removed = deferred()
  const retained = deferred()
  const requests = vi.fn().mockReturnValueOnce(removed.promise).mockReturnValueOnce(retained.promise)
  const changed = vi.fn()
  const original = { asset: 'Alpha' }
  const survivor = { asset: 'Beta' }
  const added = { asset: 'Alpha' }
  const picker = field('asset', 'Asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] })
  const props = {
    view: FormView.normalize(form([section('assets', [], { items: [{
      kind: 'collection', key: 'lines', items: [{ kind: 'field', key: 'asset', field: picker }],
    }] })])),
    recordCreateCapabilities: { asset: capability },
    onRecordCreate: requests, onChange: changed, onSubmit: vi.fn(),
  } satisfies React.ComponentProps<typeof SchemaForm>
  const hidden = { evaluateInstance: () => evaluation({ visibility: [
    ['section:assets', { visible: false, readOnly: false, required: false }],
  ] }) }
  const { rerender } = render(<SchemaForm {...props} values={{ lines: [original, survivor] }} />)
  chooseCreate(rowPicker(1), 'Sample seven')
  rerender(<SchemaForm {...props} values={{ lines: [survivor] }} ruleGraph={hidden} />)
  rerender(<SchemaForm {...props} values={{ lines: [survivor] }} />)
  await act(async () => { removed.resolve(created) })
  expect(changed).not.toHaveBeenCalled()
  expect(rowPicker(1).value).toBe('Beta')

  chooseCreate(rowPicker(1), 'Pump 8')
  rerender(<SchemaForm {...props} values={{ lines: [added, survivor] }} />)
  expect(row(1).queryByRole('status')).toBeNull()
  expect(row(2).getByRole('status').textContent).toBe("Creating asset 'Pump 8'…")
  await act(async () => { retained.resolve({ status: 'created', id: 'asset-8', displayText: 'Pump 8 (south)' }) })
  expect(changed).toHaveBeenCalledExactlyOnceWith({ lines: [{ asset: 'Alpha' }, { asset: 'asset-8' }] })
  rerender(<SchemaForm {...props} values={changed.mock.calls[0]![0]} />)
  expect(rowPicker(1).value).toBe('Alpha')
  expect(rowPicker(2).value).toBe('Pump 8 (south)')
})

it('CR-3 save outcomes update only the created targets in the attempted values', async () => {
  const first = deferred()
  const second = deferred()
  const create = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const invalid = { isValid: false, errors: [] }
  const submit = vi.fn().mockReturnValueOnce(invalid).mockReturnValueOnce(undefined).mockReturnValueOnce(invalid)
  render(<SchemaForm view={twoPickerView()} initialValues={{ primaryAsset: 'Beta', backupAsset: 'Alpha' }}
    recordCreateCapabilities={{ primaryAsset: capability, backupAsset: capability }}
    onRecordCreate={create} onSubmit={submit} />)
  const primary = screen.getByRole('combobox', { name: 'Asset' })
  const backup = screen.getByRole('combobox', { name: 'Backup asset' })
  const firstNote = "Created asset 'Pump 7 (north)'. This record is not saved yet."
  const secondNote = "Created asset 'Pump 8 (south)'. This record is not saved yet."
  chooseCreate(primary, 'Pump 7')
  await act(async () => { first.resolve(created) })
  await act(async () => { fireEvent.submit(formElement()) })
  chooseCreate(backup, 'Pump 8')
  await act(async () => { second.resolve({ status: 'created', id: 'asset-8', displayText: 'Pump 8 (south)' }) })
  expect(screen.getByText(firstNote)).toBeTruthy()
  expect(screen.queryByText(secondNote)).toBeNull()

  fireEvent.change(backup, { target: { value: 'Al' } })
  fireEvent.click(screen.getByRole('option', { name: 'Alpha' }))
  await act(async () => { fireEvent.submit(formElement()) })
  expect(screen.queryByText(firstNote)).toBeNull()
  fireEvent.change(backup, { target: { value: 'Pump' } })
  fireEvent.click(screen.getByRole('option', { name: 'Pump 8 (south)' }))
  await act(async () => { fireEvent.submit(formElement()) })
  expect(screen.queryByText(firstNote)).toBeNull()
  expect(screen.getByText(secondNote)).toBeTruthy()
  expect(submit.mock.calls).toEqual([
    [{ primaryAsset: 'asset-7', backupAsset: 'Alpha' }],
    [{ primaryAsset: 'asset-7', backupAsset: 'Alpha' }],
    [{ primaryAsset: 'asset-7', backupAsset: 'asset-8' }],
  ])
})

it('CR-1 submit waits for a pending create and sends the new selection on explicit submit', async () => {
  const { pending, changed, submit, picker } = setUp()
  chooseCreate(picker, 'Pump 7')
  expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled()
  fireEvent.submit(formElement())
  expect(submit).not.toHaveBeenCalled()
  await act(async () => { pending.resolve(created) })
  expect(changed).toHaveBeenLastCalledWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
  expect(picker.value).toBe('Pump 7 (north)')
  expect(submit).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Submit' })).toBeEnabled()
  await act(async () => { fireEvent.submit(formElement()) })
  expect(submit).toHaveBeenCalledExactlyOnceWith({ title: 'Pump overheats', primaryAsset: 'asset-7', notes: 'Check bearings' })
})

it('CR-1 a completed create leaves the remaining row alone when its originating row was removed', async () => {
  const { outcomes, changed } = collectionPickers('Alpha', 'Beta')
  chooseCreate(rowPicker(1), 'Sample seven')
  removeRow(1)
  await act(async () => { outcomes[0]!.resolve(created) })
  expect(changed).toHaveBeenCalledExactlyOnceWith({ lines: [{ asset: 'Beta' }] })
  expect(rowPicker(1).value).toBe('Beta')
  expect(screen.queryByRole('status')).toBeNull()
})

it('CR-1 a completed create selects in the originating row after an earlier row is removed', async () => {
  const { outcomes, changed } = collectionPickers('Alpha', 'Beta', 'Alpha')
  chooseCreate(rowPicker(2), 'Sample seven')
  removeRow(1)
  const pendingNotes = [row(1).queryByRole('status')?.textContent, row(2).queryByRole('status')?.textContent]
  await act(async () => { outcomes[0]!.resolve(created) })
  expect(changed).toHaveBeenLastCalledWith({ lines: [{ asset: 'asset-7' }, { asset: 'Alpha' }] })
  expect(pendingNotes).toEqual(["Creating asset 'Sample seven'…", undefined])
  expect(rowPicker(1).value).toBe('Pump 7 (north)')
  expect(rowPicker(2).value).toBe('Alpha')
})

it('CR-4 repeated pickers keep each created option with its own row', async () => {
  const { outcomes, changed } = collectionPickers('Alpha', 'Beta')
  chooseCreate(rowPicker(1), 'Pump 7')
  await act(async () => { outcomes[0]!.resolve(created) })
  chooseCreate(rowPicker(2), 'Pump 8')
  await act(async () => { outcomes[1]!.resolve({ status: 'created', id: 'asset-8', displayText: 'Pump 8 (south)' }) })
  expect(changed).toHaveBeenLastCalledWith({ lines: [{ asset: 'asset-7' }, { asset: 'asset-8' }] })
  expect(rowPicker(1).value).toBe('Pump 7 (north)')
  expect(rowPicker(2).value).toBe('Pump 8 (south)')
  fireEvent.change(rowPicker(1), { target: { value: 'Pump' } })
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['✓Pump 7 (north)', "Create asset 'Pump'"])
  fireEvent.click(screen.getByRole('option', { name: 'Pump 7 (north)' }))
  removeRow(1)
  expect(rowPicker(1).value).toBe('Pump 8 (south)')
})

it('CR-3/4 a created option and its unsaved note survive temporarily hiding its field or section', async () => {
  const pending = deferred()
  const pickerField = field('asset', 'Asset', { controlHint: 'RecordPicker', permittedValues: ['Alpha', 'Beta'] })
  const props = {
    view: FormView.normalize(form([
      section('details', [field('notes', 'Notes')]),
      section('assets', [], { items: [{
        kind: 'collection', key: 'lines', items: [{ kind: 'field', key: 'asset', field: pickerField }],
      }] }),
    ])),
    initialValues: { lines: [{ asset: 'Alpha' }, { asset: 'Beta' }, { asset: 'Alpha' }] },
    recordCreateCapabilities: { asset: capability },
    onRecordCreate: () => pending.promise,
    onSubmit: vi.fn(() => ({ isValid: false, errors: [] })),
  } satisfies React.ComponentProps<typeof SchemaForm>
  const { rerender } = render(<SchemaForm {...props} />)
  chooseCreate(rowPicker(2), 'Pump 7')
  await act(async () => { pending.resolve(created) })
  removeRow(1)
  await act(async () => { fireEvent.submit(formElement()) })

  const note = "Created asset 'Pump 7 (north)'. This record is not saved yet."
  expect(rowPicker(1).value).toBe('Pump 7 (north)')
  expect(row(1).getByRole('status').textContent).toBe(note)
  for (const target of ['field:asset', 'section:assets']) {
    const ruleGraph = { evaluateInstance: () => evaluation({ visibility: [[target, {
      visible: false, readOnly: false, required: false,
    }]] }) }
    rerender(<SchemaForm {...props} ruleGraph={ruleGraph} />)
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByText(note)).toBeNull()
    rerender(<SchemaForm {...props} />)
    expect(rowPicker(1).value).toBe('Pump 7 (north)')
    expect(row(1).getByRole('status').textContent).toBe(note)
    expect(rowPicker(2).value).toBe('Alpha')
    expect(row(2).queryByRole('status')).toBeNull()
  }
  await act(async () => { fireEvent.submit(formElement()) })
  expect(props.onSubmit.mock.calls).toEqual([
    [{ lines: [{ asset: 'asset-7' }, { asset: 'Alpha' }] }],
    [{ lines: [{ asset: 'asset-7' }, { asset: 'Alpha' }] }],
  ])
})
