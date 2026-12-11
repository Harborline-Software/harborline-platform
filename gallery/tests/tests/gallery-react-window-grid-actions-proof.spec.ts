import { expect, test, type Locator, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { frame, tab, calls }
}

// Scope properties to their immediate inspector parent, including nested objects.
async function properties(node: Locator) {
  await expect(node).toHaveCount(1)
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  await expect(node).toHaveAttribute('aria-expanded', 'true')
  return node.locator(':scope > [role="group"] > [role="treeitem"]')
}

function inspectorRoot(tree: Locator) {
  return tree.locator(':scope > [role="treeitem"]')
}

async function openWindow(page: Page, story: 'geometry' | 'states') {
  const actions = await openActions(page, 'platform-window--' + story)
  const dialog = actions.frame.getByRole('dialog', { name: 'Structure inspection', exact: true })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute('data-window-state', 'default')
  await expect(actions.tab).toHaveText('Actions')
  return { ...actions, dialog }
}

test('React Window emits one onMove with the keyboard position', async ({ page }) => {
  const { dialog, calls, tab } = await openWindow(page, 'geometry')
  await expect(dialog).toHaveCSS('top', '120px')
  await expect(dialog).toHaveCSS('left', '120px')
  await dialog.getByRole('group', { name: 'Move window', exact: true }).press('ArrowRight')
  await expect(dialog).toHaveCSS('top', '120px')
  await expect(dialog).toHaveCSS('left', '130px')

  const fields = await properties(inspectorRoot(calls('Window.onMove')))
  await expect(fields).toHaveCount(2)
  await expect(fields.getByText('top: 120', { exact: true })).toBeVisible()
  await expect(fields.getByText('left: 130', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

test('React Window emits one onResize with the keyboard size', async ({ page }) => {
  const { dialog, calls, tab } = await openWindow(page, 'geometry')
  await expect(dialog).toHaveCSS('width', '440px')
  await expect(dialog).toHaveCSS('height', '280px')
  const handle = dialog.getByRole('separator', { name: 'Resize width from right edge', exact: true })
  await handle.press('ArrowRight')
  await expect(handle).toHaveAttribute('aria-valuenow', '450')
  await expect(dialog).toHaveCSS('width', '450px')
  await expect(dialog).toHaveCSS('height', '280px')

  const fields = await properties(inspectorRoot(calls('Window.onResize')))
  await expect(fields).toHaveCount(2)
  await expect(fields.getByText('width: 450', { exact: true })).toBeVisible()
  await expect(fields.getByText('height: 280', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

test('React Window emits one onStateChange when minimized', async ({ page }) => {
  const { dialog, calls, tab } = await openWindow(page, 'states')
  const body = dialog.getByRole('button', { name: 'Start capture', exact: true })
  await expect(body).toBeVisible()
  await dialog.getByRole('button', { name: 'Minimize', exact: true }).click()
  await expect(dialog).toHaveAttribute('data-window-state', 'minimized')
  await expect(body).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Restore', exact: true })).toBeVisible()

  const call = calls('Window.onStateChange')
  await expect(call).toHaveCount(1)
  await expect(call.getByText('"minimized"', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

test('React Window emits one onClose when Escape dismisses the window', async ({ page }) => {
  const { dialog, frame, calls, tab } = await openWindow(page, 'states')
  await dialog.getByRole('group', { name: 'Move window', exact: true }).press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(frame.getByRole('button', { name: 'Restore window', exact: true })).toBeVisible()

  const call = calls('Window.onClose')
  await expect(call).toHaveCount(1)
  // The no-argument action shows its metadata instead of an argument in the inspector.
  await expect(call).toContainText('name: "Window.onClose"')
  await expect(tab).toHaveText('Actions1')
})

test('React Data Grid emits one onListStateChange for the clicked fixture row', async ({ page }) => {
  const { frame, tab, calls } = await openActions(page, 'platform-data-grid--complete-replacement')
  const grid = frame.getByRole('grid', { name: 'Asset inventory', exact: true })
  await expect(grid.getByRole('columnheader')).toHaveText(['Structure', 'Area', 'Inspection'])
  const cell = grid.getByRole('gridcell', { name: 'INS-0002', exact: true })
  const row = cell.locator('..')
  await expect(cell).toBeInViewport()
  await expect(row).toHaveAttribute('aria-selected', 'false')

  const changes = calls('DataGrid.onListStateChange')
  // The grid reports measured column widths on mount. Count selection separately.
  await expect(changes.filter({ hasText: /selectedRowId:\s*null/ }).first()).toBeVisible()
  await expect(changes).toHaveCount(1)
  await expect(tab).toHaveText('Actions1')
  const chosen = changes.filter({ hasText: /selectedRowId:\s*"asset-0-2"/ })
  await expect(chosen).toHaveCount(0)
  await cell.click()
  await expect(row).toHaveAttribute('aria-selected', 'true')
  await expect(grid.getByRole('row', { selected: true })).toHaveCount(1)

  const fields = await properties(inspectorRoot(chosen))
  await expect(fields).toHaveCount(3)
  await expect(fields.getByText('selectedRowId: "asset-0-2"', { exact: true })).toBeVisible()
  await expect(fields.getByText('scrollTop: 0', { exact: true })).toBeVisible()
  const widths = await properties(fields.and(page.getByRole('treeitem', { name: /^\s*(?:[▶▼]\s*)?columnWidths:\s*Object\s*$/ })))
  const equalShare = (await grid.evaluate(element => element.clientWidth)) / 3
  await expect(widths).toHaveCount(3)
  for (const column of ['structure', 'area', 'inspection']) {
    await expect(widths.getByText(column + ': ' + equalShare, { exact: true })).toBeVisible()
  }
  // One mount measurement plus one selection, with no additional action recorded.
  await expect(chosen).toHaveCount(1)
  await expect(changes).toHaveCount(2)
  await expect(tab).toHaveText('Actions2')
})
