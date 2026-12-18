import { expect, test, type FrameLocator } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const story = '/?path=/story/platform-error-card--retry-action'

async function retryOnce(frame: FrameLocator) {
  const count = frame.locator('output.hl-gallery-activation')
  await expect(count).toHaveText('Retry activations: 0')
  await frame.getByRole('button', { name: 'Retry', exact: true }).press('Enter')
  await expect(count).toHaveText('Retry activations: 1')
}

test('React Error Card logs one Retry callback on Enter', async ({ page }) => {
  await page.goto(new URL(story, process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106').href)
  const actions = page.getByRole('tab', { name: /^Actions/ })
  await actions.click()
  await expect(actions).toHaveText('Actions')
  await retryOnce(page.frameLocator('#storybook-preview-iframe'))
  await expect(page.getByRole('tabpanel').getByText('ErrorCard.onRetry', { exact: true })).toHaveCount(1)
  await expect(actions).toHaveText('Actions1')
})

test('Blazor Error Card logs one Retry callback on Enter', async ({ page }) => {
  await page.goto(new URL(story, process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107').href)
  await page.getByText('Action', { exact: true }).click()
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  await expectStoryMounted(page.frameLocator('iframe[src*="iframe.html"]').getByRole('button', { name: 'Retry', exact: true }))
  await retryOnce(page.frameLocator('iframe[src*="iframe.html"]'))
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('OnRetry')
  await expect(rows.locator('.action-log-parent > .action-value')).toHaveCount(0)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})
