import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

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

async function expectSingleEntry(rows: Locator, name: string, payload?: string) {
  const entry = named(rows, name)
  await expect(entry).toHaveCount(1)
  if (payload === undefined) {
    await expect(value(entry)).toHaveCount(0)
  } else {
    await expect(value(entry)).toHaveText(payload)
  }
  await expect(entry.locator('.action-repeat')).toHaveCount(0)
}

test('Blazor Chat logs the draft, submitted fixture message, and cleared input', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-chat--controlled-composer')
  const input = frame.getByRole('textbox', { name: 'Message input', exact: true })
  const send = frame.getByRole('button', { name: 'Send', exact: true })
  const log = frame.getByRole('log', { name: 'Conversation', exact: true })
  const message = 'Fixture note for Pier 4.'
  const payload = JSON.stringify(message)
  const edits = named(rows, 'InputValueChanged')

  await expectStoryMounted(input)
  await expect(input).toHaveValue('Review grid C-7')
  await expect(log.getByText(message, { exact: true })).toHaveCount(0)
  await input.fill(message)

  await expect(input).toHaveValue(message)
  await expect(rows).toHaveCount(1)
  await expectSingleEntry(rows, 'InputValueChanged', payload)
  await send.click()

  await expect(log.getByText(message, { exact: true })).toHaveCount(1)
  await expect(log.getByText(message, { exact: true })).toBeVisible()
  await expect(frame.getByText('Submitted once: Fixture note for Pier 4.', { exact: true })).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(send).toBeDisabled()
  await expect(rows).toHaveCount(3)
  await expectSingleEntry(rows, 'OnSubmit', payload)
  await expect(edits).toHaveCount(2)
  await expect(value(edits)).toHaveText(['""', payload])
  await expect(edits.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Conversation List logs opening the Settled group', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-conversation-list--pinned-and-collapsed-groups')
  const group = frame.locator('.hl-conversation-list__group--collapsible')
  const trigger = group.locator('button.hl-collapsible__trigger')
  const pump = group.getByText('P-04 · Chilled water pump 4', { exact: true })
  const barrier = group.getByText('Gate 2 barrier', { exact: true })

  await expectStoryMounted(trigger)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(pump).toBeHidden()
  await expect(barrier).toBeHidden()
  await trigger.click()

  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(pump).toBeVisible()
  await expect(barrier).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectSingleEntry(rows, 'OpenChanged', 'true')
})

test('Blazor Conversation List logs one parameterless selection of the fixture thread', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-conversation-list--threads')
  const thread = frame.locator('button.hl-conversation-list__select')
  const title = thread.getByText('AHU-03 · Air handling unit 3', { exact: true })

  await expectStoryMounted(thread)
  await expect(title).toBeVisible()
  await expect(thread).toHaveAttribute('aria-current', 'true')
  await thread.click()

  await expect(thread).toBeFocused()
  await expect(thread).toHaveAttribute('aria-current', 'true')
  await expect(title).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectSingleEntry(rows, 'OnSelect')
})

test('Blazor Waffle Chart logs the selected key and highlights its three cells', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-waffle-chart--11-records')
  const legend = frame.getByRole('group', { name: 'Select a work status', exact: true })
  const segment = legend.getByRole('button', { name: '3 No work order', exact: true })
  const field = frame.locator('.hl-waffle-chart__grid')
  const cells = field.locator('.hl-waffle-chart__cell')
  const selected = field.locator('.hl-waffle-chart__cell[data-selected="true"]')

  await expectStoryMounted(segment)
  await expect(segment).toHaveAttribute('aria-pressed', 'false')
  await expect(cells).toHaveCount(11)
  await expect(selected).toHaveCount(0)
  await segment.click()

  await expect(segment).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toHaveCount(3)
  await expect(cells).toHaveCount(11)
  await expect(rows).toHaveCount(1)
  await expectSingleEntry(rows, 'SelectedKeyChanged', '"no_work_order"')
})
