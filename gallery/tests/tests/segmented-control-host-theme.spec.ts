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
  const colors = await page.locator('[aria-checked="true"]').evaluate(el => ({
    foreground: getComputedStyle(el).color,
    background: getComputedStyle(el).backgroundColor,
    backdrop: getComputedStyle(el.parentElement!).backgroundColor,
  }))
  return renderedContrast(page, colors.foreground, colors.background, colors.backdrop)
}
test('registry publicTokens omit the canvas token --hl-accent-foreground', () => {
  expect(Object.keys(registry)).not.toContain('--hl-accent-foreground')
})
for (const lane of ['react', 'blazor'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const host of ['canvas', 'registry', 'bare'] as const) {
      test(`${lane} ${theme} ${host} host has readable selection`, async ({ page }) => {
        const css = readFileSync(resolve(root, sheets[lane]), 'utf8')
        const tokens = host === 'registry' ? Object.entries(registry).map(([name, values]) => `${name}:${values[theme]}`).join(';') : ''
        await page.setContent(`<style>${host === 'canvas' ? canvas : ''}\n${css}</style><main ${host === 'canvas' ? 'class="hl-gallery-scene"' : ''} ${theme === 'dark' ? 'data-theme="dark"' : ''} style="${tokens}"><div class="hl-segmented-control"><button class="hl-segmented-control__option" aria-checked="true">Selected</button></div></main>`)
        expect(await contrast(page)).toBeGreaterThanOrEqual(4.5)
        if (host === 'registry') {
          // The public-token host sets no canvas token, so the segment takes the registry's --hl-foreground (#111111 light, #f5f5f5 dark).
          const selected = await page.locator('[aria-checked="true"]').evaluate(el => ({ accentForeground: getComputedStyle(el).getPropertyValue('--hl-accent-foreground').trim(), color: getComputedStyle(el).color }))
          expect(selected).toEqual({ accentForeground: '', color: theme === 'dark' ? 'rgb(245, 245, 245)' : 'rgb(17, 17, 17)' })
        }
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

// Visual lines: a rect opens a new line when it starts at or below the previous line's bottom, so a glyph from a
// fallback font with a different ascent on the same line does not count as a second line.
const lineCount = (rects: { top: number; bottom: number }[]) => rects.filter(rect => rect.bottom > rect.top)
  .sort((a, b) => a.top - b.top)
  .reduce((lines, rect) => (lines.length && rect.top < lines[lines.length - 1] ? lines : [...lines, rect.bottom]), [] as number[]).length

for (const lane of ['react', 'blazor'] as const) {
  test(`${lane} rich label with an inline icon truncates with an ellipsis on one line`, async ({ page }) => {
    await page.setContent(`<style>${readFileSync(resolve(root, sheets[lane]), 'utf8')}</style><div style="width:120px"><div class="hl-segmented-control hl-segmented-control--full-width"><button role="radio" aria-label="Week view" class="hl-segmented-control__option"><span aria-hidden="true">▦</span> Weekly structural certification overview</button></div></div>`)
    const radio = page.getByRole('radio', { name: 'Week view' })
    await expect(radio).toHaveCSS('text-overflow', 'ellipsis')
    const geometry = await radio.evaluate(el => {
      const range = document.createRange(); range.selectNodeContents(el)
      return { rects: [...range.getClientRects()].map(rect => ({ top: rect.top, bottom: rect.bottom })), clipped: el.scrollWidth > el.clientWidth, overflow: el.parentElement!.parentElement!.scrollWidth > el.parentElement!.parentElement!.clientWidth }
    })
    expect({ lines: lineCount(geometry.rects), clipped: geometry.clipped, overflow: geometry.overflow }).toEqual({ lines: 1, clipped: true, overflow: false })
  })
  test(`${lane} rich label with a block element is clipped at the option edge without overflow`, async ({ page }) => {
    await page.setContent(`<style>${readFileSync(resolve(root, sheets[lane]), 'utf8')}</style><div style="width:120px"><div class="hl-segmented-control hl-segmented-control--full-width"><button role="radio" aria-label="Week view" class="hl-segmented-control__option"><span style="display:block">Weekly structural certification overview</span></button></div></div>`)
    const geometry = await page.getByRole('radio', { name: 'Week view' }).evaluate(el => {
      const block = el.firstElementChild as HTMLElement; const option = el.getBoundingClientRect(); const host = el.parentElement!.parentElement!
      return { blockTextOverflow: getComputedStyle(block).textOverflow, clipped: block.scrollWidth > el.clientWidth, insideOption: block.getBoundingClientRect().right <= option.right + 0.5, overflow: host.scrollWidth > host.clientWidth }
    })
    expect(geometry).toEqual({ blockTextOverflow: 'clip', clipped: true, insideOption: true, overflow: false })
  })
  for (const layout of ['inline', 'full-width'] as const) {
    test(`${lane} six ${layout} touch options keep 44px targets and 8px separation at 320px`, async ({ page }) => {
      const options = Array.from({ length: 6 }, (_, i) => `<button role="radio" aria-checked="${i === 0}" class="hl-segmented-control__option">Awaiting structural certification review ${i + 1}</button>`).join('')
      await page.setContent(`<style>${readFileSync(resolve(root, sheets[lane]), 'utf8')}</style><div id="host" style="width:320px"><div class="hl-segmented-control${layout === 'full-width' ? ' hl-segmented-control--full-width' : ''}" data-hl-size="touch">${options}</div></div>`)
      const geometry = await page.locator('#host').evaluate(host => {
        const rects = [...host.querySelectorAll('.hl-segmented-control__option')].map(el => el.getBoundingClientRect())
        const control = host.firstElementChild!.getBoundingClientRect()
        return {
          narrowest: Math.min(...rects.map(rect => rect.width)),
          shortest: Math.min(...rects.map(rect => rect.height)),
          tightestGap: Math.min(...rects.slice(1).map((rect, i) => rect.left - rects[i].right)),
          controlRight: control.right - host.getBoundingClientRect().right,
          overflow: host.scrollWidth > host.clientWidth,
          ellipsis: [...host.querySelectorAll('.hl-segmented-control__option')].every(el => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth),
        }
      })
      expect(geometry.narrowest).toBeGreaterThanOrEqual(44)
      expect(geometry.shortest).toBeGreaterThanOrEqual(44)
      expect(geometry.tightestGap).toBeGreaterThanOrEqual(8)
      expect(geometry.controlRight).toBeLessThanOrEqual(0)
      expect({ overflow: geometry.overflow, ellipsis: geometry.ellipsis }).toEqual({ overflow: false, ellipsis: true })
    })
  }
}

// WCAG 2.2 contrast ratios apply to the colours after alpha compositing.
async function renderedContrast(page: Page, foreground: string, background: string, backdrop: string) {
  return page.evaluate(({ foreground, background, backdrop }) => {
    const color = (value: string) => {
      const numbers = value.match(/[\d.]+/g)!.map(Number)
      return [numbers[0], numbers[1], numbers[2], numbers[3] ?? 1]
    }
    const blend = (top: number[], bottom: number[]) => top.slice(0, 3).map((v, i) => v * top[3] + bottom[i] * (1 - top[3])).concat(1)
    const bg = blend(color(background), color(backdrop))
    const fg = blend(color(foreground), bg)
    const luminance = (rgb: number[]) => rgb.slice(0, 3).map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    const values = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
    return (values[0] + 0.05) / (values[1] + 0.05)
  }, { foreground, background, backdrop })
}

for (const lane of ['react', 'blazor'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${lane} ${theme} AppShell rendered selection meets WCAG`, async ({ page }) => {
      const shell = readFileSync(resolve(root, `projections/${lane === 'react' ? 'react/ui/hlp.ui.app-shell/src/style.css' : 'blazor/ui/hlp.ui.app-shell/wwwroot/app-shell.css'}`), 'utf8')
      const css = readFileSync(resolve(root, sheets[lane]), 'utf8')
      await page.setContent(`<style>${shell}\n${css}</style><main class="hl-app-shell" data-theme="${theme}"><div class="hl-segmented-control"><button class="hl-segmented-control__option" aria-checked="true">Selected</button></div></main>`)
      const colors = await page.locator('[aria-checked="true"]').evaluate(el => ({ fg: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor, backdrop: getComputedStyle(el.parentElement!).backgroundColor }))
      expect(await renderedContrast(page, colors.fg, colors.bg, colors.backdrop)).toBeGreaterThanOrEqual(4.5)
    })
  }
  for (const part of ['text', 'indicator'] as const) test(`${lane} dark surface host renders readable ${part}`, async ({ page }) => {
    const css = readFileSync(resolve(root, sheets[lane]), 'utf8')
    await page.setContent(`<style>${css}</style><main data-theme="dark" style="--hl-surface:#2b2b2b"><div class="hl-segmented-control"><button class="hl-segmented-control__option" aria-checked="true">Selected</button><button class="hl-segmented-control__option" aria-checked="false">Other</button></div></main>`)
    const colors = await page.locator('.hl-segmented-control').evaluate(el => {
      const selected = getComputedStyle(el.children[0]); const other = getComputedStyle(el.children[1]); const control = getComputedStyle(el)
      return { surface: control.backgroundColor, indicator: selected.borderTopColor, text: other.color }
    })
    expect(await renderedContrast(page, colors[part], colors.surface, 'rgb(255, 255, 255)')).toBeGreaterThanOrEqual(part === 'text' ? 4.5 : 3)
  })
}
