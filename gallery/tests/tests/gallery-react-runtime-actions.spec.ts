import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  async function expectOneCall(name: string) {
    const call = panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
    await expect(call).toHaveCount(1)
    // For a call without arguments Storybook displays its action metadata in the inspector.
    await expect(call).toContainText('name: "' + name + '"')
    await expect(tab).toHaveText('Actions1')
  }
  return { frame, expectOneCall }
}

test('React Layout Runtime hands one submit request to the host', async ({ page }) => {
  const { frame, expectOneCall } = await openStory(page, 'platform-layout-runtime--submit-enabled-screen')
  const requests = frame.getByLabel('Submit requests', { exact: true })
  await expect(requests).toHaveText('0')
  await frame.getByRole('button', { name: 'Submit', exact: true }).click()
  await expect(requests).toHaveText('1')
  await expectOneCall('LayoutRuntime.onSubmit')
})

test('React Layers Rail clears the active lens and restores focus', async ({ page }) => {
  const { frame, expectOneCall } = await openStory(page, 'platform-layers-rail--lens-states-and-shortcuts')
  const lens = frame.getByRole('button', { name: 'Show Layout lens on the canvas', exact: true })
  await expect(lens).toHaveAttribute('aria-pressed', 'true')
  await frame.getByRole('button', { name: 'Exit lens (back to Layout)', exact: true }).click()
  await expect(lens).toHaveAttribute('aria-pressed', 'false')
  await expect(lens).toBeFocused()
  await expectOneCall('LayersRail.layers.clearActive')
})

test('React Toaster activates its default dismiss action on an existing notification', async ({ page }) => {
  const { frame, expectOneCall } = await openStory(page, 'platform-toaster--default-dismiss-action')
  const message = frame.getByText('Unable to save changes', { exact: true })
  await expect(message).toBeVisible()
  await frame.getByRole('button', { name: 'Dismiss all notifications', exact: true }).click()
  await expect(message).toHaveCount(0)
  await expectOneCall('Toaster.defaults.action.onActivate')
})
