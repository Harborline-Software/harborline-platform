import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../../', import.meta.url))
for (const lane of ['react', 'blazor'] as const) {
  for (const mode of ['solid', 'outline', 'flat'] as const) {
    test(`${lane} ${mode} selected treatment and count`, async ({ page }) => {
      const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
      await page.setContent(`<style>${css}</style><button class="hl-chip hl-chip__body" data-hl-fill-mode="${mode}" aria-pressed="true">Open <span class="hl-chip__count">12</span></button>`)
      const chip = page.getByRole('button', { name: 'Open 12' })
      // T-1303 acceptance 1 and 3: no inset ring on solid, tabular count.
      if (mode === 'solid') await expect(chip).toHaveCSS('box-shadow', 'none')
      else expect(await chip.evaluate(e => getComputedStyle(e).boxShadow)).toContain('inset')
      const count = chip.locator('.hl-chip__count')
      await expect(count).toHaveCSS('font-variant-numeric', 'tabular-nums')
      const [labelColor, countColor] = await Promise.all([chip.evaluate(e => getComputedStyle(e).color), count.evaluate(e => getComputedStyle(e).color)])
      expect(countColor).toBe(mode === 'solid' ? labelColor : 'rgb(68, 68, 68)')
      await page.emulateMedia({ forcedColors: 'active' })
      await expect(chip).toHaveCSS('border-top-style', 'double')
    })
  }
}

for (const lane of ['react', 'blazor'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    for (const color of ['base', 'primary', 'secondary', 'tertiary', 'info', 'success', 'warning', 'error'] as const) {
      test(`${lane} ${theme} ${color} solid contrast`, async ({ page }) => {
        const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
        const gallery = readFileSync(resolve(root, 'gallery/projections/blazor/wwwroot/gallery.css'), 'utf8')
        await page.setContent(`<style>${gallery}\n${css}</style><main class="hl-gallery-scene" data-theme="${theme}"><button class="hl-chip hl-chip__body" data-hl-fill-mode="solid" data-hl-theme-color="${color}" aria-pressed="false">Open <span class="hl-chip__count">12</span></button><button class="hl-chip hl-chip__body" data-hl-fill-mode="solid" data-hl-theme-color="${color}" aria-pressed="true">Open <span class="hl-chip__count">12</span></button></main>`)
        const colors = await page.locator('button').evaluateAll(nodes => nodes.map(node => { const s = getComputedStyle(node); return [s.color, s.backgroundColor] }))
        const luminance = (value: string) => { const c = value.match(/\d+/g)!.slice(0, 3).map(Number).map(v => { const x = v / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4 }); return .2126*c[0] + .7152*c[1] + .0722*c[2] }
        const ratio = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05) }
        // T-1303 acceptance 1: WCAG contrast thresholds 4.5 and 3.
        expect(ratio(colors[1][0], colors[1][1])).toBeGreaterThanOrEqual(4.5)
        expect(ratio(colors[1][1], colors[0][1])).toBeGreaterThanOrEqual(3)
        const scene = page.locator('main')
        for (const mode of ['outline', 'flat']) {
          for (const selected of [false, true]) {
            const result = await scene.evaluate((element, input) => {
              const chip = document.createElement('button')
              chip.className = 'hl-chip hl-chip__body'
              chip.dataset.hlFillMode = input.mode
              chip.dataset.hlThemeColor = input.color
              chip.setAttribute('aria-pressed', String(input.selected))
              chip.innerHTML = 'Open <span class="hl-chip__count">12</span>'
              element.append(chip)
              const count = getComputedStyle(chip.querySelector('span')!)
              const surface = getComputedStyle(chip).backgroundColor
              const result = { count: count.color, label: getComputedStyle(chip).color, background: surface, surface: surface === 'rgba(0, 0, 0, 0)' ? getComputedStyle(element).backgroundColor : surface }
              chip.remove()
              return result
            }, { mode, selected, color })
            expect(result.background).toBe('rgba(0, 0, 0, 0)')
            expect(ratio(result.count, result.surface)).toBeGreaterThanOrEqual(4.5)
            expect(ratio(result.label, result.surface)).toBeGreaterThanOrEqual(4.5)
            expect(result.count).toBe(theme === 'light' ? 'rgb(68, 68, 68)' : 'rgb(208, 208, 208)')
          }
        }
      })
    }
  }
}

for (const lane of ['react', 'blazor'] as const) {
  test(`${lane} disabled solid chip preserves disabled colors`, async ({ page }) => {
    const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
    await page.setContent(`<style>${css}</style><button disabled class="hl-chip hl-chip__body" data-hl-fill-mode="solid" style="--hl-disabled:#eeeeee;--hl-disabled-foreground:#123456">Open</button>`)
    await expect(page.getByRole('button')).toHaveCSS('color', 'rgb(18, 52, 86)')
  })
}

