import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted, storyReadyTimeoutMs } from './navigation-resilience.ts'

const base = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, base).href)
  await page.getByText('Action', { exact: true }).click()
  return {
    frame: page.frameLocator('iframe[src*="iframe.html"]'),
    rows: page.locator('.actions-panel-scroll-window > .action-log-line'),
  }
}

function value(row: Locator) {
  return row.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

function named(rows: Locator, name: string) {
  return rows.filter({ has: rows.page().locator('.action-name').getByText(name, { exact: true }) })
}

async function expectOnlyAction(rows: Locator, name: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

async function fieldsOf(row: Locator) {
  await row.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  return row.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
}

test('Blazor Data Export Button requests the JSON format once and closes its menu', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-data-export-button--formats')
  const trigger = frame.getByRole('button', { name: 'Export data', exact: true })
  await expectStoryMounted(trigger)
  await trigger.click()
  const menu = frame.getByRole('menu')
  const json = menu.getByRole('menuitem', { name: 'JSON (.json)', exact: true })
  await expect(json).toBeVisible()
  await expect(rows).toHaveCount(0)
  await json.click()
  await expect(menu).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectOnlyAction(rows, 'OnExport')
  // The native inspector serializes ExportFormat.Json as its numeric enum value.
  await expect(value(rows)).toHaveText('3')
})

test('Blazor Data Grid publishes one selection change for asset-0-1', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-data-grid--harborline-grid-dump')
  // Opening Actions does not mean the separate WASM story has mounted.
  await expect(frame.locator('[data-gallery-scenario="data-grid.app-grid-dump"]')).toBeVisible({ timeout: storyReadyTimeoutMs })
  const grid = frame.getByRole('grid', { name: 'Asset inventory', exact: true })
  const row = grid.locator('[data-row-id="asset-0-1"]')
  await expect(row).toHaveAttribute('aria-selected', 'false')
  // Mounting the ordinary grid publishes its column measurements through the same callback.
  const changes = named(rows, 'ListStateChanged')
  await expect(changes.first()).toBeVisible()
  const before = await changes.count()
  await row.getByRole('gridcell').first().click()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await expect(changes).toHaveCount(before + 1)
  await expect(changes.first().locator('.action-repeat')).toHaveCount(0)
  await expect(named(rows, 'OnRowActivate')).toHaveCount(0)
  const fields = await fieldsOf(changes.first())
  await expect(value(named(fields, 'SelectedRowId'))).toHaveText('"asset-0-1"')
  await expect(value(named(fields, 'ScrollTop'))).toHaveText('0')
})

const railStory = 'platform-layers-rail--provenance-insert-and-empty'

test('Blazor Layers Rail activates the Rules lens and publishes its enabled membership', async ({ page }) => {
  const { frame, rows } = await openStory(page, railStory)
  const rail = frame.getByRole('complementary', { name: 'Layers', exact: true })
  const rules = rail.getByRole('button', { name: 'Show Rules lens on the canvas', exact: true })
  await expectStoryMounted(rules)
  await expect(rules).toHaveAttribute('aria-pressed', 'false')
  await expect(rows).toHaveCount(0)
  await rules.click()
  await expect(rules).toHaveAttribute('aria-pressed', 'true')
  await expect(rail.getByText('Viewing: Rules', { exact: true })).toBeVisible()
  await expectOnlyAction(rows, 'StateChanged')
  const fields = await fieldsOf(rows)
  await expect(value(named(fields, 'ActiveId'))).toHaveText('"rules"')
  await expect(value(named(fields, 'EnabledIds'))).toHaveText(/^\(1\)\s*\[\s*"rules"\s*\]$/)
})

test('Blazor Layers Rail requests insertion once and retains its fixture outline', async ({ page }) => {
  const { frame, rows } = await openStory(page, railStory)
  const rail = frame.getByRole('complementary', { name: 'Layers', exact: true })
  const selected = rail.getByRole('treeitem', { name: /Placement/ })
  await expectStoryMounted(selected)
  await expect(selected).toHaveAttribute('aria-selected', 'true')
  const items = rail.getByRole('treeitem')
  await expect(items).toHaveCount(3)
  await expect(rows).toHaveCount(0)
  await rail.getByRole('button', { name: 'Insert', exact: true }).click()
  await expectOnlyAction(rows, 'OnInsert')
  await expect(value(rows)).toHaveCount(0)
  await expect(items).toHaveCount(3)
  await expect(selected).toHaveAttribute('aria-selected', 'true')
})

test('Blazor User Menu emits its gallery sign-out callback and restores trigger focus', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-user-menu--simple-menu-and-selection')
  const trigger = frame.getByRole('button', { name: 'Account for Ada Lovelace', exact: true })
  await expectStoryMounted(trigger)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(rows).toHaveCount(0)
  await trigger.click()
  await expectOnlyAction(rows, 'OpenChanged')
  await expect(value(rows)).toHaveText('true')
  const menu = frame.getByRole('menu', { name: 'Account', exact: true })
  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(rows).toHaveCount(3)
  const request = named(rows, 'OnSignOut')
  await expect(request).toHaveCount(1)
  await expect(value(request)).toHaveCount(0)
  await expect(value(named(rows, 'OpenChanged'))).toHaveText(['false', 'true'])
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Guarded Control reports arming and ordinary Escape recovery', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-guarded-control--arm-and-commit')
  const button = frame.getByRole('button', { name: 'Sign and save package', exact: true })
  await expectStoryMounted(button)
  await expect(button).toHaveAttribute('data-guard-state', 'covered')
  await expect(rows).toHaveCount(0)
  await button.click()
  await expect(button).toHaveAttribute('data-guard-state', 'armed')
  await button.press('Escape')
  await expect(button).toHaveAttribute('data-guard-state', 'covered')
  await expect(frame.locator('output.hl-gallery-activation')).toHaveText('Commit requests: 0')
  await expect(rows).toHaveCount(3)
  await expect(rows.locator('.action-name')).toHaveText(['OnEvent', 'OnEvent', 'OnEvent'])
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
  const recovered = await fieldsOf(rows.nth(0))
  await expect(value(named(recovered, 'Event'))).toHaveText('"GuardedControlRecovered"')
  await expect(value(named(recovered, 'Reason'))).toHaveText('"Escape"')
  for (const [index, previous, next, cause] of [
    [1, 'Armed', 'Covered', 'escape'],
    [2, 'Covered', 'Armed', 'arm'],
  ] as const) {
    const transition = await fieldsOf(rows.nth(index))
    await expect(value(named(transition, 'Event'))).toHaveText('"GuardedControlTransition"')
    await expect(value(named(transition, 'Previous'))).toHaveText(JSON.stringify(previous))
    await expect(value(named(transition, 'Next'))).toHaveText(JSON.stringify(next))
    await expect(value(named(transition, 'Cause'))).toHaveText(JSON.stringify(cause))
  }
})
