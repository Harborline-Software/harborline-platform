import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'
const schedulerEditing = 'platform-scheduler--editing-and-recurrence-workflow'
const windowStates = 'platform-window--window-states'
const windowGeometry = 'platform-window--movement-and-resize'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

function named(rows: Locator, name: string) {
  return rows.filter({ has: rows.page().locator('.action-name').getByText(name, { exact: true }) })
}

function value(rows: Locator) {
  return rows.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function expectEntry(rows: Locator, name: string, payload?: string | RegExp) {
  const entry = named(rows, name)
  await expect(entry).toHaveCount(1)
  if (payload !== undefined) await expect(value(entry)).toHaveText(payload)
  await expect(entry.locator('.action-repeat')).toHaveCount(0)
  return entry
}

async function expectHandoff(rows: Locator, name: string, title: string) {
  const entry = await expectEntry(rows, name)
  await entry.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  const fields = entry.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
  const expected = {
    Id: '"handoff"',
    Title: JSON.stringify(title),
    Start: '"2026-08-11T13:00:00+00:00"',
    End: '"2026-08-11T14:00:00+00:00"',
    AllDay: 'false',
    Color: '"#b45309"',
  }
  for (const [name, payload] of Object.entries(expected)) {
    const field = named(fields, name)
    await expect(field).toHaveCount(1)
    await expect(value(field)).toHaveText(payload)
  }
}

test('Blazor Scheduler logs one view selection and renders the day view', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-scheduler--views-and-controlled-state')
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const day = scheduler.getByRole('button', { name: 'Day', exact: true })

  await expectStoryMounted(scheduler)
  await expect(scheduler).toHaveAttribute('data-hl-view', 'week')
  await expect(day).toHaveAttribute('aria-pressed', 'false')
  await day.click()

  await expect(scheduler).toHaveAttribute('data-hl-view', 'day')
  await expect(day).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'ViewChanged', '0')
})

test('Blazor Scheduler logs the exact next-week anchor and changes the displayed range', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-scheduler--navigation-and-calendar-layout')
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const range = scheduler.locator('.hl-scheduler__range')

  await expectStoryMounted(scheduler)
  await expect(scheduler).toHaveAttribute('data-hl-view', 'week')
  await expect(range).toHaveText('Aug 9 – Aug 15, 2026')
  await scheduler.getByRole('button', { name: 'Next', exact: true }).click()

  await expect(range).toHaveText('Aug 16 – Aug 22, 2026')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'DateChanged', '"2026-08-18T12:00:00.0000000Z"')
})

test('Blazor Scheduler logs the updated handoff and closes the editor', async ({ page }) => {
  const { frame, rows } = await openActions(page, schedulerEditing)
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const handoff = scheduler.locator('[data-event-chip]').filter({ hasText: 'Inspection handoff' })
  const editor = frame.getByRole('dialog', { name: 'Edit event', exact: true })

  await expectStoryMounted(handoff.getByRole('button'))
  await handoff.getByRole('button').click()
  const title = editor.getByRole('textbox', { name: 'Event title', exact: true })
  await expect(title).toHaveValue('Inspection handoff')
  await title.fill('Inspection handoff revised')
  await expect(rows).toHaveCount(0)
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(editor).toBeHidden()
  await expect(frame.getByText('Updated Inspection handoff revised', { exact: true })).toBeVisible()
  await expect(handoff.getByText('Inspection handoff', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectHandoff(rows, 'EventUpdated', 'Inspection handoff revised')
})

test('Blazor Scheduler logs one delete request for the handoff in agenda view', async ({ page }) => {
  const { frame, rows } = await openActions(page, schedulerEditing)
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const handoff = scheduler.getByRole('listitem').filter({ hasText: 'Inspection handoff' })

  await expectStoryMounted(scheduler.getByRole('button', { name: 'Agenda', exact: true }))
  await scheduler.getByRole('button', { name: 'Agenda', exact: true }).click()
  await expect(scheduler).toHaveAttribute('data-hl-view', 'agenda')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'ViewChanged', '3')
  await handoff.getByRole('button', { name: 'Delete event', exact: true }).click()

  await expect(frame.getByText('Deleted Inspection handoff', { exact: true })).toBeVisible()
  await expect(handoff).toBeVisible()
  await expect(rows).toHaveCount(2)
  await expectEntry(rows, 'ViewChanged', '3')
  await expectHandoff(rows, 'EventDeleted', 'Inspection handoff')
})

test('Blazor Date Field logs one native date string', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-date-field--value-and-bounds')
  const issued = frame.getByLabel('Issue date', { exact: true })

  await expectStoryMounted(issued)
  await expect(issued).toHaveValue('2026-08-09')
  await issued.fill('2026-08-13')

  await expect(issued).toHaveValue('2026-08-13')
  await expect(frame.locator('input#due')).toHaveValue('2026-09-09')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'ValueChanged', '"2026-08-13"')
})

