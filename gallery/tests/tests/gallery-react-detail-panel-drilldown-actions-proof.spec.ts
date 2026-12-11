import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openDrilldown(page: Page) {
  await page.goto(new URL('/?path=/story/actions-detail-panel--drilldown', reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = frame.getByRole('complementary', { name: 'Training record details', exact: true })
  await expect(panel.getByRole('heading', { name: 'Training lift', exact: true })).toBeVisible()
  const calls = (name: string) => page.getByRole('tabpanel').getByRole('tree')
    .filter({ has: page.getByText(name, { exact: true }) })

  async function followInspection(count: number) {
    await panel.getByRole('button', { name: 'Related training inspection', exact: true }).click()
    await expect(panel.getByRole('heading', { name: 'Training inspection', exact: true })).toBeVisible()
    await expect(panel.getByRole('tabpanel')).toHaveText('Training checklist complete.')
    await expect(panel.getByRole('button', { name: 'Related training inspection', exact: true })).toHaveCount(0)

    const relation = calls('DetailPanel.onFollowRelation').locator(':scope > [role="treeitem"]')
    await expect(relation).toHaveCount(1)
    if (await relation.getAttribute('aria-expanded') !== 'true') await relation.locator(':scope > div').click()
    await expect(relation).toHaveAttribute('aria-expanded', 'true')
    const fields = relation.locator(':scope > [role="group"] > [role="treeitem"]')
    await expect(fields).toHaveCount(3)
    await expect(fields.getByText('id: "inspection"', { exact: true })).toBeVisible()
    await expect(fields.getByText('label: "Related training inspection"', { exact: true })).toBeVisible()
    await expect(fields.getByText('targetId: "fixture-inspection"', { exact: true })).toBeVisible()
    await expect(tab).toHaveText('Actions' + count)
  }

  return { frame, panel, tab, calls, followInspection }
}

test('React DetailPanel forwards facet, relation and Back through the existing component controls', async ({ page }) => {
  const { panel, tab, calls, followInspection } = await openDrilldown(page)
  const details = panel.getByRole('tab').and(panel.locator('[data-facet-id=details]'))
  const attachments = panel.getByRole('tab').and(panel.locator('[data-facet-id=attachments]'))
  await expect(details).toHaveAttribute('aria-selected', 'true')
  await details.press('ArrowRight')
  await expect(attachments).toBeFocused()
  await expect(attachments).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByRole('tabpanel')).toHaveText('Lift maintenance checklist')
  const facet = calls('DetailPanel.onFacetChange')
  await expect(facet).toHaveCount(1)
  await expect(facet.getByText('"attachments"', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')

  await followInspection(2)
  await panel.getByRole('button', { name: 'Back to Training lift', exact: true }).click()
  await expect(panel.getByRole('heading', { name: 'Training lift', exact: true })).toBeVisible()
  await expect(attachments).toHaveAttribute('aria-selected', 'true')
  await expect(panel.getByRole('tabpanel')).toHaveText('Lift maintenance checklist')
  const back = calls('DetailPanel.onBack')
  await expect(back).toHaveCount(1)
  // Without arguments the native inspector renders action metadata.
  await expect(back).toContainText('name: "DetailPanel.onBack"')
  await expect(tab).toHaveText('Actions3')
})

test('React DetailPanel forwards the pushed route through Open as page', async ({ page }) => {
  const { frame, panel, tab, calls, followInspection } = await openDrilldown(page)
  await expect(frame.getByRole('status')).toHaveCount(0)
  await expect(panel.getByRole('button', { name: 'Open as page', exact: true })).toHaveCount(0)
  await followInspection(1)

  await panel.getByRole('button', { name: 'Open as page', exact: true }).click()
  await expect(frame.getByRole('status')).toHaveText('Requested page: /gallery-fixtures/inspections/fixture-inspection')
  const promotion = calls('DetailPanel.onOpenAsPage')
  await expect(promotion).toHaveCount(1)
  await expect(promotion.getByText('"/gallery-fixtures/inspections/fixture-inspection"', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions2')
})
