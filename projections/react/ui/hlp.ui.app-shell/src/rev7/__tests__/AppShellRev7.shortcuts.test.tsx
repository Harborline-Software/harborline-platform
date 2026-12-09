import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { AppShellRev7 } from '../AppShellRev7'

it('routes only admitted, unconsumed V7 shortcuts, once at the innermost shell', () => {
  const outerToggle = vi.fn(), innerToggle = vi.fn(), go = vi.fn()
  render(<AppShellRev7 shellId="outer-shell" onToggleEndDock={outerToggle} main={
    <AppShellRev7 shellId="inner-shell" onToggleEndDock={innerToggle} navigationZones={{ workspaces: [{ id: 'work', label: 'Work' }, { id: 'people', label: 'People' }] }} onSelectWorkspace={go} main={<>
      <button type="button">Focused action</button>
      <input aria-label="Editable search" />
      <div contentEditable suppressContentEditableWarning><span>Editable child</span></div>
      <button type="button" onKeyDown={event => event.preventDefault()}>Own shortcut</button>
    </>} />
  } />)
  const focus = screen.getByRole('button', { name: 'Focused action' })
  focus.focus()
  const toggle = { ctrlKey: true, altKey: true, key: 'b', code: 'KeyB' }
  expect(fireEvent.keyDown(focus, toggle)).toBe(false)
  expect(innerToggle).toHaveBeenCalledTimes(1)
  expect(outerToggle).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(focus)
  expect(fireEvent.keyDown(focus, { metaKey: true, key: '2' })).toBe(false)
  expect(go).toHaveBeenCalledExactlyOnceWith('people')
  expect(fireEvent.keyDown(focus, { ctrlKey: true, key: '9' })).toBe(true)
  for (const target of [screen.getByRole('textbox', { name: 'Editable search' }), screen.getByText('Editable child'),
    screen.getByRole('button', { name: 'Own shortcut' })]) fireEvent.keyDown(target, toggle)
  fireEvent.keyDown(focus, { ...toggle, repeat: true })
  fireEvent.keyDown(focus, { ...toggle, altKey: false })
  expect(innerToggle).toHaveBeenCalledTimes(1)
  expect(outerToggle).not.toHaveBeenCalled()
})
