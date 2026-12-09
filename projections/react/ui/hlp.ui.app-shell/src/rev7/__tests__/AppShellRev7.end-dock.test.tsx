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
  const stackIds = () => [...container.querySelectorAll('[data-end-dock-stack]')].map(stack =>
    [...stack.querySelectorAll('[data-end-dock-panel]')].map(panel => panel.getAttribute('data-end-dock-panel')))
  const ids = fixture.endDock.declaredPanels.map(panel => panel.id)
  expect(stackIds()).toEqual([[ids[0]]])
  rerender(view(2))
  expect(stackIds()).toEqual([[ids[0], ids[1]]])
  rerender(view(3))
  expect(stackIds()).toEqual([[ids[0], ids[1]], [ids[2]]])
  const panel = within(container).getByRole('region', { name: `Panel ${ids[2]}` })
  expect(within(panel).getByRole('heading', { name: `Panel ${ids[2]}` })).toBeTruthy()
  expect(within(panel).getByRole('button', { name: `Tool ${ids[2]}` })).toBeTruthy()
  expect(within(panel).getByText(`Footer ${ids[2]}`)).toBeTruthy()
  fireEvent.click(within(panel).getByRole('button', { name: `Close Panel ${ids[2]}` }))
  expect(onCloseEndPanel).toHaveBeenCalledExactlyOnceWith(ids[2])
  rerender(view(0))
  expect(container.querySelector('[data-pane="end-panel"]')).toBeNull()
})
