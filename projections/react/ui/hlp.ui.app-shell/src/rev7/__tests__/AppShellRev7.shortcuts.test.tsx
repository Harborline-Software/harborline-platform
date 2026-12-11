import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { AppShellRev7 } from '../AppShellRev7'

const dock = { ctrlKey: true, altKey: true, key: 'b', code: 'KeyB' }
const workspace = { metaKey: true, key: '2', code: 'Digit2' }
const zones = { workspaces: [{ id: 'work', label: 'Work' }, { id: 'people', label: 'People' }] }

it('routes admitted chords exactly once from a focused shell button, not from slots or an outer shell', () => {
  const outerToggle = vi.fn(), innerToggle = vi.fn(), outerSelect = vi.fn(), select = vi.fn()
  render(<AppShellRev7 shellId="outer-shell" onToggleEndDock={outerToggle} navigationZones={zones} onSelectWorkspace={outerSelect} main={
    <AppShellRev7 shellId="inner-shell" onToggleEndDock={innerToggle} navigationZones={zones} onSelectWorkspace={select} main={<>
      <button>Slotted action</button>
      <button data-v7-shell-shortcut-control="">Slotted lookalike</button>
      <input aria-label="Editable search" />
    </>} />
  } />)
  const focus = screen.getAllByRole('button', { name: 'Work' })[1]
  const slot = screen.getByRole('button', { name: 'Slotted action' })
  const subjects = [slot, screen.getByRole('button', { name: 'Slotted lookalike' }), screen.getByRole('textbox')]
  for (const subject of subjects) {
    subject.focus()
    for (const key of [dock, workspace]) expect(fireEvent.keyDown(subject, key)).toBe(true)
  }
  // Dispatch to the marked control while focus is somewhere else.
  expect(fireEvent.keyDown(focus, dock)).toBe(true)
  focus.focus()
  expect(focus).toHaveAttribute('data-v7-shell-shortcut-control')
  expect(fireEvent.keyDown(focus, dock)).toBe(false)
  expect(fireEvent.keyDown(focus, workspace)).toBe(false)
  expect(document.activeElement).toBe(focus)
  expect(fireEvent.keyDown(focus, { ctrlKey: true, key: '9' })).toBe(true)
  for (const extra of [{ repeat: true }, { isComposing: true }, { shiftKey: true }, { altKey: false }]) {
    expect(fireEvent.keyDown(focus, { ...dock, ...extra })).toBe(true)
  }
  expect(innerToggle).toHaveBeenCalledTimes(1)
  expect(select).toHaveBeenCalledExactlyOnceWith('people')
  expect(outerToggle).not.toHaveBeenCalled()
  expect(outerSelect).not.toHaveBeenCalled()
})

it('leaves both consumed and unconsumed keys from child controls to the child', () => {
  const toggle = vi.fn(), select = vi.fn()
  const view = render(<AppShellRev7 shellId="consumed-keys" onToggleEndDock={toggle}
    navigationZones={zones} onSelectWorkspace={select}
    main={<>
      <button onKeyDown={event => event.preventDefault()}>Prevent default</button>
      <button onKeyDown={event => event.stopPropagation()}>Stop propagation</button>
      <button>Pass through</button>
    </>} />)
  for (const [name, notCancelled] of [['Prevent default', false], ['Stop propagation', true], ['Pass through', true]] as const) {
    const target = view.getByRole('button', { name })
    target.focus()
    for (const key of [dock, workspace]) expect(fireEvent.keyDown(target, key)).toBe(notCancelled)
  }
  expect(toggle).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
})

it('keeps native keyboard activation independent of shell chords and ignores unbound chords', async () => {
  const select = vi.fn(), close = vi.fn(), toggle = vi.fn()
  const user = userEvent.setup()
  const view = render(<AppShellRev7 shellId="native-buttons" navigationZones={zones} onSelectWorkspace={select}
    openEndPanels={[{ id: 'p', title: 'Pilot', minHeight: 80, body: 'Panel' }]} onCloseEndPanel={close}
    banner={<button type="button" onClick={toggle}>Toggle End dock</button>} />)
  const selectWork = view.getByRole('button', { name: 'Work' })
  selectWork.focus()
  expect(fireEvent.keyDown(selectWork, dock)).toBe(true)
  await user.keyboard('{Enter}')
  expect(select).toHaveBeenCalledExactlyOnceWith('work')
  const dismiss = view.getByRole('button', { name: 'Close Pilot' })
  expect(dismiss).toHaveAttribute('data-v7-shell-shortcut-control')
  dismiss.focus()
  await user.keyboard(' ')
  expect(close).toHaveBeenCalledExactlyOnceWith('p')
  const hostToggle = view.getByRole('button', { name: 'Toggle End dock' })
  hostToggle.focus()
  expect(hostToggle).not.toHaveAttribute('data-v7-shell-shortcut-control')
  expect(fireEvent.keyDown(hostToggle, workspace)).toBe(true)
  await user.keyboard('{Enter}')
  expect(toggle).toHaveBeenCalledTimes(1)
  expect(select).toHaveBeenCalledTimes(1)
})
