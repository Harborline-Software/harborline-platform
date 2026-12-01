import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from '../../../gallery/tests/node_modules/@playwright/test/index.mjs'

const browser = await chromium.launch({ headless: true })
const failures = []
const luminance = rgb => {
  const channels = rgb.match(/\d+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}
const ratio = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
try {
  for (const [lane, path] of [['react', 'projections/react/ui/hlp.ui.chip/src/style.css'], ['blazor', 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css']]) {
    const css = await readFile(path, 'utf8')
    const page = await browser.newPage()
    await page.setContent(`<style>${css}</style><div data-theme="dark" style="background:#121212"><button class="hl-chip hl-chip__body" data-hl-fill-mode="outline">Open <span class="hl-chip__count">12</span></button><button class="hl-chip hl-chip__body" data-hl-fill-mode="flat">Open <span class="hl-chip__count">12</span></button></div><button class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" aria-pressed="false">Open</button><button class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" aria-pressed="true">Open</button>`)
    for (const mode of ['outline', 'flat']) {
      const color = await page.locator(`[data-hl-fill-mode="${mode}"] .hl-chip__count`).evaluate(e => getComputedStyle(e).color)
      try { assert.ok(ratio(color, 'rgb(18, 18, 18)') >= 4.5, `${lane} ${mode} count ${color} fails 4.5:1`) } catch (error) { failures.push(error.message) }
    }
    const colors = await page.locator('[data-hl-fill-mode="solid"]').evaluateAll(nodes => nodes.map(e => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]))
    try { assert.ok(ratio(colors[0][0], colors[0][1]) >= 4.5, `${lane} self-themed solid text fails 4.5:1`) } catch (error) { failures.push(error.message) }
    try { assert.ok(ratio(colors[1][0], colors[1][1]) >= 4.5, `${lane} self-themed selected text fails 4.5:1`) } catch (error) { failures.push(error.message) }
    try { assert.ok(ratio(colors[0][1], colors[1][1]) >= 3, `${lane} self-themed selection fails 3:1`) } catch (error) { failures.push(error.message) }
    await page.close()
  }
} finally { await browser.close() }
if (failures.length) throw new Error(failures.join('\n'))
console.log('Dark chip contrast passed in both projections')
