import { expect, test } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

test('React Waffle Chart emits the selected work status key once', async ({ page }) => {
  await page.goto(new URL('/?path=/story/platform-waffle-chart--eleven', reactBase).href)
  const actions = page.getByRole('tab', { name: /^Actions/ })
  await actions.click()
  await expect(actions).toHaveText('Actions')

  const frame = page.frameLocator('#storybook-preview-iframe')
  const legend = frame.getByRole('group', { name: 'Select a work status', exact: true })
  const segment = legend.getByRole('button', { name: '3 No work order', exact: true })
  await expect(segment).toHaveAttribute('aria-pressed', 'false')
  await segment.click()
  await expect(segment).toHaveAttribute('aria-pressed', 'true')
  await expect(legend.getByRole('button', { pressed: true })).toHaveCount(1)

  const entries = page.getByRole('tabpanel').getByRole('tree')
    .filter({ has: page.getByText('WaffleChart.onSegmentSelect', { exact: true }) })
  await expect(entries).toHaveCount(1)
  await expect(entries.getByText('"no_work_order"', { exact: true })).toBeVisible()
  await expect(actions).toHaveText('Actions1')
})
