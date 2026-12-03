import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { FormViewItem } from '@harborline-platform/hlp.ui.form-view'

import { SchemaForm } from '../SchemaForm'
import { field, form, section, text } from './fixtures'

const noSubmit = () => undefined

// T-1317 G3: a view with a group and a collection, so pointers deeper than one segment have a rendered target.
const nestedItems: FormViewItem[] = [
  { kind: 'field', key: 'name', field: field('name', 'Name') },
  { kind: 'group', key: 'capacity', title: text('Capacity'), items: [
    { kind: 'field', key: 'pool_size', field: field('pool_size', 'Pool size') },
  ] },
  { kind: 'collection', key: 'resources', title: text('Resources'), items: [
    { kind: 'field', key: 'id', field: field('id', 'Resource') },
  ] },
]
const nestedView = form([section('main', [], { items: nestedItems })])
const nestedValues = { name: 'Room', capacity: { pool_size: 3 }, resources: [{ id: 'a' }, { id: 'b' }] }

describe('SchemaForm capture-surface cases (T-1317)', () => {
  it('schema-form.host-validation', async () => {
    const { rerender } = render(<SchemaForm onSubmit={noSubmit} view={form([section('s', [field('name', 'Name')])])} />)
    expect(screen.queryByRole('alert')).toBeNull()
    rerender(<SchemaForm onSubmit={noSubmit} validation={{ isValid: false, errors: [
      { jsonPointer: '/name', message: 'Host inline refusal', kind: 'Schema' },
      { jsonPointer: '', message: 'Host form refusal', kind: 'Schema' },
    ] }} view={form([section('s', [field('name', 'Name')])])} />)
    expect(document.getElementById('name-error')).toHaveTextContent('Host inline refusal')
    const summary = document.querySelector('.hl-schema-form__summary')
    expect(summary).toHaveTextContent('Host form refusal')
    await waitFor(() => expect(summary).toHaveFocus())
  })

  it('schema-form.validation-prefix-placement', () => {
    render(<SchemaForm initialValues={nestedValues} onSubmit={noSubmit} validation={{ isValid: false, errors: [
      { jsonPointer: '/capacity/pool_size/minimum', message: 'Pool size too small', kind: 'Schema' },
      { jsonPointer: '/resources/1', message: 'Second resource refused', kind: 'Schema' },
      { jsonPointer: '/resources/0/id', message: 'First resource unknown', kind: 'Schema' },
      { jsonPointer: '/unknown/member', message: 'Unplaced refusal', kind: 'Schema' },
    ] }} view={nestedView} />)
    expect(screen.getByText('Pool size').closest('.hl-form-field')).toHaveTextContent('Pool size too small')
    const rows = document.querySelectorAll('[data-testid="collection-resources-instance"]')
    expect(within(rows[0] as HTMLElement).getByText('Resource').closest('.hl-form-field')).toHaveTextContent('First resource unknown')
    const rowNote = (rows[1] as HTMLElement).querySelector(':scope > .hl-schema-form__note')
    expect(rowNote).toHaveTextContent('Second resource refused')
    expect(rowNote).toHaveAttribute('data-severity', 'error')
    const summary = document.querySelector('.hl-schema-form__summary')!
    expect(summary).toHaveTextContent('Unplaced refusal')
    expect(summary).not.toHaveTextContent('Pool size too small')
  })

  it('schema-form.validation-severity', () => {
    render(<SchemaForm initialValues={{ name: 'Room' }} onSubmit={noSubmit} validation={{ isValid: true, errors: [
      { jsonPointer: '/name', message: 'Name is unusually long', kind: 'Schema', severity: 'warn' },
      { jsonPointer: '', message: 'Review before publishing', kind: 'Schema', severity: 'info' },
    ] }} view={form([section('s', [field('name', 'Name')])])} />)
    expect(document.querySelector('.hl-schema-form__summary')).toBeNull()
    expect(document.getElementById('name-error')).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Name' })).not.toHaveAttribute('aria-invalid', 'true')
    const note = screen.getByText('Name is unusually long')
    expect(note).toHaveClass('hl-schema-form__note')
    expect(note).toHaveAttribute('data-severity', 'warn')
    const notes = screen.getByRole('status', { name: '' })
    expect(notes).toHaveClass('hl-schema-form__notes')
    expect(notes).toHaveTextContent('Review before publishing')
  })

  it('placement follows collection rows the candidate gains or loses', () => {
    const warning = { isValid: true, errors: [{ jsonPointer: '/resources/1/id', message: 'Second row note', kind: 'Schema' as const, severity: 'warn' as const }] }
    render(<SchemaForm initialValues={{ resources: [{ id: 'a' }] }} onSubmit={noSubmit} validation={warning} view={nestedView} />)
    expect(document.querySelector('.hl-schema-form__notes')).toHaveTextContent('Second row note')
    fireEvent.click(screen.getByTestId('collection-resources-add'))
    const rows = document.querySelectorAll('[data-testid="collection-resources-instance"]')
    expect(rows[1]!.querySelector('.hl-form-field')).toHaveTextContent('Second row note')
    expect(document.querySelector('.hl-schema-form__notes')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Item 2' }))
    expect(document.querySelector('.hl-schema-form__notes')).toHaveTextContent('Second row note')
  })

  it('notes for a field that renders no control are kept, never dropped', () => {
    const notes = { isValid: true, errors: [
      { jsonPointer: '/secret', message: 'Secret note', kind: 'Schema' as const, severity: 'warn' as const },
      { jsonPointer: '/name', message: 'Read-only note', kind: 'Schema' as const, severity: 'info' as const },
    ] }
    const view = form([section('s', [field('name', 'Name'), field('secret', 'Secret', { isSensitive: true })])])
    render(<SchemaForm initialValues={{ name: 'Room' }} onSubmit={noSubmit} readOnly validation={notes} view={view} />)
    expect(document.querySelector('.hl-schema-form__notes')).toHaveTextContent('Secret note')
    expect(screen.getByText('Name').closest('.hl-form-field')).toHaveTextContent('Read-only note')
  })

  it('a new host result object that is still invalid does not pull focus back to the summary', async () => {
    const view = form([section('s', [field('name', 'Name')])])
    const refusal = () => ({ isValid: false, errors: [{ jsonPointer: '', message: 'Host form refusal', kind: 'Schema' as const }] })
    const { rerender } = render(<SchemaForm initialValues={{ name: '' }} onSubmit={refusal} validation={refusal()} view={view} />)
    await waitFor(() => expect(document.querySelector('.hl-schema-form__summary')).toHaveFocus())
    const input = screen.getByRole('textbox', { name: 'Name' })
    input.focus()
    rerender(<SchemaForm initialValues={{ name: '' }} onSubmit={refusal} validation={refusal()} view={view} />)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(input).toHaveFocus()
    fireEvent.submit(screen.getByRole('form', { name: 'Fixture form' }))
    await waitFor(() => expect(document.querySelector('.hl-schema-form__summary')).toHaveFocus())
  })

  it('a keystroke under a result with nothing to place pays nothing for placement', () => {
    let reads = 0
    const errors = new Proxy([{ jsonPointer: '/name', message: 'Already resolved', kind: 'Schema' as const }], {
      get(target, property, receiver) {
        reads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    render(<SchemaForm initialValues={{ name: 'Room' }} onSubmit={noSubmit} validation={{ isValid: true, errors }} view={form([section('s', [field('name', 'Name')])])} />)
    const afterMount = reads
    const input = screen.getByRole('textbox', { name: 'Name' })
    fireEvent.change(input, { target: { value: 'Room 1' } })
    fireEvent.change(input, { target: { value: 'Room 12' } })
    expect(reads).toBe(afterMount)
  })

  it('a severity outside the contract fails closed and blocks', () => {
    const unknown = { jsonPointer: '/name', message: 'Unknown severity refusal', kind: 'Schema' as const, severity: 'notice' as unknown as 'error' }
    render(<SchemaForm initialValues={{ name: 'Room' }} onSubmit={noSubmit} validation={{ isValid: false, errors: [unknown] }} view={form([section('s', [field('name', 'Name')])])} />)
    expect(document.getElementById('name-error')).toHaveTextContent('Unknown severity refusal')
    expect(document.querySelector('.hl-schema-form__note')).toBeNull()
  })

  it('a note at a field describes its control', () => {
    render(<SchemaForm initialValues={{ name: 'Room' }} onSubmit={noSubmit} validation={{ isValid: true, errors: [
      { jsonPointer: '/name', message: 'Name is unusually long', kind: 'Schema', severity: 'warn' },
    ] }} view={form([section('s', [field('name', 'Name', { helpText: text('Shown on the board') })])])} />)
    const describedBy = screen.getByRole('textbox', { name: 'Name' }).getAttribute('aria-describedby')!.split(' ')
    expect(describedBy[0]).toBe('name-hint')
    expect(document.getElementById(describedBy[1])).toHaveTextContent('Name is unusually long')
  })

  it('each collection control describes its own note', () => {
    render(<SchemaForm initialValues={nestedValues} onSubmit={noSubmit} validation={{ isValid: true, errors: [
      { jsonPointer: '/resources/0/id', message: 'First warning', kind: 'Schema', severity: 'warn' },
      { jsonPointer: '/resources/1/id', message: 'Second warning', kind: 'Schema', severity: 'warn' },
    ] }} view={nestedView} />)
    const rows = screen.getAllByTestId('collection-resources-instance')
    const ids = rows.map(row => row.querySelector('input')!.getAttribute('aria-describedby')!)
    expect(ids[0]).not.toBe(ids[1])
    expect(document.getElementById(ids[0])).toHaveTextContent('First warning')
    expect(document.getElementById(ids[1])).toHaveTextContent('Second warning')
  })

  it('refocuses the latest host refusal when a pending submission completes', async () => {
    let complete!: (value: { isValid: boolean; errors: [] }) => void
    const onSubmit = () => new Promise<{ isValid: boolean; errors: [] }>(resolve => { complete = resolve })
    const view = form([section('s', [field('name', 'Name')])])
    const { rerender } = render(<><button>Outside</button><SchemaForm onSubmit={onSubmit} view={view} /></>)
    fireEvent.submit(screen.getByRole('form', { name: 'Fixture form' }))
    rerender(<><button>Outside</button><SchemaForm onSubmit={onSubmit} validation={{ isValid: false, errors: [{ jsonPointer: '', message: 'Host refusal', kind: 'Schema' }] }} view={view} /></>)
    await waitFor(() => expect(document.querySelector('.hl-schema-form__summary')).toHaveFocus())
    screen.getByRole('button', { name: 'Outside' }).focus()
    complete({ isValid: true, errors: [] })
    await waitFor(() => expect(document.querySelector('.hl-schema-form__summary')).toHaveFocus())
  })

  it('schema-form.intent-action', () => {
    const onBlockAction = vi.fn()
    const intent = (intentId: string, label: string): FormViewItem => ({ kind: 'action', key: intentId, action: { kind: 'intent', label: text(label), intentId } })
    render(<SchemaForm actionState={{ preview: 'enabled', commit: 'disabled', promote: 'busy', archive: 'hidden' }} onBlockAction={onBlockAction} onSubmit={noSubmit}
      view={form([section('main', [], { items: [intent('preview', 'Preview'), intent('commit', 'Commit'), intent('promote', 'Promote'), intent('archive', 'Archive'), intent('dry-run', 'Dry run')] })])} />)
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
    expect(onBlockAction).toHaveBeenCalledWith({ kind: 'intent', label: text('Preview'), intentId: 'preview' })
    expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled()
    const busy = screen.getByText('Promote').closest('button')!
    expect(busy).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(busy)
    expect(screen.queryByText('Archive')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dry run' }))
    expect(onBlockAction.mock.calls.map(([action]) => action.intentId)).toEqual(['preview', 'dry-run'])
  })
})
