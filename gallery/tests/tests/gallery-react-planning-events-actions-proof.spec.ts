import { expect, test, type Locator, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'
const editingStory = 'platform-scheduler--editing-and-recurrence-workflow'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { tab, frame, calls }
}

async function expectScalar(calls: Locator, payload: string) {
  await expect(calls).toHaveCount(1)
  await expect(calls.getByText(payload, { exact: true })).toHaveCount(1)
}

function root(calls: Locator) {
  return calls.locator(':scope > [role="treeitem"]')
}

async function property(node: Locator, key: string) {
  await expect(node).toHaveCount(1)
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  await expect(node).toHaveAttribute('aria-expanded', 'true')
  const label = node.page().locator(':scope > div > span:last-child > span:first-child')
    .and(node.page().getByText(key, { exact: true }))
  return node.locator(':scope > [role="group"] > [role="treeitem"]').filter({ has: label })
}

async function expectDate(node: Locator, key: 'start' | 'end' | 'Scheduler.onDateChange', day: number, hour: number, minute = 0) {
  // The fixture constructs local dates. Derive their exact inspector representations in the same
  // browser timezone from the known fixture wall-clock components.
  const forms = await node.page().evaluate(({ day, hour, minute }) => {
    const date = new Date(2026, 7, day, hour, minute, 0)
    return [date.toString(), JSON.stringify(date.toISOString())]
  }, { day, hour, minute })
  await expect(node).toHaveCount(1)
  await expect(async () => {
    const actual = (await node.innerText()).match(/^\s*(start|end|Scheduler\.onDateChange)\s*:\s*([\s\S]*)$/)
    expect(actual?.[1]).toBe(key)
    expect(forms).toContain(actual?.[2].trim())
  }).toPass({ timeout: 5_000 })
}

async function expectEvent(calls: Locator, expected: { id: string; title: string; startHour: number; endHour: number; endMinute?: number }) {
  await expect(calls).toHaveCount(1)
  const event = root(calls)
  await expect(await property(event, 'id')).toHaveText('id: ' + JSON.stringify(expected.id))
  await expect(await property(event, 'title')).toHaveText('title: ' + JSON.stringify(expected.title))
  await expectDate(await property(event, 'start'), 'start', 11, expected.startHour)
  await expectDate(await property(event, 'end'), 'end', 11, expected.endHour, expected.endMinute)
}

test('React Date Field logs the native calendar date once', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-date-field--defaults')
  const issued = frame.getByLabel('Issue date', { exact: true })

  await expect(issued).toHaveValue('2026-08-09')
  await issued.fill('2026-08-13')

  await expect(issued).toHaveValue('2026-08-13')
  await expect(frame.locator('input#due')).toHaveValue('2026-09-09')
  await expect(tab).toHaveText('Actions1')
  await expectScalar(calls('DateField.onChange'), '"2026-08-13"')
})

test('React Date Time Field logs the exact local wall-clock value once', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-date-time-field--defaults')
  const starts = frame.getByLabel('Start time', { exact: true })

  await expect(starts).toHaveValue('2026-08-09T14:30')
  await starts.fill('2026-08-09T14:45')

  await expect(starts).toHaveValue('2026-08-09T14:45')
  await expect(frame.locator('input#ends')).toHaveValue('2026-08-09T15:30')
  await expect(tab).toHaveText('Actions1')
  await expectScalar(calls('DateTimeField.onChange'), '"2026-08-09T14:45"')
})

test('React Gantt logs the requested week scale while the supplied scale stays at day', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-gantt--controlled-zoom-and-keyboard-navigation')
  const gantt = frame.getByRole('region', { name: 'Structure work schedule', exact: true })

  await expect(gantt).toHaveAttribute('data-zoom', 'day')
  await gantt.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('week')

  await expect(frame.getByText('Requested week; supplied zoom remains day.', { exact: true })).toBeVisible()
  await expect(gantt).toHaveAttribute('data-zoom', 'day')
  await expect(tab).toHaveText('Actions1')
  await expectScalar(calls('Gantt.onZoomChange'), '"week"')
})

test('React Scheduler logs one agenda view request and renders the agenda', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-scheduler--views-and-controlled-state')
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const agenda = scheduler.getByRole('button', { name: 'Agenda', exact: true })

  await expect(scheduler).toHaveAttribute('data-view', 'day')
  await agenda.click()

  await expect(scheduler).toHaveAttribute('data-view', 'agenda')
  await expect(agenda).toHaveAttribute('aria-pressed', 'true')
  await expect(scheduler.getByRole('listitem').filter({ hasText: 'Inspection handoff' })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
  await expectScalar(calls('Scheduler.onViewChange'), '"agenda"')
})

