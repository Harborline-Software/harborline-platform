import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

function namedAction(page: Page, rows: Locator, name: string) {
  return rows.filter({ has: page.locator('.action-name').getByText(name, { exact: true }) })
}

async function expectAction(rows: Locator, name: string, payload: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-log-parent > .action-value')).toHaveText(payload)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

test('Blazor Select Field logs the trailing request and retains the selected value', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-select-field--request-a-status')
  const input = frame.getByRole('combobox', { name: 'Structure status', exact: true })
  const trailing = namedAction(page, rows, 'TrailingAction')
  const open = namedAction(page, rows, 'OpenChanged')

  await expectStoryMounted(input)
  await expect(input).toHaveValue('Active')
  await input.focus()
  await expect(input).toHaveAttribute('aria-expanded', 'true')
  await expectAction(open, 'OpenChanged', 'true')
  await input.fill('Inspection hold')
  await expect(trailing).toHaveCount(0)
  await frame.getByRole('option', { name: 'Request status "Inspection hold"', exact: true }).click()

  await expectAction(trailing, 'TrailingAction', '"Inspection hold"')
  await expect(open).toHaveCount(2)
  // Blazing Story inserts the newest callback at the top of the list.
  await expect(open.locator('.action-log-parent > .action-value')).toHaveText(['false', 'true'])
  await expect(open.locator('.action-repeat')).toHaveCount(0)
  await expect(namedAction(page, rows, 'ValueChanged')).toHaveCount(0)
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await expect(input).toHaveValue('Active')
})

test('Blazor View Runtime logs the action declared in the view plan', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-view-runtime--grid-definition-with-a-review-action')
  const actions = frame.getByRole('group', { name: 'View results', exact: true })

  await expectStoryMounted(actions.getByRole('button', { name: 'Request asset review', exact: true }))
  await actions.getByRole('button', { name: 'Request asset review', exact: true }).click()
  await expectAction(rows, 'OnAction', '"request-asset-review"')
})

test('Blazor View Runtime logs the activated view row ID', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-view-runtime--grid-definition-with-a-review-action')
  const grid = frame.getByRole('grid', { name: 'View results', exact: true })

  await expectStoryMounted(grid.getByRole('gridcell', { name: 'Pier', exact: true }))
  await grid.getByRole('gridcell', { name: 'Pier', exact: true }).press('Enter')
  await expectAction(rows, 'OnRowActivate', '"a1"')
})

test('Blazor Collapsible logs closing the disclosure', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-collapsible--defaults-and-relationships')
  const trigger = frame.getByRole('button', { name: 'Application settings', exact: true })

  await expectStoryMounted(trigger)
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await trigger.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectAction(rows, 'OpenChanged', 'false')
})
