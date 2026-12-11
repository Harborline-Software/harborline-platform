import { fireEvent, render, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import fixture from '../../../../../../../conformance/hlp.ui.app-shell/rev7/geometry-cases.json'
import { AppShellRev7 } from '../AppShellRev7'

it('mounts the admitted End panels in order without evicting them and reports a native close once', () => {
  const panels = fixture.endDock.declaredPanels.map(panel => ({
    ...panel, title: `Panel ${panel.id}`, body: <p>Body {panel.id}</p>,
    toolbar: <button type="button">Tool {panel.id}</button>, footer: <small>Footer {panel.id}</small>,
  }))
  const onCloseEndPanel = vi.fn()
  const view = (count: number) => <AppShellRev7 shellId="dock-test" openEndPanels={panels.slice(0, count)} onCloseEndPanel={onCloseEndPanel} />
  const { container, rerender } = render(view(1))
  const positions = () => [...container.querySelectorAll<HTMLElement>('[data-end-dock-panel]')].map(panel =>
    [panel.dataset.endDockPanel, panel.assignedSlot?.name, panel.style.gridRow])
  const ids = fixture.endDock.declaredPanels.map(panel => panel.id)
  expect(positions()).toEqual([[ids[0], 'end-column-1', '1 / 3']])
  rerender(view(2))
  expect(positions()).toEqual([[ids[0], 'end-column-1', '1'], [ids[1], 'end-column-1', '2']])
  rerender(view(3))
  expect(positions()).toEqual([[ids[0], 'end-column-1', '1'], [ids[1], 'end-column-1', '2'], [ids[2], 'end-column-2', '1 / 3']])
  const panel = within(container).getByRole('region', { name: `Panel ${ids[2]}` })
  expect(within(panel).getByRole('heading', { name: `Panel ${ids[2]}` })).toBeTruthy()
  expect(within(panel).getByRole('button', { name: `Tool ${ids[2]}` })).toBeTruthy()
  expect(within(panel).getByText(`Footer ${ids[2]}`)).toBeTruthy()
  fireEvent.click(within(panel).getByRole('button', { name: `Close Panel ${ids[2]}` }))
  expect(onCloseEndPanel).toHaveBeenCalledExactlyOnceWith(ids[2])
  rerender(view(0))
  expect(container.querySelector('[data-pane="end-panel"]')).toBeNull()
})

it('keeps surviving inputs mounted while removing B redistributes C from the second column into the first', () => {
  const panels = ['a', 'b', 'c', 'd'].map(id => ({ id, title: id, minHeight: 90, body: <input aria-label={`Draft ${id}`} /> }))
  const shell = (list: typeof panels) => <AppShellRev7 shellId="dock-editors" openEndPanels={list} />
  const { getByLabelText, rerender } = render(shell(panels))
  const d = getByLabelText('Draft d')
  const c = getByLabelText('Draft c')
  const column = () => c.closest('section')?.assignedSlot?.name
  expect(column()).toBe('end-column-2')
  fireEvent.change(d, { target: { value: 'kept D' } })
  fireEvent.change(c, { target: { value: 'kept C' } })
  rerender(shell(panels.filter(panel => panel.id !== 'b')))
  expect(column()).toBe('end-column-1')
  expect(getByLabelText('Draft d')).toBe(d)
  expect(getByLabelText('Draft c')).toBe(c)
  expect(d).toHaveValue('kept D')
  expect(c).toHaveValue('kept C')
})

it('resizes the primary rather than the derived or capped total dock width', () => {
  const panels = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, title: id, minHeight: 90, body: id }))
  const onPaneResize = vi.fn()
  const shell = (count: number, width: number) => <AppShellRev7 shellId="dock-resize"
    openEndPanels={panels.slice(0, count)} panelWidth={width} onPaneResize={onPaneResize} />
  const { rerender, getByRole } = render(shell(3, 540))
  const handle = getByRole('separator', { name: 'Resize the end panel' })
  fireEvent.keyDown(handle, { key: 'Enter' })
  fireEvent.doubleClick(handle)
  rerender(shell(5, 480))
  fireEvent.pointerDown(handle, { button: 0, pointerId: 1, clientX: 120 })
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 120 })
  fireEvent.pointerUp(handle, { pointerId: 1, clientX: 120 })
  fireEvent.keyDown(handle, { key: 'ArrowLeft' })
  expect(onPaneResize.mock.calls).toEqual([
    ['end-panel', 480], ['end-panel', 480], ['end-panel', 480], ['end-panel', 496],
  ])
  expect(handle).toHaveAttribute('aria-valuenow', '480')
})
