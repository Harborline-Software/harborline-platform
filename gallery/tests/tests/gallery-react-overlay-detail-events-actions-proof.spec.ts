import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })

  async function expectBoolean(name: string, value: boolean, count: number) {
    const entry = calls(name).filter({ has: page.getByText(String(value), { exact: true }) })
    await expect(entry).toHaveCount(1)
    await expect(entry.getByText(String(value), { exact: true })).toBeVisible()
    await expect(tab).toHaveText('Actions' + count)
  }

  async function expectNoArguments(name: string, count: number) {
    const entry = calls(name)
    await expect(entry).toHaveCount(1)
    // For a callback with no arguments, the native inspector shows its action metadata.
    await expect(entry).toContainText('name: "' + name + '"')
    await expect(tab).toHaveText('Actions' + count)
  }

  return { frame, expectBoolean, expectNoArguments }
}

test('React Action Menu emits the argument-free Edit activation once', async ({ page }) => {
  const { frame, expectNoArguments } = await openActions(page, 'platform-action-menu--pointer')
  const trigger = frame.getByRole('button', { name: 'More actions', exact: true })
  const menu = frame.getByRole('menu')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await trigger.click()
  await expect(menu).toBeVisible()
  await menu.getByRole('menuitem', { name: 'Edit', exact: true }).click()
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
  await expectNoArguments('ActionMenuItem.onClick', 1)
})

test('React App Layout reports false then true for the controlled mobile drawer', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-app-layout--drawer-and-controlled-state')
  const drawer = frame.getByRole('dialog', { name: 'Navigation', exact: true })
  const trigger = frame.getByRole('button', { name: 'Navigation', exact: true })
  await expect(drawer.getByRole('link', { name: 'Workspace 1', exact: true })).toBeVisible()
  await drawer.getByRole('button', { name: 'Close Navigation', exact: true }).click()
  await expect(drawer).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectBoolean('AppLayout.onMobileNavOpenChange', false, 1)

  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(drawer.getByRole('link', { name: 'Workspace 1', exact: true })).toBeVisible()
  await expectBoolean('AppLayout.onMobileNavOpenChange', true, 2)
})

test('React Collapsible reports false then true as the disclosure toggles', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-collapsible--defaults')
  const trigger = frame.getByRole('button', { name: 'Application settings', exact: true })
  const content = frame.getByText('Caller-owned panel content remains available when the disclosure is open.', { exact: true })
  await expect(content).toBeVisible()
  await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(content).toBeHidden()
  await expectBoolean('Collapsible.onOpenChange', false, 1)

  await trigger.press('Enter')
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(content).toBeVisible()
  await expectBoolean('Collapsible.onOpenChange', true, 2)
})

test('React Context Menu emits one argument-free selection of the inert Copy item', async ({ page }) => {
  const { frame, expectNoArguments } = await openActions(page, 'platform-context-menu--keyboard-and-focus')
  const trigger = frame.locator('[data-context-trigger]')
  const menu = frame.getByRole('menu', { name: 'Inspection actions', exact: true })
  await expect(trigger.getByText('Inspection 42', { exact: true })).toBeVisible()
  await trigger.press('Shift+F10')
  const copy = menu.getByRole('menuitem', { name: 'Copy inspection', exact: true })
  await expect(copy).toBeFocused()
  await copy.press('Enter')
  await expect(menu).toBeHidden()
  await expect(trigger).toBeFocused()
  await expectNoArguments('ContextMenuItem.onSelect', 1)
})

test('React Detail Panel emits one false open-change request from the docked Close control', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-detail-panel--docked-detail-panel')
  const panel = frame.getByRole('complementary', { name: 'Elevator 2', exact: true })
  await expect(panel.getByRole('heading', { name: 'Elevator 2', exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(panel).toBeHidden()
  await expectBoolean('DetailPanel.onOpenChange', false, 1)
})

test('React Dialog emits one false close request and updates the controlled fixture', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-dialog--dismissal-and-focus-lifecycle')
  const dialog = frame.getByRole('dialog', { name: 'Edit structure placement', exact: true })
  await expect(dialog.getByRole('textbox', { name: 'Blueprint grid reference', exact: true })).toHaveValue('C-14')
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(frame.getByText('Open-change requests: 1', { exact: true })).toBeVisible()
  await expect(frame.getByRole('button', { name: 'Open structure dialog', exact: true })).toBeVisible()
  await expectBoolean('Dialog.onOpenChange', false, 1)
})

test('React Popover reports false for Close and true for activating its trigger', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-popover--dismissal')
  const trigger = frame.getByRole('button', { name: 'Open details', exact: true })
  const dialog = frame.getByRole('dialog', { name: 'Invoice details', exact: true })
  await expect(dialog.getByText('Due in thirty days', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectBoolean('Popover.onOpenChange', false, 1)

  await trigger.click()
  await expect(dialog).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expectBoolean('Popover.onOpenChange', true, 2)
})

test('React Popover reports the argument-free outside interaction and one false open-change request', async ({ page }) => {
  const { frame, expectBoolean, expectNoArguments } = await openActions(page, 'platform-popover--dismissal')
  const dialog = frame.getByRole('dialog', { name: 'Invoice details', exact: true })
  await expect(dialog).toBeVisible()
  await frame.getByRole('heading', { name: 'Dismissal and focus', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(frame.getByRole('button', { name: 'Open details', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await expectNoArguments('PopoverContent.onInteractOutside', 2)
  await expectBoolean('Popover.onOpenChange', false, 2)
})

test('React Sheet reports false for Close and true for reopening the filters', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-sheet--dismissal')
  const dialog = frame.getByRole('dialog', { name: 'Search filters', exact: true })
  const trigger = frame.getByRole('button', { name: 'Open filters', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'Close filters', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expectBoolean('Sheet.onOpenChange', false, 1)

  await trigger.click()
  await expect(dialog.getByText('Inspection state and location.', { exact: true })).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expectBoolean('Sheet.onOpenChange', true, 2)
})

test('React Tooltip reports false for Escape and true on the next trigger hover', async ({ page }) => {
  const { frame, expectBoolean } = await openActions(page, 'platform-tooltip--interaction')
  const tooltip = frame.getByRole('tooltip')
  const trigger = frame.getByRole('button', { name: 'Details', exact: true })
  await expect(tooltip).toHaveText('View structure details')
  // Put keyboard input in the preview without first focusing the tooltip trigger.
  await frame.getByRole('heading', { name: 'Focus and dismissal', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(tooltip).toBeHidden()
  await expectBoolean('Tooltip.onOpenChange', false, 1)

  await trigger.hover()
  await expect(tooltip).toHaveText('View structure details')
  await expect(trigger).toHaveAccessibleDescription('View structure details')
  await expectBoolean('Tooltip.onOpenChange', true, 2)
})
