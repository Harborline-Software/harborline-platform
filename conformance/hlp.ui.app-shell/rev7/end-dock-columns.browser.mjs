// Explicit mounted-adapter check: node --test conformance/hlp.ui.app-shell/rev7/end-dock-columns.browser.mjs
// Uses the existing React test dependencies and gallery Playwright installation. No running gallery required.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

test('opposing minima fit independently; only an overfull End column scrolls; regrouping preserves the editor', async t => {
  const repo = fileURLToPath(new URL('../../../', import.meta.url))
  const ui = path.join(repo, 'projections/react/ui/hlp.ui.button/node_modules')
  const { createServer } = await import(pathToFileURL(path.join(ui, 'vite/dist/node/index.js')))
  const { chromium } = createRequire(path.join(repo, 'gallery/tests/package.json'))('@playwright/test')
  const cache = await mkdtemp(path.join(tmpdir(), 'rev7-end-dock-vite-'))
  t.after(() => rm(cache, { recursive: true, force: true }))
  const server = await createServer({
    root: fileURLToPath(new URL('browser/', import.meta.url)), cacheDir: cache, configFile: false,
    oxc: { jsx: { runtime: 'automatic' } }, resolve: { alias: [
      { find: /^react(?=\/|$)/, replacement: path.join(ui, 'react') },
      { find: /^react-dom(?=\/|$)/, replacement: path.join(ui, 'react-dom') },
    ] }, server: { host: '127.0.0.1', port: 0, fs: { allow: [repo, cache] } },
  })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1600, height: 600 } })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/end-dock.html`)
  const dock = page.locator('.hl-app-shell__end-dock')
  await page.getByLabel('Draft D').waitFor()
  assert.equal(await dock.evaluate(e => e.shadowRoot === null), true)
  assert.equal(await dock.locator('section:visible').count(), 4, 'prerender retains readable panel content')
  for (const id of ['A', 'B', 'C', 'D']) {
    const input = page.getByLabel(`Draft ${id}`)
    await input.scrollIntoViewIfNeeded()
    assert.ok(await input.evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      return document.elementFromPoint((left + right) / 2, (top + bottom) / 2) === el
    }), `prerendered editor ${id} is reachable before the column helper runs`)
  }
  await dock.evaluate(el => { el.scrollTop = 0 })
  await page.evaluate(() => window.dispatchEvent(new Event('hydrate-dock')))
  await page.waitForFunction(() => document.querySelector('.hl-app-shell__end-dock')?.shadowRoot?.childElementCount === 2)

  const stats = () => dock.evaluate(el => ({
    height: el.clientHeight, scrollHeight: el.scrollHeight,
    panels: [...el.querySelectorAll('[data-end-dock-panel]')].map(e => Math.round(e.getBoundingClientRect().height)),
    columns: [...el.shadowRoot.children].map(c => [c.clientHeight, c.scrollHeight, c.scrollTop]),
  }))
  assert.deepEqual(await stats(), { height: 600, scrollHeight: 600, panels: [400, 200, 200, 400], columns: [[600, 600, 0], [600, 600, 0]] })
  const draft = page.getByLabel('Draft C')
  await draft.fill('saved only in this input')
  const original = await draft.elementHandle()
  await page.getByRole('button', { name: 'Increase first stack minima' }).click()
  assert.deepEqual(await stats(), { height: 600, scrollHeight: 600, panels: [500, 500, 200, 400], columns: [[600, 1000, 0], [600, 600, 0]] })
  await page.getByLabel('Draft A').focus()
  for (const expected of ['Close B', 'Draft B', 'Close C']) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), expected)
    if (expected === 'Draft B') {
      const { columns } = await stats()
      assert.ok(columns[0][2] > 0, 'browser brought the second editor into view')
      assert.equal(columns[1][2], 0)
    }
  }
  await page.getByRole('button', { name: 'Close B' }).click()
  assert.equal(await draft.evaluate((el, before) => el === before, original), true)
  assert.equal(await draft.inputValue(), 'saved only in this input')
  assert.equal(await draft.evaluate(el => el.closest('section').assignedSlot.name), 'end-column-1')
})
