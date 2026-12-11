import { expect, test, type Page } from '@playwright/test'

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

test('Blazor Switch Field logs one controlled publication change', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-switch-field--controlled-form-compatibility')
  const toggle = frame.getByRole('switch', { name: 'Published', exact: true })
  const formValue = frame.locator('input[type="hidden"][name="published"]')

  await expectStoryMounted(toggle)
  await expect(toggle).toBeChecked()
  await expect(formValue).toHaveValue('on')
  await expect(frame.getByText('On', { exact: true })).toBeVisible()
  await toggle.click()

  await expect(toggle).not.toBeChecked()
  await expect(formValue).toHaveValue('off')
  await expect(frame.getByText('Off', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('CheckedChanged')
  await expect(rows.locator('.action-log-parent > .action-value')).toHaveText('false')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Spotlight logs selecting a result and closing the palette', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-spotlight--ranked-results')
  const dialog = frame.getByRole('dialog', { name: 'Search structures', exact: true })
  await expectStoryMounted(dialog)
  await expect(dialog).toBeVisible()
  await dialog.getByRole('option', { name: /^Pump House\b/ }).click()
  await expect(dialog).toBeHidden()

  await expect(rows).toHaveCount(2)
  const selection = rows.filter({ has: page.locator('.action-name').getByText('OnSelect', { exact: true }) })
  const close = rows.filter({ has: page.locator('.action-name').getByText('OpenChanged', { exact: true }) })
  await expect(selection).toHaveCount(1)
  await expect(selection.locator('.action-log-parent > .action-value')).toHaveCount(0)
  await expect(close).toHaveCount(1)
  await expect(close.locator('.action-log-parent > .action-value')).toHaveText('false')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})
