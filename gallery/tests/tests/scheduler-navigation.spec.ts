import { expect, test, type Page } from '@playwright/test'

import { openWithSubresourceRetry, readStoryIndex } from './navigation-resilience.ts'

// The Scheduler's locale, theme and read-only stories must navigate: previous/next move the
// range and return it, a view button selects its view, and under right-to-left the Next control
// sits on the left with a left-pointing chevron. Read-only removes editing, not navigation.

type Projection = 'react' | 'blazor'

const bases = {
  react: process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106',
  blazor: process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107',
}

const stories = [
  { scenario: 'scheduler.locale-ar', name: 'Arabic date, time, and direction', rtl: true },
  { scenario: 'scheduler.locale-pseudo', name: 'Pseudo-localized schedule', rtl: false },
  { scenario: 'scheduler.theme-light', name: 'Light theme', rtl: false },
  { scenario: 'scheduler.theme-dark', name: 'Dark theme', rtl: false },
  { scenario: 'scheduler.now-readonly', name: 'Current time and read-only policy', rtl: false },
] as const

async function openStory(page: Page, projection: Projection, story: typeof stories[number]) {
  const base = bases[projection]
  const index = await readStoryIndex(page, projection, base)
  const entries = Object.values(index.entries)
    .filter(entry => entry.type === 'story' && entry.title === 'Platform/Scheduler' && entry.name === story.name)
  expect(entries, `the actual Platform/Scheduler "${story.name}" story`).toHaveLength(1)
  const probe = page.locator(`[data-gallery-probe][data-gallery-scenario="${story.scenario}"]`)
  const range = probe.locator('.hl-scheduler__range')
  await openWithSubresourceRetry(
    page,
    `${base}/iframe.html?id=${encodeURIComponent(entries[0]!.id)}&viewMode=story`,
    base,
    timeout => expect(range).toBeVisible({ timeout }),
    40_000,
  )
  return probe
}

for (const projection of ['react', 'blazor'] as const) {
  for (const story of stories) {
    test(`${projection} ${story.scenario} navigates`, async ({ page }) => {
      const probe = await openStory(page, projection, story)
      const range = probe.locator('.hl-scheduler__range')
      const [previous, , next] = await probe.locator('.hl-scheduler__nav button').all()

      // Switch first: the first unselected view is Day or Week in every story, and their headers
      // name the day or week, so each step changes them (a month or agenda header can stay put).
      const views = probe.locator('.hl-scheduler__views button')
      const target = views.locator('xpath=self::*[@aria-pressed="false"]').first()
      const label = (await target.textContent())!
      await target.click()
      await expect(views.filter({ hasText: label })).toHaveAttribute('aria-pressed', 'true')

      const initial = (await range.textContent())!
      await next!.click()
      await expect(range).not.toHaveText(initial)
      await previous!.click()
      await expect(range).toHaveText(initial)

      const nextBox = (await next!.boundingBox())!
      const previousBox = (await previous!.boundingBox())!
      if (story.rtl) {
        await expect(next!).toHaveText('‹')
        expect(nextBox.x, 'Next sits left of Previous under RTL').toBeLessThan(previousBox.x)
      } else {
        await expect(next!).toHaveText('›')
        expect(nextBox.x, 'Next sits right of Previous under LTR').toBeGreaterThan(previousBox.x)
      }
    })
  }
}
