import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const sheets = {
  react: 'projections/react/ui/hlp.ui.segmented-control/src/style.css',
  blazor: 'projections/blazor/ui/hlp.ui.segmented-control/wwwroot/segmented-control.css',
}
const registry = JSON.parse(readFileSync(resolve(root, 'catalog/ui-theme-registry.json'), 'utf8')).publicTokens as Record<string, { light: string; dark: string }>
const canvas = readFileSync(resolve(root, 'gallery/styles/canvas.css'), 'utf8')

async function contrast(page: Page) {
  return page.locator('[aria-checked="true"]').evaluate(el => {
    const style = getComputedStyle(el)
    const luminance = (color: string) => {
      const rgb = color.match(/\d+/g)!.slice(0, 3).map(Number).map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    }
    const values = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a)
    return (values[0] + 0.05) / (values[1] + 0.05)
  })
}
for (const lane of ['react', 'blazor'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const host of ['canvas', 'registry', 'bare'] as const) {
      test(`${lane} ${theme} ${host} host has readable selection`, async ({ page }) => {
        const css = readFileSync(resolve(root, sheets[lane]), 'utf8')
        const tokens = host === 'registry' ? Object.entries(registry).map(([name, values]) => `${name}:${values[theme]}`).join(';') : ''
        await page.setContent(`<style>${host === 'canvas' ? canvas : ''}\n${css}</style><main ${host === 'canvas' ? 'class="hl-gallery-scene"' : ''} ${theme === 'dark' ? 'data-theme="dark"' : ''} style="${tokens}"><div class="hl-segmented-control"><button class="hl-segmented-control__option" aria-checked="true">Selected</button></div></main>`)
        expect(await contrast(page)).toBeGreaterThanOrEqual(4.5)
      })
    }
  }
  test(`${lane} dark host with only a foreground token uses dark accent fallback`, async ({ page }) => {
    await page.setContent(`<style>${readFileSync(resolve(root, sheets[lane]), 'utf8')}</style><main data-theme="dark" style="--hl-foreground:#f5f5f5"><div class="hl-segmented-control"><button class="hl-segmented-control__option" aria-checked="true">Selected</button></div></main>`)
    expect(await contrast(page)).toBeGreaterThanOrEqual(4.5)
  })
  test(`${lane} narrow options preserve their accessible names and one text line`, async ({ page }) => {
    await page.setContent(`<style>${readFileSync(resolve(root, sheets[lane]), 'utf8')}</style><div style="width:120px"><div class="hl-segmented-control hl-segmented-control--full-width"><button role="radio" class="hl-segmented-control__option">Awaiting structural certification review</button></div></div>`)
    const radio = page.getByRole('radio', { name: 'Awaiting structural certification review' })
    await expect(radio).toHaveCSS('text-overflow', 'ellipsis')
    const geometry = await radio.evaluate(el => { const range = document.createRange(); range.selectNodeContents(el); return { lines: new Set([...range.getClientRects()].map(rect => rect.top)).size, clipped: el.scrollWidth > el.clientWidth, overflow: el.parentElement!.scrollWidth > el.parentElement!.clientWidth } })
    expect(geometry).toEqual({ lines: 1, clipped: true, overflow: false })
  })
}
