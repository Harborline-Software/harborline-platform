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

function value(row: Locator) {
  return row.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function expectAction(rows: Locator, name: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

async function expectSelectedItem(page: Page, rows: Locator, name: string, id: string, label: string) {
  await expectAction(rows, name)
  await rows.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  const fields = rows.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
  for (const [key, expected] of [['Id', id], ['Label', label]]) {
    const field = fields.filter({ has: page.locator('.action-name').getByText(key, { exact: true }) })
    await expect(field).toHaveCount(1)
    await expect(value(field)).toHaveText(JSON.stringify(expected))
  }
}

test('Blazor Action Menu logs the selected Edit item and closes', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-action-menu--trigger-and-entries')
  const trigger = frame.getByRole('button', { name: 'More actions', exact: true })
  await expectStoryMounted(trigger)
  await trigger.click()
  const menu = frame.getByRole('menu')
  await menu.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectSelectedItem(page, rows, 'OnSelect', 'edit', 'Edit')
})

const closeCases = [
  { component: 'App Layout', story: 'platform-app-layout--drawer-and-controlled-state', title: 'Navigation', close: 'Close navigation', action: 'MobileNavOpenChanged' },
  { component: 'Detail Panel', story: 'platform-detail-panel--sheet-detail-panel', title: 'Elevator 2', close: 'Close', action: 'OpenChanged' },
  { component: 'Dialog', story: 'platform-dialog--controlled-lifecycle-and-content', title: 'Edit structure placement', close: 'Close', action: 'OpenChanged' },
  { component: 'Popover', story: 'platform-popover--dismissal-and-focus', title: 'Invoice details', close: 'Close', action: 'OpenChanged' },
  { component: 'Sheet', story: 'platform-sheet--lifecycle-and-sides', title: 'Search filters', close: 'Close filters', action: 'OpenChanged' },
]

for (const { component, story, title, close, action } of closeCases) {
  test('Blazor ' + component + ' logs one close request from its own control', async ({ page }) => {
    const { frame, rows } = await openActions(page, story)
    const surface = frame.getByRole('dialog', { name: title, exact: true })
    await expectStoryMounted(surface)
    await expect(surface).toBeVisible()
    await surface.getByRole('button', { name: close, exact: true }).click()
    await expect(surface).toBeHidden()
    await expectAction(rows, action)
    await expect(value(rows)).toHaveText('false')
  })
}

test('Blazor Tooltip logs one dismissal on Escape', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-tooltip--focus-and-dismissal')
  const tooltip = frame.getByRole('tooltip')
  await expectStoryMounted(tooltip)
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toHaveText('View structure details')
  await frame.getByRole('button', { name: 'Details', exact: true }).press('Escape')
  await expect(tooltip).toBeHidden()
  await expectAction(rows, 'OpenChanged')
  await expect(value(rows)).toHaveText('false')
})

test('Blazor Spotlight logs the entered query once and retains it in the open search', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-spotlight--ranked-results')
  const dialog = frame.getByRole('dialog', { name: 'Search structures', exact: true })
  const input = dialog.getByRole('combobox', { name: 'Type to search', exact: true })
  await expectStoryMounted(input)
  await expect(input).toHaveValue('')
  await input.fill('Pump House')
  await expect(input).toHaveValue('Pump House')
  await expect(dialog).toBeVisible()
  await expectAction(rows, 'QueryChanged')
  await expect(value(rows)).toHaveText('"Pump House"')
})

test('Blazor Side Nav logs the activated Team access item identity and label', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-side-nav--activation-disclosure-and-disabled-state')
  const scene = frame.locator('[data-gallery-scenario="side-nav.activation-states"]')
  const output = scene.locator('output')
  await expectStoryMounted(scene.getByRole('button', { name: /Team access/ }))
  await expect(output).toHaveText('Last activation: none')
  await scene.getByRole('button', { name: /Team access/ }).press('Enter')
  await expect(output).toHaveText('Last activation: Team access')
  await expectSelectedItem(page, rows, 'ItemActivated', 'team', 'Team access')
})
