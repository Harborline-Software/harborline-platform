import { expect, test, type Browser, type Page } from '@playwright/test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { openWithSubresourceRetry, readStoryIndex } from './navigation-resilience.ts'

// T-1317: the component Blueprint page. The oracle is each module's authored
// specs/modules/ui/<module>/blueprint.json (its parts and its measurement ids) and the gallery
// catalog's projection titles. The numbers are not pinned: what is asserted is that the shared
// measuring script finds every authored part and measures the same values in both hosts.
type Projection = 'react' | 'blazor'
type Blueprint = { parts: Array<{ id: string }>; measure: Array<{ id: string }>; specimens: Record<string, Array<{ id: string }>> }
type Result = { parts: Record<string, number>; values: Record<string, number>; missingSpecimens: string[]; unexpectedSpecimens: string[] }

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const bases: Record<Projection, string> = {
  react: process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106',
  blazor: process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107',
}
const modules = readdirSync(resolve(repositoryRoot, 'specs/modules/ui'))
  .filter(id => existsSync(resolve(repositoryRoot, 'specs/modules/ui', id, 'blueprint.json')))
  .sort()
const read = <T,>(path: string) => JSON.parse(readFileSync(resolve(repositoryRoot, path), 'utf8')) as T

async function openBlueprint(browser: Browser, projection: Projection, title: string): Promise<{ page: Page; result: Result }> {
  const page = await browser.newPage()
  const base = bases[projection]
  const index = await readStoryIndex(page, projection, base)
  const stories = Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === title)
  expect(stories[0]?.name, `${projection}: the first story under ${title}`).toBe('Blueprint')
  const measured = page.locator('[data-bp-fill="A1:measures"][data-bp-state="ready"]')
  await openWithSubresourceRetry(page, `${base}/iframe.html?id=${encodeURIComponent(stories[0]!.id)}&viewMode=story`, base,
    timeout => expect(measured).toBeAttached({ timeout }), 40_000)
  return { page, result: JSON.parse((await measured.getAttribute('data-bp-result'))!) as Result }
}

for (const moduleId of modules) {
  test(`${moduleId} Blueprint is the first story in both galleries and measures the same in each`, async ({ browser }) => {
    test.setTimeout(120_000)
    const blueprint = read<Blueprint>(`specs/modules/ui/${moduleId}/blueprint.json`)
    const titles = read<{ galleryInterface: { projectionTitles: Record<Projection, string> } }>(`gallery/scenarios/${moduleId}.json`).galleryInterface.projectionTitles
    const [react, blazor] = await Promise.all([openBlueprint(browser, 'react', titles.react), openBlueprint(browser, 'blazor', titles.blazor)])
    const measureIds = blueprint.measure.map(entry => entry.id).sort()
    for (const [projection, { result }] of [['react', react], ['blazor', blazor]] as const) {
      for (const part of blueprint.parts) expect(result.parts[part.id], `${projection}: part ${part.id} found in the anatomy specimen`).toBeGreaterThan(0)
      expect(Object.keys(result.values).sort(), `${projection}: every authored measurement`).toEqual(measureIds)
      for (const id of measureIds) expect(Number.isFinite(result.values[id]), `${projection}: ${id} is a number`).toBe(true)
      expect(result.missingSpecimens, `${projection}: specimens blueprint.json names but the host did not draw`).toEqual([])
      expect(result.unexpectedSpecimens, `${projection}: specimens the host drew that blueprint.json does not name`).toEqual([])
    }
    expect(react.result.values, 'React and Blazor measure the same anatomy').toEqual(blazor.result.values)
    // The page compares itself with the other host, so a reader sees a divergence without running this test.
    for (const { page } of [react, blazor]) {
      await expect(page.locator('[data-bp-fill="A1:measures"]')).toHaveAttribute('data-bp-peer', 'match', { timeout: 60_000 })
      await page.close()
    }
  })
}