test('Blazor Date Time Field logs the wall-clock string without a timezone conversion', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-date-time-field--local-time-and-constraints')
  const starts = frame.getByLabel('Start time', { exact: true })

  await expectStoryMounted(starts)
  await expect(starts).toHaveValue('2026-08-09T14:30')
  await starts.fill('2026-08-09T14:45')

  await expect(starts).toHaveValue('2026-08-09T14:45')
  await expect(frame.locator('input#ends')).toHaveValue('2026-08-09T15:30')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'ValueChanged', '"2026-08-09T14:45:00"')
})

test('Blazor Gantt logs the requested week scale while the controlled chart stays at day', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-gantt--controlled-zoom-and-keyboard-navigation')
  const gantt = frame.getByRole('region', { name: 'Structure work schedule', exact: true })
  const zoom = gantt.getByRole('combobox', { name: 'Zoom', exact: true })

  await expectStoryMounted(gantt)
  await expect(gantt).toHaveAttribute('data-zoom', 'day')
  await zoom.selectOption('week')

  await expect(frame.getByText('Requested week; supplied zoom remains day.', { exact: true })).toBeVisible()
  await expect(gantt).toHaveAttribute('data-zoom', 'day')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'ZoomChanged', '1')
})

test('Blazor Window logs one minimize state transition', async ({ page }) => {
  const { frame, rows } = await openActions(page, windowStates)
  const window = frame.getByRole('dialog', { name: 'Structure inspection', exact: true })
  const start = window.getByRole('button', { name: 'Start capture', exact: true })

  await expectStoryMounted(window)
  await expect(window).toHaveAttribute('data-window-state', 'default')
  await expect(start).toBeVisible()
  await window.getByRole('button', { name: 'Minimize', exact: true }).click()

  await expect(window).toHaveAttribute('data-window-state', 'minimized')
  await expect(start).toHaveCount(0)
  await expect(window.getByRole('button', { name: 'Restore', exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'StateChanged', '1')
})

test('Blazor Window emits a parameterless close and is removed from the story', async ({ page }) => {
  const { frame, rows } = await openActions(page, windowStates)
  const window = frame.getByRole('dialog', { name: 'Structure inspection', exact: true })

  await expectStoryMounted(window.getByRole('button', { name: 'Close', exact: true }))
  await window.getByRole('button', { name: 'Close', exact: true }).click()

  await expect(window).toHaveCount(0)
  await expect(frame.getByRole('button', { name: 'Restore window', exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  const closed = await expectEntry(rows, 'Closed')
  await expect(value(closed)).toHaveCount(0)
})

test('Blazor Window logs one keyboard movement with the new coordinates', async ({ page }) => {
  const { frame, rows } = await openActions(page, windowGeometry)
  const window = frame.getByRole('dialog', { name: 'Structure inspection', exact: true })
  const title = window.getByRole('group', { name: 'Move window', exact: true })

  await expectStoryMounted(window)
  await expect(window).toHaveCSS('top', '120px')
  await expect(window).toHaveCSS('left', '120px')
  await title.press('ArrowRight')

  await expect(window).toHaveCSS('top', '120px')
  await expect(window).toHaveCSS('left', '130px')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'Moved', /^\{\s*Top\s*:\s*120\s*,\s*Left\s*:\s*130\s*\}$/)
})

test('Blazor Window logs one keyboard resize with the new dimensions', async ({ page }) => {
  const { frame, rows } = await openActions(page, windowGeometry)
  const window = frame.getByRole('dialog', { name: 'Structure inspection', exact: true })
  const right = window.getByRole('separator', { name: 'Resize width from right edge', exact: true })

  await expectStoryMounted(right)
  await expect(right).toHaveAttribute('aria-valuenow', '440')
  await right.press('ArrowRight')

  await expect(right).toHaveAttribute('aria-valuenow', '450')
  await expect(window).toHaveCSS('width', '450px')
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'Resized', /^\{\s*Width\s*:\s*450\s*,\s*Height\s*:\s*280\s*\}$/)
})
