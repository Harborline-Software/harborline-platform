import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { frame, tab, calls }
}

test('React useNavCollapsed emits one requested Boolean per toggle and updates controlled navigation', async ({ page }) => {
  const { frame, tab, calls } = await openStory(page, 'platform-usenavcollapsed--controlled-navigation')
  const navigation = frame.getByRole('navigation', { name: 'Inspection navigation' })
  const changes = calls('useNavCollapsed.onCollapsedChange')
  await expect(navigation).toBeVisible()
  await frame.getByRole('button', { name: 'Collapse navigation' }).click()
  await expect(navigation).toBeHidden()
  await expect(changes.getByText('true', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')

  await frame.getByRole('button', { name: 'Expand navigation' }).click()
  await expect(navigation).toBeVisible()
  await expect(changes.getByText('false', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions2')
})

test('React useOutsideClick dismisses filters once when the user clicks the search field', async ({ page }) => {
  const { frame, tab, calls } = await openStory(page, 'platform-useoutsideclick--dismiss-filters')
  const toggle = frame.getByRole('button', { name: 'Inspection filters' })
  const filter = frame.getByRole('checkbox', { name: 'Open inspections only' })
  await toggle.click()
  await filter.check()
  await expect(filter).toBeChecked()
  await expect(tab).toHaveText('Actions')

  const search = frame.getByRole('searchbox', { name: 'Search inspections' })
  await search.click()
  await expect(search).toBeFocused()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(filter).toBeHidden()
  const outside = calls('useOutsideClick.onOutside')
  await expect(outside).toHaveCount(1)
  await expect(outside.getByText('"mousedown"', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})
