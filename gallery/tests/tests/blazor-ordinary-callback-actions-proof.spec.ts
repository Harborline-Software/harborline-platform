import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'
const proposal = '{Id:"proposal-1",Title:"Approve blueprint placement",Timestamp:"2 min ago",Kind:"proposal",Read:false,Body:"Bay 4 matches the captured pose.",Preview:"Place photo marker at grid C-7",Actor:"Avery"}'
const result = '{Id:"result-1",Title:"Pose calculation complete",Timestamp:"10 min ago",Kind:"result",Read:false,Body:"Orientation confidence is 97%.",Preview:null,Actor:null}'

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
  if (payload === undefined) {
    await expect(value(entry)).toHaveCount(0)
  } else {
    await expect(value(entry)).toHaveText(payload)
  }
  await expect(entry.locator('.action-repeat')).toHaveCount(0)
}

async function openNotifications(page: Page) {
  const { frame, rows } = await openActions(page, 'platform-notification-center--item-actions')
  const bell = frame.getByRole('button', { name: 'Notifications, 1 approvals pending', exact: true })
  const dialog = frame.getByRole('dialog', { name: 'Notifications', exact: true })
  await expectStoryMounted(bell)
  await expect(bell).toHaveAttribute('aria-expanded', 'false')
  await bell.click()
  await expect(dialog).toBeVisible()
  await expect(bell).toHaveAttribute('aria-expanded', 'true')
  await expect(rows).toHaveCount(0)
  return { bell, dialog, rows }
}

function resultRow(dialog: Locator) {
  return dialog.getByRole('listitem').filter({ hasText: 'Pose calculation complete' })
}

async function expectNotificationClosed(bell: Locator, dialog: Locator) {
  await expect(dialog).toBeHidden()
  await expect(bell).toHaveAttribute('aria-expanded', 'false')
  await expect(bell).toBeFocused()
}

for (const [verb, callback] of [['Confirm', 'OnConfirm'], ['Deny', 'OnDeny']]) {
  test(`Blazor Notification Center logs ${verb} for the selected proposal`, async ({ page }) => {
    const { bell, dialog, rows } = await openNotifications(page)

    await dialog.getByRole('button', { name: `${verb}: Approve blueprint placement`, exact: true }).click()

    await expectNotificationClosed(bell, dialog)
    await expect(rows).toHaveCount(1)
    await expectEntry(rows, callback, proposal)
  })
}

test('Blazor Notification Center logs opening the selected result', async ({ page }) => {
  const { dialog, rows } = await openNotifications(page)
  const item = resultRow(dialog)

  await item.getByRole('button', { name: 'Pose calculation complete', exact: true }).click()

  await expect(dialog).toBeVisible()
  await expect(item.getByText('Orientation confidence is 97%.', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'OnAction', result)
})

test('Blazor Notification Center logs the selected result in its dismiss request', async ({ page }) => {
  const { dialog, rows } = await openNotifications(page)
  const item = resultRow(dialog)

  await item.getByRole('button', { name: 'Dismiss: Pose calculation complete', exact: true }).click()

  await expect(dialog).toBeVisible()
  await expect(item).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'OnDismiss', result)
})

test('Blazor Notification Center logs one parameterless mark-all-read request', async ({ page }) => {
  const { dialog, rows } = await openNotifications(page)
  const unread = resultRow(dialog).getByRole('img', { name: 'Unread', exact: true })
  await expect(unread).toBeVisible()

  await dialog.getByRole('button', { name: 'Mark all read', exact: true }).click()

  await expect(dialog).toBeVisible()
  await expect(unread).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'OnMarkAllRead')
})

test('Blazor Notification Center logs View all and closes the dialog', async ({ page }) => {
  const { bell, dialog, rows } = await openNotifications(page)

  await dialog.getByRole('button', { name: 'View all', exact: true }).click()

  await expectNotificationClosed(bell, dialog)
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'OnViewAll')
})

test('Blazor Context Menu logs opening, Copy inspection, and closing', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-context-menu--keyboard-and-focus')
  const trigger = frame.locator('[data-context-trigger]')
  const menu = frame.getByRole('menu', { name: 'Inspection actions', exact: true })
  const copy = menu.getByRole('menuitem', { name: 'Copy inspection', exact: true })

  await expectStoryMounted(trigger)
  await expect(menu).toHaveCount(0)
  await trigger.press('Shift+F10')
  await expect(copy).toBeFocused()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'OnShow')
  await copy.click()

  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(rows).toHaveCount(3)
  await expectEntry(rows, 'OnShow')
  await expectEntry(rows, 'OnSelect', '{ItemId:"copy"}')
  await expectEntry(rows, 'OnHide')
})

test('Blazor Select Field logs the chosen scalar and closes the listbox', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-select-field--searchable-single-selection')
  const field = frame.getByRole('combobox', { name: 'Structure status', exact: true })
  const list = frame.getByRole('listbox', { name: 'Structure status', exact: true })
  await expectStoryMounted(field)
  await expect(field).toHaveValue('Active')

  await field.focus()
  await field.fill('Pending')
  await expect(list).toBeVisible()
  await expect(named(rows, 'ValueChanged')).toHaveCount(0)
  await list.getByRole('option', { name: 'Pending review', exact: true }).click()

  await expect(field).toHaveValue('Pending review')
  await expect(field).toHaveAttribute('aria-expanded', 'false')
  await expect(list).toBeHidden()
  await expectEntry(rows, 'ValueChanged', '"pending"')
  await expect(named(rows, 'ValuesChanged')).toHaveCount(0)
})

test('Blazor Select Field logs the complete list and retains both checked options', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-select-field--multiple-selection')
  const trigger = frame.getByRole('button', { name: 'Structure status', exact: true })
  const list = frame.getByRole('listbox', { name: 'Structure status', exact: true })
  const active = list.getByRole('option', { name: 'Active', exact: true })
  const pending = list.getByRole('option', { name: 'Pending review', exact: true })

  await expectStoryMounted(trigger)
  await trigger.click()
  await expect(list).toHaveAttribute('aria-multiselectable', 'true')
  await expect(active).toHaveAttribute('aria-selected', 'true')
  await expect(pending).toHaveAttribute('aria-selected', 'false')
  await expect(named(rows, 'ValuesChanged')).toHaveCount(0)
  await pending.click()

  await expect(active).toHaveAttribute('aria-selected', 'true')
  await expect(pending).toHaveAttribute('aria-selected', 'true')
  await expect(trigger).toHaveText('Active, Pending review')
  await expectEntry(rows, 'ValuesChanged', /^\{Values:\(2\)\s*\["active","pending"\]\}$/)
  await expect(named(rows, 'ValueChanged')).toHaveCount(0)
})

test('Blazor Select Field logs one focus and one blur on leaving a closed field', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-select-field--open-and-select')
  const field = frame.getByRole('combobox', { name: 'Structure status', exact: true })

  await expectStoryMounted(field)
  await field.focus()
  await expect(field).toBeFocused()
  await expect(rows).toHaveCount(1)
  await expectEntry(rows, 'Focused', '{Type:"focus"}')
  await field.press('Tab')

  await expect(field).not.toBeFocused()
  await expect(field).toHaveAttribute('aria-expanded', 'false')
  await expect(rows).toHaveCount(2)
  await expectEntry(rows, 'Focused', '{Type:"focus"}')
  await expectEntry(rows, 'Blurred', '{Type:"blur"}')
})
