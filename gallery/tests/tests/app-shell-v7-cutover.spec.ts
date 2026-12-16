import { expect, test, type Page, type Locator } from '@playwright/test'
import { expectStoryMounted, readStoryIndex } from './navigation-resilience.ts'

async function property(node: Locator, key: string) {
  await expect(node).toHaveCount(1)
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  await expect(node).toHaveAttribute('aria-expanded', 'true')
  const ownName = node.page().locator(':scope > div > span:last-child > span:first-child')
    .and(node.page().getByText(key, { exact: true }))
  return node.locator(':scope > [role="group"] > [role="treeitem"]').filter({ has: ownName })
}

for (const host of ['react', 'blazor'] as const) {
  const base = host === 'react'
    ? process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'
    : process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

  async function open(page: Page, name = 'Operations shell structure') {
    await page.setViewportSize({ width: 2200, height: 1200 })
    const index = await readStoryIndex(page, host, base)
    const entries = Object.values(index.entries).filter(entry => entry.type === 'story')
    expect(entries.filter(entry => /App Shell.*Rev6|App Shell.*V6/i.test(entry.title))).toEqual([])
    const matches = entries.filter(entry => entry.title === 'Platform/App Shell' && entry.name === name)
    expect(matches).toHaveLength(1)
    await page.goto(new URL('/?path=/story/' + matches[0].id, base).href)
    const tab = host === 'react' ? page.getByRole('tab', { name: /^Actions/ }) : page.getByText('Action', { exact: true })
    await tab.click()
    const frame = page.frameLocator(host === 'react' ? '#storybook-preview-iframe' : 'iframe[src*="iframe.html"]')
    const shell = frame.locator('[data-shell-id="operations"]')
    await expectStoryMounted(shell.getByRole('heading', { name: 'Operations', exact: true }))
    await expect(shell).toHaveAttribute('data-revision', '7')
    return { frame, shell, tab }
  }

  async function oneAction(page: Page, reactName: string, blazorName: string, payload?: string) {
    if (host === 'react') {
      const panel = page.getByRole('tabpanel')
      const tree = panel.getByRole('tree').filter({ has: page.getByText(reactName, { exact: true }) })
      await expect(tree).toHaveCount(1)
      if (payload !== undefined) await expect(tree.getByText(payload, { exact: true }).first()).toBeVisible()
      // The repeat badge is outside the inspector; numeric argument values are inside it.
      await expect(tree.locator('../..').getByText(/^\d+$/).and(page.locator(':not([role="tree"] *)'))).toHaveCount(0)
      await expect(page.getByRole('tab', { name: /^Actions/ })).toHaveText('Actions1')
      await test.info().attach(reactName, { body: await tree.innerText(), contentType: 'text/plain' })
      return tree
    } else {
      const rows = page.locator('.actions-panel .action-log-line')
      await expect(rows).toHaveCount(1)
      await expect(rows.locator('.action-name')).toHaveText(blazorName)
      if (payload !== undefined) await expect(rows.locator('.action-value').first()).toHaveText(payload)
      await expect(rows.locator('.action-repeat')).toHaveCount(0)
      await test.info().attach(blazorName, { body: await rows.innerText(), contentType: 'text/plain' })
      return rows
    }
  }

  test(`${host} canonical App Shell owns Main and the eight panes`, async ({ page }) => {
    const { shell } = await open(page)
    await expect(shell.getByRole('main')).toHaveCount(1)
    await expect(shell.locator('[data-pane]')).toHaveCount(8)
    expect(await shell.locator('[data-pane]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-pane'))))
      .toEqual(['navigation', 'banner', 'infobar', 'start-sidebar', 'main', 'end-sidebar', 'end-panel', 'bottom-panel'])
    await expect(shell).toHaveAttribute('data-frame', 'desktop')
    await expect(shell.locator('[data-end-dock-panel]')).toHaveCount(2)
    await test.info().attach(host + '-frame', { body: await shell.screenshot(), contentType: 'image/png' })
  })

  for (const input of ['pointer', 'keyboard'] as const) {
    test(`${host} canonical workspace navigation reports one callback by ${input}`, async ({ page }) => {
      const { shell } = await open(page)
      const planning = shell.getByRole('button', { name: 'Planning', exact: true })
      if (input === 'pointer') await planning.click()
      else await planning.press('Enter')
      await expect(shell.getByRole('main').getByRole('heading')).toHaveText('Planning')
      await oneAction(page, 'AppShell.onSelectWorkspace', 'OnSelectWorkspace', '"planning"')
    })
  }

  test(`${host} canonical End panel closes once and preserves the other draft`, async ({ page }) => {
    const { shell } = await open(page)
    const notes = shell.getByRole('textbox', { name: 'Notes draft', exact: true })
    await notes.fill('Retain this draft')
    await shell.getByRole('button', { name: 'Close Inspector', exact: true }).press('Enter')
    await expect(shell.locator('[data-end-dock-panel]')).toHaveCount(1)
    await expect(notes).toHaveValue('Retain this draft')
    await oneAction(page, 'AppShell.onCloseEndPanel', 'OnCloseEndPanel', '"inspector"')
  })

  test(`${host} canonical pane resizes by keyboard and pointer`, async ({ page }) => {
    const { shell } = await open(page)
    const splitter = shell.getByRole('separator', { name: 'Resize the start sidebar', exact: true })
    await expect(splitter).toHaveAttribute('aria-valuenow', '260')
    await splitter.press('ArrowRight')
    await expect(splitter).toHaveAttribute('aria-valuenow', '276')
    const resized = await oneAction(page, 'AppShell.onPaneResize', 'OnPaneResize')
    if (host === 'react') {
      const root = resized.getByRole('treeitem').first()
      await expect(await property(root, '0')).toHaveText('0: "start-sidebar"')
      await expect(await property(root, '1')).toHaveText('1: 276')
    } else {
      await expect(resized.locator('.action-value').first()).toHaveText('{Pane:1,Size:276}')
    }
    const box = await splitter.boundingBox()
    if (!box) throw new Error('Mounted splitter has no geometry')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + 32, box.y + box.height / 2)
    await page.mouse.up()
    await expect(splitter).toHaveAttribute('aria-valuenow', '308')
    const pane = await shell.locator('[data-pane="start-sidebar"]').boundingBox()
    expect(pane?.width).toBeCloseTo(308, 0)
  })

  test(`${host} canonical rail folds with one public callback`, async ({ page }) => {
    const { shell } = await open(page)
    await shell.getByRole('separator', { name: 'Resize the rail', exact: true }).press('Home')
    await expect(shell).toHaveAttribute('data-rail-labels', 'false')
    await oneAction(page, 'AppShell.onRailLabelsChange', 'RailLabelsChanged', 'false')
  })

  test(`${host} canonical shell shortcut toggles the End dock once`, async ({ page }) => {
    const { shell } = await open(page)
    await shell.getByRole('button', { name: 'Planning', exact: true }).press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Alt+b`)
    await expect(shell.locator('[data-end-dock-panel]')).toHaveCount(0)
    await oneAction(page, 'AppShell.onToggleEndDock', 'OnToggleEndDock')
    await shell.getByRole('button', { name: 'Open tools', exact: true }).click()
    await expect(shell.locator('[data-end-dock-panel]')).toHaveCount(2)
  })

  test(`${host} canonical shell reports Escape once`, async ({ page }) => {
    const { shell } = await open(page)
    await shell.getByRole('button', { name: 'Planning', exact: true }).press('Escape')
    await expect(shell.getByRole('status')).toHaveText('Escape requested')
    const escaped = await oneAction(page, 'AppShell.onEscape', 'OnEscape')
    if (host === 'react') await expect(await property(escaped.getByRole('treeitem').first(), 'key')).toHaveText('key: "Escape"')
    else await expect(escaped.locator('.action-value').first()).toContainText('Key:"Escape"')
  })

  test(`${host} canonical narrow frame opens and closes the responsive sidebar`, async ({ page }) => {
    const { shell } = await open(page, 'Narrow shell')
    await expect(shell).toHaveAttribute('data-frame', 'phone')
    await expect(shell.getByRole('main')).toHaveCount(1)
    const trigger = shell.getByRole('button', { name: 'Start sidebar', exact: true })
    await trigger.press('Enter')
    const sidebar = shell.getByRole('dialog', { name: 'Start sidebar', exact: true })
    await expect(sidebar).toBeVisible()
    await sidebar.getByRole('button', { name: 'Work orders', exact: true }).press('Escape')
    await expect(sidebar).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(shell.getByRole('main')).toHaveCount(1)
  })
}
