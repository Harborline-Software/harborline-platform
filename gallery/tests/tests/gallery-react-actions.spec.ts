import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { tab, calls, frame: page.frameLocator('#storybook-preview-iframe') }
}

test('React Guarded Control observes Escape recovery without committing', async ({ page }) => {
  const { tab, calls, frame } = await openActions(page, 'platform-guarded-control--keyboard-focus-and-recovery')
  const button = frame.getByRole('button', { name: 'Sign and save package', exact: true })
  const observed = calls('GuardedControl.observe')
  await button.press('Enter')
  await expect(button).toHaveAttribute('data-guard-state', 'armed')
  await expect(observed.filter({ hasText: 'type: "transition"' }).filter({ hasText: 'previous: "covered"' })
    .filter({ hasText: 'next: "armed"' })).toHaveCount(1)
  await expect(tab).toHaveText('Actions1')

  await button.press('Escape')
  await expect(button).toHaveAttribute('data-guard-state', 'covered')
  await expect(observed.filter({ hasText: 'type: "transition"' }).filter({ hasText: 'previous: "armed"' })
    .filter({ hasText: 'next: "covered"' })).toHaveCount(1)
  await expect(observed.filter({ hasText: 'type: "recovered"' }).filter({ hasText: 'reason: "escape"' })).toHaveCount(1)
  await expect(tab).toHaveText('Actions3')
  await expect(calls('GuardedControl.onCommit')).toHaveCount(0)
  await expect(frame.locator('output.hl-gallery-activation')).toHaveText('Commit requests: 0')
})

test('React Select Field passes the query to the trailing action and retains the selected value', async ({ page }) => {
  const { tab, calls, frame } = await openActions(page, 'platform-select-field--searchable-single-selection')
  const input = frame.getByRole('combobox', { name: 'Structure status' })
  await expect(input).toHaveValue('Active')
  await input.fill('Review hold')
  await frame.getByRole('option', { name: 'Request status "Review hold"', exact: true }).click()
  const invoke = calls('SelectField.trailingAction.invoke')
  await expect(invoke).toHaveCount(1)
  await expect(invoke.getByText('"Review hold"', { exact: true })).toBeVisible()
  const open = calls('SelectField.onOpenChange')
  await expect(open.getByText('true', { exact: true })).toBeVisible()
  await expect(open.getByText('false', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions3')
  await expect(calls('SelectField.onValueChange')).toHaveCount(0)
  await expect(input).toHaveValue('Active')
})

test('React Switch calls the Boolean fallback alone once per toggle', async ({ page }) => {
  const { tab, calls, frame } = await openActions(page, 'platform-switch--sizes-and-touch-target')
  const toggle = frame.locator('#inspection-alerts-md')
  await expect(toggle).toHaveRole('switch')
  await expect(toggle).toHaveAccessibleName('Inspection alerts')
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  const fallback = calls('Switch.onChange')
  await expect(fallback.getByText('false', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(fallback.getByText('true', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions2')
  await expect(calls('Switch.onCheckedChange')).toHaveCount(0)
})

test('React Layers Rail selects one outline node by public ID', async ({ page }) => {
  const { tab, calls, frame } = await openActions(page, 'platform-layers-rail--outline-keyboard-and-focus')
  const node = frame.getByRole('treeitem', { name: 'Photo pose', exact: true })
  await expect(node).toHaveAttribute('aria-selected', 'false')
  await node.press('Enter')
  await expect(node).toHaveAttribute('aria-selected', 'true')
  await expect(calls('LayersRail.model.select').getByText('"pose"', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

for (const [button, callback] of [
  ['Show Rules lens on the canvas', 'LayersRail.layers.setActive'],
  ['Toggle Rules lens', 'LayersRail.layers.toggleEnabled'],
] as const) {
  test('React Layers Rail logs ' + callback + ' with the lens ID', async ({ page }) => {
    const { tab, calls, frame } = await openActions(page, 'platform-layers-rail--lens-states-and-shortcuts')
    const lens = frame.getByRole('button', { name: button, exact: true })
    await expect(lens).toHaveAttribute('aria-pressed', 'false')
    await lens.click()
    await expect(lens).toHaveAttribute('aria-pressed', 'true')
    await expect(calls(callback).getByText('"rules"', { exact: true })).toBeVisible()
    await expect(tab).toHaveText('Actions1')
  })
}