test('React Scheduler logs the exact next-week anchor and changes the date range', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-scheduler--navigation-and-calendar-layout')
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const range = scheduler.locator('.hl-scheduler__range')

  await expect(scheduler).toHaveAttribute('data-view', 'week')
  await expect(range).toHaveText('Aug 9 – Aug 15, 2026')
  await scheduler.getByRole('button', { name: 'Next', exact: true }).click()

  await expect(range).toHaveText('Aug 16 – Aug 22, 2026')
  await expect(tab).toHaveText('Actions1')
  const dates = calls('Scheduler.onDateChange')
  await expect(dates).toHaveCount(1)
  await expectDate(root(dates), 'Scheduler.onDateChange', 18, 12)
})

test('React Scheduler logs adding a synthetic event through the empty time grid', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, editingStory)
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const emptyHour = scheduler.locator('[data-day="2026-08-11"] [data-hour-row="16"]')
  const editor = frame.getByRole('dialog', { name: 'New event', exact: true })
  const title = 'Fixture follow-up'

  await scheduler.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(scheduler).toHaveAttribute('data-view', 'week')
  await emptyHour.scrollIntoViewIfNeeded()
  const slot = await emptyHour.boundingBox()
  if (!slot) throw new Error('Expected the empty fixture hour to have a visible bounding box')
  // The painted hour span leaves pointer events to its day column.
  await page.mouse.click(slot.x + slot.width / 2, slot.y + slot.height / 12)
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel('Start', { exact: true })).toHaveValue('2026-08-11T16:00')
  await expect(editor.getByLabel('End', { exact: true })).toHaveValue('2026-08-11T16:30')
  await editor.getByRole('textbox', { name: 'Event title', exact: true }).fill(title)
  await expect(tab).toHaveText('Actions')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(editor).toBeHidden()
  await scheduler.getByRole('button', { name: 'Agenda', exact: true }).click()
  await expect(scheduler.getByRole('listitem').filter({ hasText: title })).toBeVisible()
  await expect(frame.locator('output')).toContainText('requests add:scheduler-new-1')
  await expect(tab).toHaveText('Actions1')
  await expectEvent(calls('Scheduler.onEventAdd'), { id: 'scheduler-new-1', title, startHour: 16, endHour: 16, endMinute: 30 })
})

test('React Scheduler logs updating the fixture handoff once', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, editingStory)
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const original = scheduler.getByText('Inspection handoff', { exact: true })
  const editor = frame.getByRole('dialog', { name: 'Edit event', exact: true })
  const title = 'Inspection handoff revised'

  await scheduler.getByRole('button', { name: 'Agenda', exact: true }).click()
  const row = scheduler.getByRole('listitem').filter({ hasText: 'Inspection handoff' })
  await row.getByRole('button', { name: 'Edit event', exact: true }).click()
  const field = editor.getByRole('textbox', { name: 'Event title', exact: true })
  await expect(field).toHaveValue('Inspection handoff')
  await field.fill(title)
  await expect(tab).toHaveText('Actions')
  await editor.getByRole('button', { name: 'Save', exact: true }).click()

  await expect(editor).toBeHidden()
  await expect(original).toHaveCount(0)
  await expect(scheduler.getByText(title, { exact: true })).toBeVisible()
  await expect(frame.locator('output')).toContainText('requests update:handoff')
  await expect(tab).toHaveText('Actions1')
  await expectEvent(calls('Scheduler.onEventUpdate'), { id: 'handoff', title, startHour: 13, endHour: 14 })
})

test('React Scheduler logs deletion of the fixture handoff and only removes that row', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, editingStory)
  const scheduler = frame.getByRole('region', { name: 'Agenda', exact: true })
  const handoff = scheduler.getByText('Inspection handoff', { exact: true })

  await scheduler.getByRole('button', { name: 'Agenda', exact: true }).click()
  await expect(handoff).toBeVisible()
  const row = scheduler.getByRole('listitem').filter({ hasText: 'Inspection handoff' })
  await row.getByRole('button', { name: 'Delete event', exact: true }).click()

  await expect(handoff).toHaveCount(0)
  await expect(scheduler.getByText('Blueprint placement', { exact: true })).toBeVisible()
  await expect(frame.locator('output')).toContainText('requests delete:handoff')
  await expect(tab).toHaveText('Actions1')
  await expectEvent(calls('Scheduler.onEventDelete'), { id: 'handoff', title: 'Inspection handoff', startHour: 13, endHour: 14 })
})
