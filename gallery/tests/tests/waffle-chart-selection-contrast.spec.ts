import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const root = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, root), 'utf8')
const theme = read('gallery/styles/canvas.css')
const sheets = {
  react: 'projections/react/ui/hlp.ui.waffle-chart/src/style.css',
  blazor: 'projections/blazor/ui/hlp.ui.waffle-chart/wwwroot/waffle-chart.css',
}

// Shared structure pinned independently by both projection tests, which also exercise actual
// selection dispatch and aria-pressed. This test measures the real styles and canvas tokens.
const pill = (label: string) => `<button type="button" aria-pressed="false" class="hl-waffle-chart__legend-item"><span class="hl-waffle-chart__swatch" aria-hidden="true"></span><span class="hl-waffle-chart__legend-text"><span class="hl-waffle-chart__legend-count">1</span> ${label}</span></button>`

for (const [lane, file] of Object.entries(sheets)) {
  for (const mode of ['light', 'dark', 'forced'] as const) {
    test(`Waffle Chart ${lane} ${mode} selection retains contrast`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode === 'dark' ? 'dark' : 'light', forcedColors: mode === 'forced' ? 'active' : 'none' })
      await page.setContent(`<style>${theme}\n${read(file)}\n.card { background: var(--hl-card); }</style>
<section class="hl-gallery-scene" data-theme="${mode === 'dark' ? 'dark' : 'light'}"><div class="card"><div class="hl-waffle-chart">
  <div class="hl-waffle-chart__legend">${pill('Open')}${pill('Waiting')}</div>
  <div class="hl-waffle-chart__grid"><span class="hl-waffle-chart__cell"></span><span class="hl-waffle-chart__cell"></span></div>
</div></div></section>`)
      for (const selected of [false, true, false]) {
        const measurement = await page.locator('.hl-waffle-chart').evaluate((chart, selected) => {
          const pills = [...chart.querySelectorAll('button')]
          const cells = [...chart.querySelectorAll('.hl-waffle-chart__cell')]
          if (selected) chart.setAttribute('data-selection', 'true')
          else chart.removeAttribute('data-selection')
          for (const [i, node] of [...pills, ...cells].entries()) {
            const chosen = selected && i % 2 === 0
            if (chosen) node.setAttribute('data-selected', 'true')
            else node.removeAttribute('data-selected')
            if (node.tagName === 'BUTTON') node.setAttribute('aria-pressed', String(chosen))
          }
          // Preserve actual animation fill mode; disabling animation CSS would hide a cascade bug.
          void chart.getBoundingClientRect()
          document.getAnimations().forEach(a => a.finish())
          const style = (node: Element) => getComputedStyle(node)
          const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
          const rgba = (color: string) => {
            ctx.clearRect(0, 0, 1, 1)
            ctx.fillStyle = color
            ctx.fillRect(0, 0, 1, 1)
            return [...ctx.getImageData(0, 0, 1, 1).data]
          }
          const contrast = (a: number[], b: number[]) => {
            const luminance = (values: number[]) => values.slice(0, 3).map(v => v / 255)
              .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
              .reduce((sum, v, i) => sum + [.2126, .7152, .0722][i] * v, 0)
            const [x, y] = [luminance(a), luminance(b)].sort((a, b) => b - a)
            return (x + .05) / (y + .05)
          }
          const card = rgba(style(chart.closest('.card')!).backgroundColor)
          return {
            cardAlpha: card[3],
            cells: cells.map(cell => Number(style(cell).opacity)),
            pills: pills.map(pill => {
              const bg = rgba(style(pill).backgroundColor)
              const alpha = bg[3] / 255
              const surface = card.map((value, i) => alpha * bg[i] + (1 - alpha) * value)
              return {
                pressed: pill.getAttribute('aria-pressed'),
                borderWidth: style(pill).borderInlineStartWidth,
                swatch: Number(style(pill.querySelector('.hl-waffle-chart__swatch')!).opacity),
                text: [...pill.querySelectorAll('.hl-waffle-chart__legend-text, .hl-waffle-chart__legend-count')].map(label => {
                  const ink = rgba(style(label).color)
                  let opacity = 1
                  for (let el: Element | null = label; el; el = el.parentElement) {
                    opacity *= Number(style(el).opacity)
                    if (el === chart) break
                  }
                  return { opacity, alpha: ink[3], card: contrast(ink, card), pill: contrast(ink, surface) }
                }),
              }
            }),
          }
        }, selected)
        expect(measurement.cardAlpha).toBe(255)
        expect(measurement.cells).toEqual(selected ? [1, .45] : [1, 1])
        expect(measurement.pills.map(p => p.swatch)).toEqual(selected ? [1, .45] : [1, 1])
        expect(measurement.pills.map(p => p.pressed)).toEqual(selected ? ['true', 'false'] : ['false', 'false'])
        expect(measurement.pills.map(p => p.borderWidth)).toEqual(selected ? ['2px', '1px'] : ['1px', '1px'])
        for (const pill of measurement.pills) {
          expect(pill.text).toHaveLength(2)
          for (const label of pill.text) {
            expect(label.opacity).toBe(1)
            expect(label.alpha).toBe(255)
            expect(label.card).toBeGreaterThanOrEqual(4.5)
            expect(label.pill).toBeGreaterThanOrEqual(4.5)
          }
        }
      }
    })
  }
}

