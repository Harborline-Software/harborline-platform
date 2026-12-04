import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { openWithSubresourceRetry, readWithReload } from './navigation-resilience.ts'

const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../conformance/hlp.ui.data-grid/fixtures.yaml'), 'utf8')) as {
  cases: { id: string; expected: { headerBodyGeometryEqual: boolean; longTextClipped: boolean } }[]
}
const expected = fixture.cases.find(value => value.id === 'data-grid.projection-equivalence')!.expected
expect(expected.headerBodyGeometryEqual).toBe(true)
expect(expected.longTextClipped).toBe(true)

type Projection = 'react' | 'blazor'
type StoryIndex = { entries: Record<string, { id: string; title: string; name: string; type: string }> }
const bases = {
  react: process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106',
  blazor: process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107',
}

async function openStory(page: Page, projection: Projection) {
  const base = bases[projection]
  let index: StoryIndex
  if (projection === 'react') {
    let loaded: StoryIndex | undefined
    await expect(async () => {
      const response = await page.request.get(`${base}/index.json`)
      expect(response.ok()).toBe(true)
      loaded = await response.json() as StoryIndex
    }).toPass({ intervals: [250, 500, 1_000], timeout: 5_000 })
    index = loaded!
  } else {
    index = await readWithReload(page, base, 'BlazingStory.getStoryIndex()', async () => {
      await page.waitForFunction(() => {
        const host = globalThis as typeof globalThis & { BlazingStory?: { getStoryIndex?: unknown } }
        return typeof host.BlazingStory?.getStoryIndex === 'function'
      })
      for (let attempt = 0; ; attempt += 1) {
        try {
          return await page.evaluate(() => {
            const host = globalThis as typeof globalThis & { BlazingStory: { getStoryIndex(): Promise<StoryIndex> } }
            return host.BlazingStory.getStoryIndex()
          })
        } catch (error) {
          if (attempt === 2 || !String(error).includes('Resulting promise was garbage collected')) throw error
        }
      }
    }, 15_000)
  }
  const entries = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/Data Grid' && entry.name === 'Column alignment')
  expect(entries).toHaveLength(1)
  const grid = page.getByRole('grid', { name: 'Column alignment' })
  await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(entries[0]!.id)}&viewMode=story`, base,
    timeout => expect(grid).toBeVisible({ timeout }), 40_000)
  return grid
}

for (const projection of ['react', 'blazor'] as const) {
  for (const [mode, scrollbarWidth] of [['classic', 15], ['overlay', 0]] as const) {
  test(`${projection} keeps the last cells reachable with a ${mode} scrollbar`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 720 })
    const grid = await openStory(page, projection)
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
    await grid.evaluate(node => { (node.parentElement as HTMLElement).style.inlineSize = '900px' })
    await expect(grid.locator('.hl-data-grid__header-cell')).toHaveCount(5)
    const viewport = grid.locator('.hl-data-grid__viewport')
    const colors = await viewport.evaluate(node => getComputedStyle(node).scrollbarColor)
    const channels = [...colors.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map(match => match.slice(1).map(Number))
    expect(channels).toHaveLength(2)
    const luminance = (rgb: number[]) => rgb.map(value => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }).reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i]!, 0)
    const light = channels.map(luminance).sort((a, b) => a - b)
    expect((light[1]! + 0.05) / (light[0]! + 0.05)).toBeGreaterThanOrEqual(3)
    await page.addStyleTag({ content: `.hl-data-grid__header, .hl-data-grid__viewport { scrollbar-color: auto; } ::-webkit-scrollbar { width: ${scrollbarWidth}px; }` })
    const headers = grid.locator('.hl-data-grid__header-cell')
    const originalHeaderHeight = (await headers.first().boundingBox())!.height
    await headers.first().evaluate(node => { node.textContent = 'Long header label with several words that wraps in the track' })
    const scroller = grid.locator('.hl-data-grid__scroller')
    // Five 10rem tracks at 32px, plus at most a 15px classic gutter.
    expect(await scroller.evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(1615)
    await expect(headers.first()).toHaveText('Long header label with several words that wraps in the track')
    expect(await headers.first().evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await headers.first().evaluate(node => node.clientWidth))
    expect((await headers.first().boundingBox())!.height).toBeGreaterThan(originalHeaderHeight)
    await headers.nth(1).evaluate(node => { node.textContent = 'WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW' })
    await expect(headers.nth(1)).toHaveText('WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW')
    expect(await headers.nth(1).evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(await headers.nth(1).evaluate(node => node.clientWidth))
    await scroller.evaluate(node => { node.scrollLeft = node.scrollWidth })
    expect(await scroller.evaluate(node => node.scrollLeft)).toBeGreaterThan(0)
    expect(await viewport.evaluate(node => (node as HTMLElement).offsetWidth - node.clientWidth)).toBe(scrollbarWidth)
    const cells = grid.locator('.hl-data-grid__row--leaf').first().locator('[role="gridcell"]')
    for (let column = 0; column < 5; column++) {
      const header = await headers.nth(column).boundingBox()
      const cell = await cells.nth(column).boundingBox()
      expect(Math.abs(cell!.x - header!.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(cell!.width - header!.width)).toBeLessThanOrEqual(1)
    }
    const right = await viewport.evaluate(node => node.getBoundingClientRect().left + node.clientLeft + node.clientWidth)
    for (const cell of [grid.locator('.hl-data-grid__header-cell').last(), grid.locator('.hl-data-grid__row--leaf').first().locator('[role="gridcell"]').last()]) {
      const box = await cell.boundingBox()
      expect(box!.x + box!.width).toBeLessThanOrEqual(right + 1)
    }
  })
  }

  test(`${projection} aligns every cell with its header at both scroll edges and wide widths`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 720 })
    const grid = await openStory(page, projection)
    const headers = grid.locator('.hl-data-grid__header-cell')
    const rows = grid.locator('.hl-data-grid__row--leaf')
    await expect(rows).toHaveCount(2)
    const scroller = grid.locator('.hl-data-grid__scroller')
    for (const width of [900, 1100]) {
      await page.evaluate(value => { document.documentElement.style.fontSize = value === 900 ? '32px' : '16px' }, width)
      await grid.evaluate((node, value) => { (node.parentElement as HTMLElement).style.inlineSize = `${value}px` }, width)
      await expect(headers).toHaveCount(5)
      for (const edge of width === 900 ? ['start', 'end'] : ['start']) {
        await scroller.evaluate((node, value) => { node.scrollLeft = value === 'start' ? 0 : node.scrollWidth }, edge)
        if (width === 900) {
          expect(await scroller.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
          if (edge === 'end') expect(await scroller.evaluate(node => node.scrollLeft)).toBeGreaterThan(0)
        }
        for (let row = 0; row < 2; row++) {
          const cells = rows.nth(row).locator('[role="gridcell"]')
          await expect(cells).toHaveCount(5)
          for (let column = 0; column < 5; column++) {
            const header = await headers.nth(column).boundingBox()
            const cell = await cells.nth(column).boundingBox()
            expect(Math.abs(cell!.x - header!.x), `${projection} width ${width} ${edge} row ${row} column ${column} left`).toBeLessThanOrEqual(1)
            expect(Math.abs(cell!.width - header!.width), `${projection} width ${width} ${edge} row ${row} column ${column} width`).toBeLessThanOrEqual(1)
            expect(Math.abs(cell!.x - header!.x) <= 1 && Math.abs(cell!.width - header!.width) <= 1).toBe(expected.headerBodyGeometryEqual)
          }
        }
      }
    }
    const long = rows.nth(1).locator('[role="gridcell"]').first()
    await expect(long).toHaveText('W'.repeat(80))
    expect(await long.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true)
    expect(await long.evaluate(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).textOverflow === 'ellipsis')).toBe(expected.longTextClipped)
    await expect(long).toHaveCSS('text-overflow', 'ellipsis')
    await expect(long).toHaveCSS('display', 'block')
    await expect(headers.first()).toHaveCSS('display', 'block')
    const short = rows.first().locator('[role="gridcell"]').first()
    await expect(short).toHaveText('i'.repeat(20))
    expect(await short.evaluate(node => node.scrollWidth)).toBe(await short.evaluate(node => node.clientWidth))
  })
}
