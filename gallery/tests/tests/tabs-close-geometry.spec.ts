import { expect, test } from '@playwright/test'
import { openWithSubresourceRetry, readStoryIndex } from './navigation-resilience.ts'

for (const projection of ['react', 'blazor'] as const) {
  test(`tabs close geometry respects strip borders in ${projection}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const stories = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'Vertical tabs')
    expect(stories).toHaveLength(1)
    const probe = page.locator('[data-gallery-scenario="tabs.vertical-strip"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(stories[0]!.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__close')).toBeAttached({ timeout }), 40_000)
    const geometry = await probe.evaluate(async root => {
      root.setAttribute('dir', 'rtl')
      const strip = root.querySelector<HTMLElement>('.hl-tabs__strip')!
      strip.style.borderTop = '3px solid transparent'
      const list = strip.querySelector<HTMLElement>('[role="tablist"]')!
      const tabs = list.querySelectorAll<HTMLElement>('.hl-tabs__tab')
      tabs.forEach(tab => { tab.style.blockSize = '34px' })
      list.scrollTop = 0
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      list.dispatchEvent(new Event('scroll'))
      return {
        borders: [strip.clientLeft, strip.clientTop],
        closes: [...strip.querySelectorAll<HTMLElement>('.hl-tabs__close')].map(button => {
          const tab = tabs[Number(button.dataset.tabIndex)]!.getBoundingClientRect()
          const close = button.getBoundingClientRect()
          return [close.left - tab.left, close.top - tab.top, tab.right - close.right, tab.bottom - close.bottom]
        }),
      }
    })
    expect(geometry.borders).toEqual([1, 3])
    expect(geometry.closes.length).toBeGreaterThan(0)
    for (const insets of geometry.closes) {
      expect(insets[0]).toBeCloseTo(4, 1)
      expect(insets[1]).toBeCloseTo(5, 1)
      expect(insets[3]).toBeCloseTo(5, 1)
      expect(insets[2]).toBeGreaterThanOrEqual(0)
      expect(insets[1]).toBeGreaterThanOrEqual(0)
    }
  })
}
