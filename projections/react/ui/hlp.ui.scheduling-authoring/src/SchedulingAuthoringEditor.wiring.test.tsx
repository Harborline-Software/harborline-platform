import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SchedulingAuthoringEditor, type ScheduleBody } from './index'

// T-1321 mutation follow-up: wiring on lines this slice rewrote to resolve text through the catalog. Every expected
// value is a literal written here: the en-US default strings and the Schedule body members the editor writes.
const options = (label: string) => within(screen.getByLabelText(label)).getAllByRole('option').map(option => option.textContent)

describe('Schedule editor wiring (T-1321)', () => {
  it('keeps a typed draft in another control when the solver binding appears', () => {
    const catalogue = { modules: [{ id: 'm', label: 'M', scope: 'resource' as const }] }
    const before: ScheduleBody = { basis: { kind: 'threshold', value: 1 }, modules: [{ module: 'm', parameters: {} }] }
    const { rerender } = render(<SchedulingAuthoringEditor value={before} catalogue={catalogue} onChange={() => undefined} />)
    fireEvent.change(screen.getByLabelText('Threshold'), { target: { value: '7' } })
    fireEvent.change(screen.getByLabelText('M parameters'), { target: { value: '{"a":' } })
    rerender(<SchedulingAuthoringEditor value={{ ...before, solver: {} }} catalogue={catalogue} onChange={() => undefined} />)
    expect(screen.getByLabelText('Threshold')).toHaveValue('7')
    expect(screen.getByLabelText('M parameters')).toHaveValue('{"a":')
  })

  it('offers a stored value the catalogue does not list, and only once a listed one', () => {
    const { rerender } = render(<SchedulingAuthoringEditor value={{ on_type_id: 'gone' }} catalogue={{ types: [{ id: 'a', label: 'A' }] }} onChange={() => undefined} />)
    expect(options('Record type')).toEqual(['Choose…', 'gone (not offered)', 'A'])
    rerender(<SchedulingAuthoringEditor value={{ on_type_id: 'a' }} catalogue={{ types: [{ id: 'a', label: 'A' }] }} onChange={() => undefined} />)
    expect(options('Record type')).toEqual(['Choose…', 'A'])
  })

  it('offers only Choose… where the catalogue lists no types, legality, backends or guarantees', () => {
    render(<SchedulingAuthoringEditor value={{}} onChange={() => undefined} />)
    expect(options('Record type')).toEqual(['Choose…'])
    expect(options('Legality citation')).toEqual(['Choose…'])
    expect(options('Backend')).toEqual(['Choose…'])
    expect(options('Guarantee')).toEqual(['Choose…'])
  })

  it('drops an alert when its control leaves the form', () => {
    const { rerender } = render(<SchedulingAuthoringEditor value={{ basis: { kind: 'threshold' } }} onChange={() => undefined} />)
    fireEvent.blur(screen.getByLabelText('Threshold'), { target: { value: 'x' } })
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Threshold must be an exact decimal with at most 15 significant digits and scale 28.'])
    rerender(<SchedulingAuthoringEditor value={{ basis: { kind: 'fixed_calendar' } }} onChange={() => undefined} />)
    expect(screen.queryAllByRole('alert')).toEqual([])
  })

  it('does not submit the host page', () => {
    render(<SchedulingAuthoringEditor value={{}} onChange={() => undefined} />)
    expect(fireEvent.submit(screen.getByRole('form', { name: 'Schedule editor' }))).toBe(false)
  })

  it('writes a typed starts target when the catalogue offers none', () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{}} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Starts target'), { target: { value: 'f' } })
    expect(onChange).toHaveBeenLastCalledWith({ starts: { target_id: 'f' } })
  })

  it('writes the starts target chosen from the catalogue', () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{}} catalogue={{ starts: [{ id: 'f1', label: 'Form 1' }] }} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Starts target'), { target: { value: 'f1' } })
    expect(onChange).toHaveBeenLastCalledWith({ starts: { target_id: 'f1' } })
  })

  // Oracle: an alert speaks about the text in its control; a valid entry that keeps the stored value leaves none.
  it('clears a number alert when a valid entry keeps the stored value', () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{ basis: { kind: 'threshold', value: 5 } }} onChange={onChange} />)
    fireEvent.blur(screen.getByLabelText('Threshold'), { target: { value: 'x' } })
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Threshold must be an exact decimal with at most 15 significant digits and scale 28.'])
    fireEvent.blur(screen.getByLabelText('Threshold'), { target: { value: '5.0' } })
    expect(onChange).toHaveBeenLastCalledWith({ basis: { kind: 'threshold', value: 5 } })
    expect(screen.queryAllByRole('alert')).toEqual([])
  })

  it('clears a parameters alert when a valid entry keeps the stored value', () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{ solver: { parameters: { a: 1 } } }} onChange={onChange} />)
    fireEvent.blur(screen.getByLabelText('Backend parameters'), { target: { value: '[' } })
    expect(screen.getAllByRole('alert').map(alert => alert.textContent)).toEqual(['Backend parameters must be a JSON object.'])
    fireEvent.blur(screen.getByLabelText('Backend parameters'), { target: { value: '{"a":1}' } })
    expect(onChange).toHaveBeenLastCalledWith({ solver: { parameters: { a: 1 } } })
    expect(screen.queryAllByRole('alert')).toEqual([])
  })

  it.each([
    [undefined, ['Due date']],
    ['fixed_calendar', ['Recurrence rule']],
    ['completion_offset', ['Completion offset']],
    ['threshold', ['Reading', 'Crossing', 'Threshold']],
    ['event_anchored_chain', ['Chain anchor']],
  ])('shows only the controls of basis %s', (kind, shown) => {
    render(<SchedulingAuthoringEditor value={kind ? { basis: { kind } } : {}} onChange={() => undefined} />)
    expect(['Due date', 'Recurrence rule', 'Completion offset', 'Reading', 'Crossing', 'Threshold', 'Chain anchor'].filter(label => screen.queryByLabelText(label))).toEqual(shown)
  })

  it('edits, adds and removes chain nodes', () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'a' }, { node_id: 'b' }] } }} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Node 1 earliest'), { target: { value: '2026-01-01' } })
    expect(onChange).toHaveBeenLastCalledWith({ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'a', window: { earliest: '2026-01-01' } }, { node_id: 'b' }] } })
    fireEvent.change(screen.getByLabelText('Node 2 follows'), { target: { value: 'a' } })
    expect(onChange).toHaveBeenLastCalledWith({ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'a' }, { node_id: 'b', after_node_id: 'a' }] } })
    fireEvent.click(screen.getByRole('button', { name: 'Remove node 1' }))
    expect(onChange).toHaveBeenLastCalledWith({ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'b' }] } })
    fireEvent.click(screen.getByRole('button', { name: 'Add node' }))
    expect(onChange).toHaveBeenLastCalledWith({ basis: { kind: 'event_anchored_chain', nodes: [{ node_id: 'a' }, { node_id: 'b' }, { node_id: '', after_node_id: null, offset: '', tolerance: { early: '', late: '' } }] } })
  })

  it("updates only the edited module's parameters", () => {
    const onChange = vi.fn()
    render(<SchedulingAuthoringEditor value={{ modules: [{ module: 'm1', parameters: {} }, { module: 'm2', parameters: {} }] }} catalogue={{ modules: [{ id: 'm1', label: 'M1', scope: 'resource' }, { id: 'm2', label: 'M2', scope: 'resource' }] }} onChange={onChange} />)
    fireEvent.blur(screen.getByLabelText('M1 parameters'), { target: { value: '{"a":"x"}' } })
    expect(onChange).toHaveBeenLastCalledWith({ modules: [{ module: 'm1', parameters: { a: 'x' } }, { module: 'm2', parameters: {} }] })
  })

  // Oracle: React's rule that sibling keys are unique; a duplicate key is reported through console.error.
  it('keys each unavailable module apart', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      render(<SchedulingAuthoringEditor value={{ modules: [{ module: 'x' }, { module: 'y' }] }} onChange={() => undefined} />)
      expect(screen.getAllByText(/^Unavailable module: /).map(span => span.textContent)).toEqual(['Unavailable module: x', 'Unavailable module: y'])
      expect(error).not.toHaveBeenCalled()
    } finally { error.mockRestore() }
  })
})