for (const lane of ['react', 'blazor'] as const) {
  test(`${lane} disabled dark solid chip preserves disabled colors`, async ({ page }) => {
    const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
    await page.setContent(`<style>${css}</style><div data-theme="dark"><button disabled class="hl-chip hl-chip__body" data-hl-fill-mode="solid" style="--hl-disabled:#eeeeee;--hl-disabled-foreground:#123456">Open</button></div>`)
    await expect(page.getByRole('button')).toHaveCSS('color', 'rgb(18, 52, 86)')
    await expect(page.getByRole('button')).toHaveCSS('background-color', 'rgb(238, 238, 238)')
  })
}

for (const lane of ['react', 'blazor'] as const) {
  test(`${lane} disabled selected dark solid preserves disabled colors`, async ({ page }) => {
    const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
    await page.setContent(`<style>${css}</style><div data-theme="dark"><button disabled aria-pressed="true" class="hl-chip hl-chip__body" data-hl-fill-mode="solid" style="--hl-disabled:#eeeeee;--hl-disabled-foreground:#123456">Open</button></div>`)
    await expect(page.getByRole('button')).toHaveCSS('background-color', 'rgb(238, 238, 238)')
    await expect(page.getByRole('button')).toHaveCSS('color', 'rgb(18, 52, 86)')
  })
}

for (const lane of ['react', 'blazor'] as const) {
  const path = lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'
  test(`${lane} self-themed disabled selected solid uses disabled tokens`, async ({ page }) => {
    const css = readFileSync(resolve(root, path), 'utf8')
    await page.setContent(`<style>${css}</style><button disabled aria-pressed="true" class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" data-hl-selected="true" style="--hl-disabled:#eeeeee;--hl-disabled-foreground:#123456">Open</button>`)
    const chip = page.getByRole('button')
    await expect(chip).toHaveCSS('background-color', 'rgb(238, 238, 238)')
    await expect(chip).toHaveCSS('color', 'rgb(18, 52, 86)')
    await page.setContent(`<style>${css}</style><button disabled aria-pressed="true" class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" data-hl-selected="true">Open</button>`)
    await expect(chip).toHaveCSS('background-color', 'rgb(241, 245, 249)')
    await expect(chip).toHaveCSS('color', 'rgb(148, 163, 184)')
  })
  test(`${lane} no-token dark fallback contrast`, async ({ page }) => {
    const css = readFileSync(resolve(root, path), 'utf8')
    await page.setContent(`<style>${css}</style><div data-theme="dark" style="background:#121212"><button class="hl-chip hl-chip__body" data-hl-fill-mode="outline">Open <span class="hl-chip__count">12</span></button><button class="hl-chip hl-chip__body" data-hl-fill-mode="flat">Open <span class="hl-chip__count">12</span></button></div><button class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" aria-pressed="false">Open</button><button class="hl-chip hl-chip__body" data-theme="dark" data-hl-fill-mode="solid" aria-pressed="true">Open</button>`)
    const luminance = (value: string) => { const c = value.match(/\d+/g)!.slice(0, 3).map(Number).map(v => { const x = v / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4 }); return .2126*c[0] + .7152*c[1] + .0722*c[2] }
    const ratio = (a: string, b: string) => { const x = luminance(a), y = luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05) }
    for (const mode of ['outline', 'flat']) {
      const color = await page.locator(`[data-hl-fill-mode="${mode}"] .hl-chip__count`).evaluate(e => getComputedStyle(e).color)
      expect(ratio(color, 'rgb(18, 18, 18)')).toBeGreaterThanOrEqual(4.5)
    }
    const colors = await page.locator('[data-hl-fill-mode="solid"]').evaluateAll(nodes => nodes.map(e => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor]))
    expect(ratio(colors[0][0], colors[0][1])).toBeGreaterThanOrEqual(4.5)
    expect(ratio(colors[1][0], colors[1][1])).toBeGreaterThanOrEqual(4.5)
    expect(ratio(colors[0][1], colors[1][1])).toBeGreaterThanOrEqual(3)
  })
}

for (const lane of ['react', 'blazor'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`${lane} ${theme} removable non-selectable selected solid shares its surface`, async ({ page }) => {
      const css = readFileSync(resolve(root, lane === 'react' ? 'projections/react/ui/hlp.ui.chip/src/style.css' : 'projections/blazor/ui/hlp.ui.chip/wwwroot/chip.css'), 'utf8')
      await page.setContent(`<style>${css}</style><div data-theme="${theme}"><span class="hl-chip" data-hl-fill-mode="solid" data-hl-selected="true"><span class="hl-chip__body" data-hl-fill-mode="solid" data-hl-selected="true">Open</span><button class="hl-chip__remove">Remove</button></span></div>`)
      const body = page.locator('.hl-chip__body')
      const remove = page.locator('.hl-chip__remove')
      expect(await body.evaluate(e => getComputedStyle(e).backgroundColor)).toBe(await remove.evaluate(e => getComputedStyle(e).backgroundColor))
      expect(await body.evaluate(e => getComputedStyle(e).color)).toBe(await remove.evaluate(e => getComputedStyle(e).color))
    })
  }
}
