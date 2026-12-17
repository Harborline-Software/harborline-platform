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
    const home = name === 'Home shell'
    const shell = frame.locator(home ? '[data-shell-id="home"]' : '[data-shell-id="operations"]')
    await expectStoryMounted(shell.getByRole('heading', { name: home ? 'Home' : 'Operations', exact: true }))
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

  test(`${host} ordinary Home matches the 236px rail and 56px banner with matching pane states`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 })
    const index = await readStoryIndex(page, host, base)
    const matches = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/App Shell' && entry.name === 'Home shell')
    expect(matches).toHaveLength(1)
    await page.goto(new URL('/iframe.html?id=' + matches[0].id + '&viewMode=story', base).href)
    const shell = page.locator('[data-shell-id="home"]')
    await expectStoryMounted(shell.getByRole('heading', { name: 'Home', exact: true }))
    await expect(shell).toHaveAttribute('data-revision', '7')
    await expect(shell.getByRole('main')).toHaveCount(1)
    await expect(shell.getByRole('button', { name: 'Home', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(shell.locator('[data-pane]')).toHaveCount(3)
    expect((await shell.locator('[data-pane="navigation"]').boundingBox())!.width).toBe(236)
    expect((await shell.locator('[data-pane="banner"]').boundingBox())!.height).toBe(56)
    for (const label of ['Navigation', 'Create', 'Inspector', 'Bottom panel', 'End panel']) await expect(shell.getByRole('button', { name: label, exact: true })).toBeVisible()
    // Literal paths copied from the independently authored Platform gallery fixtures.
    for (const label of ['Assets', 'People', 'Vendor list']) {
      const icon = shell.getByRole('button', { name: label, exact: true }).locator('svg');
      await expect(icon).toBeVisible()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
      await expect(icon.locator('path').first()).toHaveAttribute('d', label === 'Assets'
        ? 'M21 8 12 3 3 8v8l9 5 9-5z'
        : 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7')
    }
    await expect(shell.getByRole('region', { name: 'Pinned', exact: true }).locator('svg')).toBeVisible()
    // Mask only sample body content for comparison, after measuring the real mounted layout.
    const capture = async (state: string) => {
      const metrics = await shell.locator('[data-pane]').evaluateAll(nodes => nodes.map(node => ({ pane: node.getAttribute('data-pane'), rect: node.getBoundingClientRect().toJSON() })))
      await test.info().attach(host + '-' + state + '-metrics', { body: JSON.stringify({ viewport: { width: 1440, height: 960 }, metrics }), contentType: 'application/json' })
      const image = await shell.screenshot({ style: '[data-pane="main"] > *,.hl-app-shell__end-dock-body > *,[data-pane="bottom-panel"] > * {visibility:hidden!important}' })
      await test.info().attach(host + '-light-' + state, { body: image, contentType: 'image/png' })
    }
    await capture('closed')
    await shell.getByRole('button', { name: 'End panel', exact: true }).click()
    // DES-0008 prototype and owner measurement: y56–99 header, 32px quiet close at x1414.
    const heading = shell.locator('.hl-app-shell__end-dock-heading')
    const close = shell.getByRole('button', { name: 'Close Notes', exact: true })
    const headerBox = (await heading.boundingBox())!
    const closeBox = (await close.boundingBox())!
    expect(headerBox.y).toBe(56)
    expect(headerBox.height).toBe(43)
    expect(closeBox.width).toBe(32)
    expect(closeBox.height).toBe(32)
    expect(closeBox.x + closeBox.width / 2).toBe(1414)
    await expect(heading.getByRole('heading', { name: 'Notes', exact: true })).toHaveCSS('font-weight', '500')
    await expect(heading).toHaveCSS('border-bottom-width', '1px')
    for (let step = 0; step < 12 && !(await close.evaluate(node => node === document.activeElement)); step++) await page.keyboard.press('Tab')
    await expect(close).toBeFocused()
    await expect(close).toHaveCSS('outline-style', 'solid')
    await expect(close).toHaveCSS('outline-width', '2px')
    expect(await close.evaluate(node => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('button') === node })).toBe(true)
    await page.keyboard.press('Enter')
    await expect(close).toHaveCount(0)
    const endToggle = shell.getByRole('button', { name: 'End panel', exact: true })
    await expect(endToggle).toHaveAttribute('aria-pressed', 'false')
    await endToggle.click()
    await expect(endToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(shell.getByRole('textbox', { name: 'Notes draft' })).toHaveValue('Review access')
    await close.press('Enter')
    await expect(close).toHaveCount(0)
    await expect(endToggle).toHaveAttribute('aria-pressed', 'false')
    await shell.getByRole('button', { name: 'Home', exact: true }).press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+Alt+b`)
    await expect(endToggle).toHaveAttribute('aria-pressed', 'true')
    await expect(close).toBeVisible()
    await shell.getByRole('button', { name: 'Bottom panel', exact: true }).click()
    await expect(shell.getByRole('textbox', { name: 'Notes draft' })).toHaveValue('Review access')
    expect((await shell.locator('[data-pane="end-panel"]').boundingBox())!.width).toBe(480)
    expect((await shell.locator('[data-pane="bottom-panel"]').boundingBox())!.height).toBe(220)
    await capture('open')
    await shell.getByRole('button', { name: 'End panel', exact: true }).click()
    await shell.getByRole('button', { name: 'Bottom panel', exact: true }).click()
    await shell.getByRole('button', { name: 'Inspector', exact: true }).click()
    await expect(shell.getByRole('textbox', { name: 'Inspector draft' })).toBeVisible()
    await shell.getByRole('button', { name: 'Inspector', exact: true }).click()
    await expect(shell.locator('[data-pane]')).toHaveCount(3)
  })

  test(`${host} Home End sidebar matches the wide context lane and preserves narrow popover behavior`, async ({ page }) => {
    await page.setViewportSize({ width: 1800, height: 960 })
    const index = await readStoryIndex(page, host, base)
    const matches = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/App Shell' && entry.name === 'Home shell')
    expect(matches).toHaveLength(1)
    await page.goto(new URL('/iframe.html?id=' + matches[0].id + '&viewMode=story', base).href)
    const shell = page.locator('[data-shell-id="home"]')
    await expectStoryMounted(shell.getByRole('heading', { name: 'Home', exact: true }))
    expect((await shell.boundingBox())!.width).toBe(1800)
    await shell.getByRole('button', { name: 'End panel', exact: true }).click()
    await shell.getByRole('button', { name: 'Inspector', exact: true }).click()
    const sidebar = shell.locator('[data-pane="end-sidebar"]')
    const card = sidebar.locator('.hl-shell-context-card')
    const draft = sidebar.getByRole('textbox', { name: 'Inspector draft', exact: true })
    await expect(shell).toHaveAttribute('data-end-sidebar-mode', 'inline')
    // DES-0008 .v7-snap > .v7-details-in: 340px lane, 12px/10px inset, full content height.
    const box = (await sidebar.boundingBox())!
    expect(box.width).toBe(340)
    expect(box.y).toBe(56)
    expect(box.height).toBe(904)
    expect(box.x + box.width).toBe((await shell.locator('[data-pane="end-panel"]').boundingBox())!.x)
    await expect(sidebar).toHaveCSS('padding', '12px 10px')
    await expect(card).toHaveCSS('border-radius', '16px')
    await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(shell.getByRole('button', { name: 'End sidebar', exact: true })).toHaveCount(0)
    await draft.fill('Keep sidebar draft')
    await test.info().attach(host + '-sidebar-wide', { body: await shell.screenshot({ style: '[data-pane="main"] > *,.hl-app-shell__end-dock-body > * {visibility:hidden!important}' }), contentType: 'image/png' })
    await page.setViewportSize({ width: 1440, height: 960 })
    await expect(shell).toHaveAttribute('data-end-sidebar-mode', 'popover')
    const trigger = shell.getByRole('button', { name: 'End sidebar', exact: true })
    await expect(trigger.locator('svg')).toHaveAttribute('data-shell-icon', 'tree')
    const controlsBox = (await shell.getByRole('group', { name: 'Panes', exact: true }).boundingBox())!
    expect((await trigger.boundingBox())!.x - (controlsBox.x + controlsBox.width)).toBe(4)
    await trigger.press('Enter')
    await expect(sidebar).toBeVisible()
    await expect(sidebar).toHaveAttribute('role', 'dialog')
    await expect(draft).toHaveValue('Keep sidebar draft')
    await page.keyboard.press('Tab')
    const close = sidebar.getByRole('button', { name: 'Close End sidebar', exact: true })
    await expect(close).toBeFocused()
    await expect(close).toHaveCSS('outline-style', 'solid')
    await expect(close).toHaveCSS('outline-width', '2px')
    expect(await close.evaluate(node => { const rect = node.getBoundingClientRect(); return document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === node })).toBe(true)
    await expect(close.locator('svg')).toHaveAttribute('data-shell-icon', 'close')
    await close.press('Enter')
    await expect(sidebar).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await trigger.press('Enter')
    await expect(draft).toHaveValue('Keep sidebar draft')
  })

  test(`${host} phone Home keeps Main usable and all workspace destinations accessible`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 720 }, hasTouch: true, deviceScaleFactor: 1 })
    try {
      const page = await context.newPage()
      const index = await readStoryIndex(page, host, base)
      const matches = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/App Shell' && entry.name === 'Home shell')
      expect(matches).toHaveLength(1)
      await page.goto(new URL('/iframe.html?id=' + matches[0].id + '&viewMode=story', base).href)
      const shell = page.locator('[data-shell-id="home"]')
      await expectStoryMounted(shell.getByRole('heading', { name: 'Home', exact: true }))
      await expect(shell).toHaveAttribute('data-frame', 'phone')
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
      const main = shell.getByRole('main')
      await expect(main).toHaveCount(1)
      const items = shell.locator('[data-navigation-zone="workspaces"] > button')
      await expect(items).toHaveText(['Home', 'Needs you', 'Conversations', 'Notes', 'Work orders', 'Helpdesk', 'Inspections', 'Compliance', 'Schedules', 'Projects', 'Assets', 'Reports', 'People'])
      const boxes = await items.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()))
      await test.info().attach(host + '-phone-layout', { body: JSON.stringify({ main: await main.boundingBox(), items: boxes }), contentType: 'application/json' })
      // V7 interface: horizontal phone tab bar and >=44px coarse targets.
      expect(new Set(boxes.map(box => box.y)).size).toBe(1)
      for (const box of boxes) { expect(box.height).toBeGreaterThanOrEqual(44); expect(box.width).toBeGreaterThanOrEqual(44) }
      // Usability property: navigation must leave at least half this viewport for Main.
      expect((await main.boundingBox())!.height).toBeGreaterThanOrEqual(360)
      expect((await main.boundingBox())!.width).toBe(390)
      const nav = shell.getByRole('navigation', { name: 'Navigation', exact: true })
      const people = nav.getByRole('button', { name: 'People', exact: true })
      await people.tap()
      await expect(people).toHaveAttribute('aria-current', 'page')
      await expect(shell.getByRole('heading', { name: 'People', exact: true })).toBeVisible()
      const reports = nav.getByRole('button', { name: 'Reports', exact: true })
      await people.press('Shift+Tab')
      await expect(reports).toBeFocused()
      await reports.press('Tab')
      await expect(people).toBeFocused()
      expect(await people.evaluate(node => { const r = node.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === node })).toBe(true)
      await expect(people).toHaveCSS('outline-style', 'solid')
      await expect(people).toHaveCSS('outline-width', '2px')
      await people.press('Enter')
      await expect(people).toHaveAttribute('aria-current', 'page')
      await test.info().attach(host + '-phone-after', { body: await page.screenshot(), contentType: 'image/png' })
    } finally { await context.close() }
  })

  test(`${host} folded Home account keeps its accessible name and keyboard activation`, async ({ page }) => {
    const { shell } = await open(page, 'Home shell')
    const account = shell.getByRole('button', { name: 'Sample account, Workspace member', exact: true })
    await expect(account).toHaveAccessibleName('Sample account, Workspace member')
    await shell.getByRole('button', { name: 'Navigation', exact: true }).click()
    await expect(shell).toHaveAttribute('data-rail-labels', 'false')
    await expect(account).toBeVisible()
    await expect(account).toHaveAccessibleName('Sample account, Workspace member')
    await account.press('Enter')
    const frame = page.frameLocator(host === 'react' ? '#storybook-preview-iframe' : 'iframe[src*="iframe.html"]')
    await expect(frame.getByRole('dialog', { name: 'Account', exact: true })).toBeVisible()
  })

  test(`${host} ordinary Home navigation reports Assets once in native Actions`, async ({ page }) => {
    const { shell } = await open(page, 'Home shell')
    await shell.getByRole('button', { name: 'Assets', exact: true }).click()
    await expect(shell.getByRole('heading', { name: 'Assets', exact: true })).toBeVisible()
    await oneAction(page, 'AppShell.onSelectWorkspace', 'OnSelectWorkspace', '"assets"')
  })

  test(`${host} ordinary Home End panel reports one native Actions callback`, async ({ page }) => {
    const { shell } = await open(page, 'Home shell')
    await shell.getByRole('button', { name: 'End panel', exact: true }).press('Enter')
    await expect(shell.getByRole('textbox', { name: 'Notes draft' })).toHaveValue('Review access')
    await oneAction(page, 'AppShell.onToggleEndDock', 'OnToggleEndDock')
  })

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
