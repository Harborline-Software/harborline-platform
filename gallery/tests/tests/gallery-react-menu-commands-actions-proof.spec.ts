import { expect, test, type Page } from '@playwright/test'

const base = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, base).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const entry = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  async function expectNoArgs(name: string) {
    await expect(entry(name)).toHaveCount(1)
    await expect(entry(name)).toContainText('name: "' + name + '"')
  }
  return { tab, frame, entry, expectNoArgs }
}

test('React Data Export requests CSV once and closes the format menu', async ({ page }) => {
  const { tab, frame, entry } = await openActions(page, 'platform-data-export-button--formats')
  const trigger = frame.getByRole('button', { name: 'Export data', exact: true })
  await trigger.click()
  await frame.getByRole('menuitem').and(frame.locator('[data-format="csv"]')).click()
  await expect(entry('DataExportButton.onExport')).toHaveText(/^DataExportButton\.onExport\s*:\s*"csv"$/)
  await expect(frame.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(tab).toHaveText('Actions1')
})

test('React Spotlight emits the controlled query then closes on Escape', async ({ page }) => {
  const { tab, frame, entry } = await openActions(page, 'platform-spotlight--interaction')
  const dialog = frame.getByRole('dialog', { name: 'Search structures', exact: true })
  const query = dialog.getByRole('combobox', { name: 'Type to search', exact: true })
  await query.fill('north')
  await expect(query).toHaveValue('north')
  await expect(entry('Spotlight.onQueryChange')).toHaveText(/^Spotlight\.onQueryChange\s*:\s*"north"$/)
  await expect(tab).toHaveText('Actions1')

  await query.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(entry('Spotlight.onOpenChange')).toHaveText(/^Spotlight\.onOpenChange\s*:\s*false$/)
  await expect(tab).toHaveText('Actions2')
})

for (const label of ['North Pier', 'Create structure']) {
  test('React Spotlight selects ' + label + ' once and stays open', async ({ page }) => {
    const { tab, frame, expectNoArgs } = await openActions(page, 'platform-spotlight--interaction')
    const dialog = frame.getByRole('dialog', { name: 'Search structures', exact: true })
    await dialog.getByRole('option').filter({ hasText: label }).click()
    await expectNoArgs('SpotlightItem.onSelect')
    await expect(dialog).toBeVisible()
    await expect(tab).toHaveText('Actions1')
  })
}

test('React ToastAction invokes Retry once while retaining the toast', async ({ page }) => {
  const { tab, frame, expectNoArgs } = await openActions(page, 'platform-toaster--action-and-tracked-operation')
  const message = frame.getByText('Blueprint placement needs review', { exact: true })
  await expect(message).toBeVisible()
  await frame.getByRole('button', { name: 'Retry', exact: true }).click()
  await expectNoArgs('ToastAction.onActivate')
  await expect(message).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

test('React User Menu opens, invokes Pin navigation and emits the inert sign-out intent', async ({ page }) => {
  const { tab, frame, entry, expectNoArgs } = await openActions(page, 'platform-user-menu--simple-menu-and-selection')
  const trigger = frame.getByRole('button', { name: 'Account for Ada Lovelace', exact: true })
  const menu = frame.getByRole('menu', { name: 'Account', exact: true })
  const openChange = entry('UserMenu.onOpenChange')
  await trigger.click()
  await expect(menu).toBeVisible()
  await expect(openChange).toHaveText(/^UserMenu\.onOpenChange\s*:\s*true$/)
  await expect(tab).toHaveText('Actions1')

  await menu.getByRole('menuitem', { name: 'Pin navigation', exact: true }).click()
  await expectNoArgs('UserMenuItem.onActivate')
  await expect(menu).toBeVisible()
  await expect(tab).toHaveText('Actions2')

  await menu.getByRole('menuitem', { name: 'Sign out', exact: true }).click()
  await expectNoArgs('UserMenu.onSignOut')
  await expect(openChange).toHaveText([
    /^UserMenu\.onOpenChange\s*:\s*true$/,
    /^UserMenu\.onOpenChange\s*:\s*false$/,
  ])
  await expect(menu).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(tab).toHaveText('Actions4')
})
