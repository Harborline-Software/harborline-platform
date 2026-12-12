import { expect, test } from '@playwright/test'
import { openWithSubresourceRetry, readStoryIndex } from './navigation-resilience.ts'

for (const projection of ['react', 'blazor'] as const) {
  test(`horizontal tabs retain their specified dimensions and styling in ${projection}`, async ({ page }) => {
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const story = Object.values(index.entries).find(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'Shrinking tabs')!
    const probe = page.locator('[data-gallery-scenario="tabs.shrinking"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__tab').first()).toBeAttached({ timeout }), 40_000)
    const styles = await probe.locator('.hl-tabs__tab').last().evaluate(tab => {
      const style = getComputedStyle(tab)
      const sample = document.createElement('span')
      sample.style.color = 'var(--hl-tabs-muted)'
      tab.append(sample)
      const muted = getComputedStyle(sample).color
      sample.remove()
      return { height: tab.getBoundingClientRect().height, minWidth: style.minWidth, radius: style.borderTopLeftRadius, color: style.color, muted }
    })
    expect(styles.height).toBeCloseTo(34, 1)
    expect(styles.minWidth).toBe('72px')
    expect(styles.radius).toBe('8px')
    expect(styles.color).toBe(styles.muted)
  })

  test(`new tabs keep their close controls aligned after resizing in ${projection}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const story = Object.values(index.entries).find(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'End panel strip')!
    const probe = page.locator('[data-gallery-scenario="tabs.strip"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__close').first()).toBeAttached({ timeout }), 40_000)
    const inset = await probe.evaluate(async root => {
      const list = root.querySelector<HTMLElement>('[role=tablist]')!
      const layer = root.querySelector<HTMLElement>('.hl-tabs__closes')!
      root.querySelector<HTMLElement>('.hl-tabs')!.style.inlineSize = '600px'
      const tab = list.querySelector<HTMLElement>('.hl-tabs__tab')!.cloneNode(true) as HTMLElement
      tab.style.flex = 'none'
      tab.style.inlineSize = '80px'
      list.append(tab)
      const close = layer.querySelector<HTMLElement>('.hl-tabs__close')!.cloneNode(true) as HTMLElement
      close.dataset.tabIndex = String(list.querySelectorAll('.hl-tabs__tab').length - 1)
      layer.append(close)
      const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      await frame()
      tab.style.inlineSize = '150px'
      await frame()
      return tab.getBoundingClientRect().right - close.getBoundingClientRect().right
    })
    expect(inset).toBeCloseTo(4, 1)
  })

  test(`close layer mutations preserve the user's scroll position in ${projection}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const story = Object.values(index.entries).find(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'Too many tabs')!
    const probe = page.locator('[data-gallery-scenario="tabs.too-many"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__close').first()).toBeAttached({ timeout }), 40_000)
    const positions = await probe.evaluate(async root => {
      const list = root.querySelector<HTMLElement>('[role=tablist]')!
      const layer = root.querySelector<HTMLElement>('.hl-tabs__closes')!
      list.querySelectorAll<HTMLElement>('.hl-tabs__tab').forEach(tab => { tab.style.flex = '0 0 100px' })
      list.scrollLeft = 0
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      const before = list.scrollLeft
      layer.append(layer.querySelector('.hl-tabs__close')!.cloneNode(true))
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      return [before, list.scrollLeft]
    })
    expect(positions[1]).toBe(positions[0])
  })

  test(`keyboard focus reveals an overflowing close control in ${projection}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const stories = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'Too many tabs')
    expect(stories).toHaveLength(1)
    const probe = page.locator('[data-gallery-scenario="tabs.too-many"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(stories[0]!.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__close').first()).toBeAttached({ timeout }), 40_000)
    const closes = probe.locator('.hl-tabs__close')
    await closes.first().focus()
    for (let i = 1; i < await closes.count(); i++) await page.keyboard.press('Tab')
    await expect(closes.last()).toBeFocused()
    const geometry = await closes.last().evaluate(button => {
      const layer = button.parentElement!
      const list = layer.previousElementSibling!
      const tab = list.querySelectorAll('.hl-tabs__tab')[Number((button as HTMLElement).dataset.tabIndex)]!
      const a = button.getBoundingClientRect(), b = tab.getBoundingClientRect(), view = list.getBoundingClientRect()
      return {
        layerScroll: layer.scrollLeft, inset: b.right - a.right,
        visible: a.left >= view.left && a.right <= view.right, outline: getComputedStyle(button).outlineStyle,
        listScroll: list.scrollLeft, focusedName: document.activeElement?.getAttribute('aria-label'),
        buttonRect: a.toJSON(), tabRect: b.toJSON(), viewRect: view.toJSON(),
      }
    })
    await test.info().attach(`${projection}-focused-close-geometry`, {
      body: JSON.stringify(geometry), contentType: 'application/json',
    })
    expect(geometry.layerScroll).toBe(0)
    expect(geometry.inset).toBeCloseTo(4, 1)
    expect(geometry.visible).toBe(true)
    expect(geometry.outline).not.toBe('none')
  })

  test(`tabs close geometry respects strip borders in ${projection}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const base = projection === 'react' ? (process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106') : (process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107')
    const index = await readStoryIndex(page, projection, base)
    const stories = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === 'Platform/Tabs' && entry.name === 'Vertical tabs')
    expect(stories).toHaveLength(1)
    const probe = page.locator('[data-gallery-scenario="tabs.vertical-strip"]')
    await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(stories[0]!.id)}&viewMode=story`, base, timeout => expect(probe.locator('.hl-tabs__close').first()).toBeAttached({ timeout }), 40_000)
    const geometry = await probe.evaluate(async root => {
      root.setAttribute('dir', 'rtl')
      const strip = root.querySelector<HTMLElement>('.hl-tabs__strip')!
      strip.style.borderTop = '3px solid transparent'
      const list = strip.querySelector<HTMLElement>('[role="tablist"]')!
      const tabs = list.querySelectorAll<HTMLElement>('.hl-tabs__tab')
      list.scrollTop = 0
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      list.dispatchEvent(new Event('scroll'))
      return {
        borders: [strip.clientLeft, strip.clientTop],
        heights: [...tabs].map(tab => tab.getBoundingClientRect().height),
        closes: [...strip.querySelectorAll<HTMLElement>('.hl-tabs__close')].map(button => {
          const tab = tabs[Number(button.dataset.tabIndex)]!.getBoundingClientRect()
          const close = button.getBoundingClientRect()
          return [close.left - tab.left, close.top - tab.top, tab.right - close.right, tab.bottom - close.bottom]
        }),
      }
    })
    expect(geometry.borders).toEqual([1, 3])
    for (const height of geometry.heights) expect(height).toBeCloseTo(34, 1)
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
