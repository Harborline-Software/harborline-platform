import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FormView } from '@harborline-platform/hlp.ui.form-view'
import { SchemaForm } from '../SchemaForm'
import type { RecordCreateOutcome } from '../SchemaForm.types'
import { field, form, section } from './fixtures'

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