test('Waffle Chart Blazor bridge cancels navigation only and cleans up each legend', async ({ page }) => {
  await page.setContent(`<style>html { scroll-behavior: auto; } .space { height: 1700px; }</style>
<div class="space"></div>
<div id="first" class="hl-waffle-chart__legend">${pill('Open')}</div>
<div dir="rtl"><div id="second" class="hl-waffle-chart__legend">${pill('Waiting')}</div></div>
<button id="outside">Continue</button><div class="space"></div>`)
  const bridge = read('projections/blazor/ui/hlp.ui.waffle-chart/wwwroot/waffle-chart.js')
  await page.evaluate(async bridge => {
    const url = URL.createObjectURL(new Blob([bridge], { type: 'text/javascript' }))
    try {
      const { connect, isRtl } = await import(url)
      for (const legend of document.querySelectorAll<HTMLElement>('.hl-waffle-chart__legend')) {
        const initial = isRtl(legend)
        legend.setAttribute('data-tested-initial-rtl', String(initial))
        legend.style.direction = initial ? 'ltr' : 'rtl'
        legend.setAttribute('data-tested-inline-rtl', String(isRtl(legend)))
        legend.style.removeProperty('direction')
        const connection = connect(legend)
        legend.addEventListener('dispose-legend', connection.dispose, { once: true })
      }
    } finally { URL.revokeObjectURL(url) }
  }, bridge)
  await expect(page.locator('#first')).toHaveAttribute('data-tested-initial-rtl', 'false')
  await expect(page.locator('#first')).toHaveAttribute('data-tested-inline-rtl', 'true')
  await expect(page.locator('#second')).toHaveAttribute('data-tested-initial-rtl', 'true')
  await expect(page.locator('#second')).toHaveAttribute('data-tested-inline-rtl', 'false')
  const first = page.locator('#first button')
  await first.focus()
  const scroll = await page.evaluate(() => scrollY)
  await first.press('Home')
  await first.press('End')
  expect(await page.evaluate(() => scrollY)).toBe(scroll)
  const behavior = await page.evaluate(() => {
    const first = document.querySelector('#first button')!
    const second = document.querySelector('#second button')!
    const outside = document.querySelector('#outside')!
    const cancels = (target: Element, key: string, altKey = false) =>
      !target.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true }))
    const navigation = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].every(key => cancels(first, key))
    const defaults = ['Tab', 'Enter', ' ', 'Escape'].every(key => !cancels(first, key))
      && !cancels(first, 'ArrowLeft', true) && !cancels(outside, 'Home')
    document.querySelector('#first')!.dispatchEvent(new Event('dispose-legend'))
    return { navigation, defaults, detached: !cancels(first, 'Home'), stillConnected: cancels(second, 'Home') }
  })
  expect(behavior).toEqual({ navigation: true, defaults: true, detached: true, stillConnected: true })
  const second = page.locator('#second button')
  await second.evaluate(button => button.addEventListener('click', () => button.setAttribute('data-activated', 'true')))
  await second.press('Enter')
  await expect(second).toHaveAttribute('data-activated', 'true')
  await second.press('Tab')
  await expect(page.locator('#outside')).toBeFocused()
})
