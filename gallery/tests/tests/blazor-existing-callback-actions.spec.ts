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

async function expectSingleAction(rows: Locator, name: string, payload?: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  if (payload === undefined) {
    await expect(value(rows)).toHaveCount(0)
  } else {
    await expect(value(rows)).toHaveText(payload)
  }
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

test('Blazor Layers Rail logs the selected canvas node once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-layers-rail--outline-keyboard-and-focus')
  const placement = frame.getByRole('treeitem', { name: 'Placement', exact: true })
  const pose = frame.getByRole('treeitem', { name: 'Photo pose', exact: true })

  await expectStoryMounted(placement)
  await expect(placement).toHaveAttribute('aria-selected', 'true')
  await expect(pose).toHaveAttribute('aria-selected', 'false')
  await pose.press('Enter')

  await expect(pose).toHaveAttribute('aria-selected', 'true')
  await expect(placement).toHaveAttribute('aria-selected', 'false')
  await expect(pose).toBeFocused()
  await expectSingleAction(rows, 'Select', '"pose"')
})

test('Blazor Toaster logs the Retry callback and leaves the toast visible', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-toaster--action-and-tracked-operation')
  const toast = frame.getByRole('region', { name: 'Notifications', exact: true })
    .getByRole('status').filter({ hasText: 'Blueprint placement needs review' })
  const retry = toast.getByRole('button', { name: 'Retry', exact: true })

  await expectStoryMounted(retry)
  await expect(toast.getByText('Bay 4, grid C-7', { exact: true })).toBeVisible()
  await retry.click()

  await expectSingleAction(rows, 'ActivateAsync')
  await expect(toast.getByText('Blueprint placement needs review', { exact: true })).toBeVisible()
  await expect(retry).toBeVisible()
})

test('Blazor User Menu logs Profile once and closes after activation', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-user-menu--simple-menu-and-selection')
  const trigger = frame.getByRole('button', { name: 'Account for Ada Lovelace', exact: true })
  const menu = frame.getByRole('menu', { name: 'Account', exact: true })

  await expectStoryMounted(trigger)
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expectSingleAction(rows, 'OpenChanged', 'true')
  await menu.getByRole('menuitem', { name: 'Profile', exact: true }).click()

  await expect(menu).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toBeFocused()
  await expect(rows).toHaveCount(3)
  const activations = rows.filter({ has: page.locator('.action-name').getByText('ActivateAsync', { exact: true }) })
  const disclosure = rows.filter({ has: page.locator('.action-name').getByText('OpenChanged', { exact: true }) })
  await expect(activations).toHaveCount(1)
  await expect(value(activations)).toHaveCount(0)
  await expect(value(disclosure)).toHaveText(['false', 'true'])
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Guided Expression logs the declared reference selected by the shape', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-guided-expression--declared-reference')
  const shape = frame.getByRole('combobox', { name: 'Rule expression shape', exact: true })
  const reference = frame.getByRole('combobox', { name: 'Rule reference', exact: true })

  await expectStoryMounted(shape)
  await expect(shape).toHaveValue('Literal')
  await expect(reference).toHaveCount(0)
  await shape.selectOption({ label: 'Declared reference' })

  await expect(shape).toHaveValue('Ref')
  await expect(reference).toHaveValue('amount')
  await expectSingleAction(rows, 'ValueChanged', '{Expression:{Name:"amount"}}')
})
