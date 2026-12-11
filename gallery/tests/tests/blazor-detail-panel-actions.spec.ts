import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openDetailPanelActions(page: Page, story: 'asset-details' | 'related-inspection') {
  await page.goto(new URL('/?path=/story/actions-detail-panel--' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const panel = page.frameLocator('iframe[src*="iframe.html"]').getByRole('complementary', {
    name: 'Asset and inspection details',
  })
  await expectStoryMounted(panel)
  await expect(panel).toBeVisible()
  const rows = page.locator('.actions-panel .action-log-line')
  await expect(rows).toHaveCount(0)
  return { panel, rows }
}

async function expectSingleAction(rows: Locator, name: string, payload?: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
  const values = rows.locator('.action-log-parent > .action-value')
  if (payload === undefined) await expect(values).toHaveCount(0)
  else await expect(values).toHaveText([payload])
}

test('Blazor Detail Panel logs the selected facet ID', async ({ page }) => {
  const { panel, rows } = await openDetailPanelActions(page, 'asset-details')
  const facet = panel.getByRole('tab', { name: /^Maintenance/ })

  await expect(facet).toHaveAttribute('aria-selected', 'false')
  await facet.click()
  await expect(facet).toHaveAttribute('aria-selected', 'true')
  await expectSingleAction(rows, 'ActiveFacetIdChanged', '"maintenance"')
})

test('Blazor Detail Panel logs the followed relation', async ({ page }) => {
  const { panel, rows } = await openDetailPanelActions(page, 'asset-details')

  await panel.getByRole('button', { name: 'View quarterly inspection', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Quarterly inspection', exact: true })).toBeVisible()
  await expectSingleAction(
    rows, 'OnFollowRelation', '{Id:"quarterly",Label:"View quarterly inspection",TargetId:"inspection-quarterly"}',
  )
})

test('Blazor Detail Panel logs Back without a payload', async ({ page }) => {
  const { panel, rows } = await openDetailPanelActions(page, 'related-inspection')

  await panel.getByRole('button', { name: 'Back to Pier lift', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Pier lift', exact: true })).toBeVisible()
  await expectSingleAction(rows, 'OnBack')
})

test('Blazor Detail Panel logs the route requested by Open as page', async ({ page }) => {
  const { panel, rows } = await openDetailPanelActions(page, 'related-inspection')

  await panel.getByRole('button', { name: 'Open as page', exact: true }).click()
  await expectSingleAction(rows, 'OnOpenAsPage', '"/inspections/inspection-quarterly"')
})
