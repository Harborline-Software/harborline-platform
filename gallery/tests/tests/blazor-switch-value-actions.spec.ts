import { expect, test } from '@playwright/test'

import { storyReadyTimeoutMs } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

test('Blazor Switch reports a controlled Value change once', async ({ page }) => {
  await page.goto(new URL('/?path=/story/actions-switch--include-archived-structures', blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const toggle = frame.getByRole('switch', { name: 'Include archived structures', exact: true })
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(toggle).toBeVisible({ timeout: storyReadyTimeoutMs })
  await expect(toggle).not.toBeChecked()
  await expect(frame.getByText('Excluded', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(0)

  await toggle.click()

  await expect(toggle).toBeChecked()
  await expect(frame.getByText('Included', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('ValueChanged')
  await expect(rows.locator('.action-log-parent > .action-value')).toHaveText('true')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Switch reports a controlled IsOn change once', async ({ page }) => {
  await page.goto(new URL('/?path=/story/actions-switch--show-inspection-alerts', blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const toggle = frame.getByRole('switch', { name: 'Show inspection alerts', exact: true })
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(toggle).toBeVisible({ timeout: storyReadyTimeoutMs })
  await expect(toggle).toBeChecked()
  await expect(frame.getByText('Enabled', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(0)

  await toggle.click()

  await expect(toggle).not.toBeChecked()
  await expect(frame.getByText('Paused', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('IsOnChanged')
  await expect(rows.locator('.action-log-parent > .action-value')).toHaveText('false')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})
