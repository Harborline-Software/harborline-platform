import { expect, test } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

test('React View Runtime logs the declared review action once', async ({ page }) => {
  const story = '/?path=/story/platform-view-runtime--grid-definition-with-review-action'
  await page.goto(new URL(story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')

  const frame = page.frameLocator('#storybook-preview-iframe')
  const toolbar = frame.getByRole('group', { name: 'View results', exact: true })
  const review = toolbar.getByRole('button', { name: 'Request asset review', exact: true })
  const grid = frame.getByRole('grid', { name: 'View results', exact: true })
  const panel = page.getByRole('tabpanel')
  const entries = panel.getByRole('tree').filter({ has: page.getByText('ViewRuntime.onAction', { exact: true }) })

  await expect(grid.getByRole('gridcell', { name: 'Pier', exact: true })).toBeVisible()
  await expect(entries).toHaveCount(0)
  await review.click()

  await expect(entries).toHaveCount(1)
  await expect(entries.getByText('"request-asset-review"', { exact: true })).toHaveCount(1)
  await expect(tab).toHaveText('Actions1')
  await expect(grid.getByRole('gridcell', { name: 'Pier', exact: true })).toBeVisible()
})
