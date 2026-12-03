import { expect, test, type Browser, type Page } from '@playwright/test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { openWithSubresourceRetry, readStoryIndex, type StoryIndex } from './navigation-resilience.ts'

// T-1317: the component Blueprint, one story per plate in a Blueprint folder under the component. The
// oracle is each module's authored specs/modules/ui/<module>/blueprint.json (its parts and measurement
// ids), the gallery catalog's projection titles, and the nine plate names written here. The numbers are
// not pinned: what is asserted is that the shared measuring script finds every authored part and
// measures the same values in both hosts.
type Projection = 'react' | 'blazor'
type Blueprint = { parts: Array<{ id: string }>; measure: Array<{ id: string }> }
type Result = { parts: Record<string, number>; values: Record<string, number>; missingSpecimens: string[]; unexpectedSpecimens: string[] }

const plates = ['A1 Anatomy', 'A2 API', 'A3 States', 'A4 Density and variants', 'A5 Screen sizes', 'B1 Usage', 'B2 Contract', 'B3 Behaviour', 'C1 Acceptance']
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const bases: Record<Projection, string> = {
  react: process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106',
  blazor: process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107',
}
const modules = readdirSync(resolve(repositoryRoot, 'specs/modules/ui'))
  .filter(id => existsSync(resolve(repositoryRoot, 'specs/modules/ui', id, 'blueprint.json')))
  .sort()
const read = <T,>(path: string) => JSON.parse(readFileSync(resolve(repositoryRoot, path), 'utf8')) as T

async function openPlate(page: Page, projection: Projection, index: StoryIndex, folder: string, name: string): Promise<Result> {
  const entry = Object.values(index.entries).find(item => item.type === 'story' && item.title === folder && item.name === name)
  expect(entry, `${projection}: ${folder} / ${name}`).toBeDefined()
  const plate = name.slice(0, 2)
  const ready = page.locator(`[data-bp-fill="${plate}:code"][data-bp-state="ready"]`)
  const peer = projection === 'react' ? bases.blazor : bases.react
  await openWithSubresourceRetry(page, `${bases[projection]}/iframe.html?id=${encodeURIComponent(entry!.id)}&viewMode=story&blueprintPeer=${encodeURIComponent(peer)}`, bases[projection],
    timeout => expect(ready).toBeAttached({ timeout }), 40_000)
  return JSON.parse((await ready.getAttribute('data-bp-result'))!) as Result
}

async function assertPeerMatch(page: Page, timeout = 100_000) {
  const measures = page.locator('[data-bp-fill="A1:measures"]')
  await expect.poll(() => measures.getAttribute('data-bp-peer'), { timeout }).toMatch(/^(match|differ|unreachable)$/)
  expect(await measures.getAttribute('data-bp-peer'), await measures.innerText()).toBe('match')
}

async function walkPlates(browser: Browser, projection: Projection, folder: string) {
  const page = await browser.newPage()
  const index = await readStoryIndex(page, projection, bases[projection])
  expect(Object.values(index.entries).filter(entry => entry.type === 'story' && entry.title === folder).map(entry => entry.name),
    `${projection}: the plate stories in the ${folder} folder, in order`).toEqual(plates)
  const results: Record<string, Result> = {}
  for (const name of plates.slice(1)) results[name] = await openPlate(page, projection, index, folder, name)
  // A1 last, so the page stays open on it for the cross-host comparison below.
  results[plates[0]] = await openPlate(page, projection, index, folder, plates[0])
  return { page, results }
}

for (const moduleId of modules) {
  test(`${moduleId} Blueprint plates are one story each in both galleries and A1 measures the same in each`, async ({ browser }) => {
    test.setTimeout(360_000)
    const blueprint = read<Blueprint>(`specs/modules/ui/${moduleId}/blueprint.json`)
    const titles = read<{ galleryInterface: { projectionTitles: Record<Projection, string> } }>(`gallery/scenarios/${moduleId}.json`).galleryInterface.projectionTitles
    const [react, blazor] = await Promise.all([walkPlates(browser, 'react', `${titles.react}/Blueprint`), walkPlates(browser, 'blazor', `${titles.blazor}/Blueprint`)])
    const measureIds = blueprint.measure.map(entry => entry.id).sort()
    for (const [projection, { results }] of [['react', react], ['blazor', blazor]] as const) {
      for (const name of plates) {
        expect(results[name].missingSpecimens, `${projection} ${name}: specimens blueprint.json names but the host did not draw`).toEqual([])
        expect(results[name].unexpectedSpecimens, `${projection} ${name}: specimens the host drew that blueprint.json does not name`).toEqual([])
      }
      const anatomy = results[plates[0]]
      for (const part of blueprint.parts) expect(anatomy.parts[part.id], `${projection}: part ${part.id} found in the anatomy specimen`).toBeGreaterThan(0)
      expect(Object.keys(anatomy.values).sort(), `${projection}: every authored measurement`).toEqual(measureIds)
      for (const id of measureIds) expect(Number.isFinite(anatomy.values[id]), `${projection}: ${id} is a number`).toBe(true)
    }
    expect(react.results[plates[0]].values, 'React and Blazor measure the same anatomy').toEqual(blazor.results[plates[0]].values)
    // The A1 plate compares itself with the other host, so a reader sees a divergence without running this test.
    for (const { page } of [react, blazor]) {
      await assertPeerMatch(page)
      await page.close()
    }
  })
}

test('openPlate names the opposite gallery origin', async ({ page }) => {
  await page.route('**/iframe.html**', route => route.fulfill({ contentType: 'text/html', body: '<div data-bp-fill="A1:code" data-bp-state="ready" data-bp-result="{}"></div>' }))
  const index: StoryIndex = { entries: { example: { id: 'example', title: 'Example/Blueprint', name: 'A1 Anatomy', type: 'story' } } }
  await openPlate(page, 'react', index, 'Example/Blueprint', 'A1 Anatomy')
  expect(new URL(page.url()).searchParams.get('blueprintPeer')).toBe(bases.blazor)
})

test('quoted authored specimen IDs do not stop a plate rendering', async ({ page }) => {
  const index = await readStoryIndex(page, 'react', bases.react)
  await page.route('**/blueprint/generated/hlp.ui.card.json', async route => {
    const response = await route.fetch()
    const data = await response.json()
    data.specimens.states[0].id = 'quoted"id'
    await route.fulfill({ response, json: data })
  })
  await openPlate(page, 'react', index, 'Platform/Card/Blueprint', 'A3 States')
})

test('replacing a blueprint root releases its style', async ({ page }) => {
  const index = await readStoryIndex(page, 'react', bases.react)
  await openPlate(page, 'react', index, 'Platform/Card/Blueprint', 'A3 States')
  await page.locator('[data-blueprint="hlp.ui.card"]').evaluate(root => {
    const replacement = root.cloneNode(true) as HTMLElement
    replacement.querySelector('[data-bp-fill="A3:code"]')?.removeAttribute('data-bp-state')
    root.replaceWith(replacement)
  })
  await expect(page.locator('[data-bp-fill="A3:code"]')).toHaveAttribute('data-bp-state', 'ready')
  await expect(page.locator('style[data-bp-style="hlp.ui.card"]')).toHaveCount(1)
})


test('unreachable peer failure includes the plate diagnostic', async ({ page }) => {
  test.setTimeout(110_000)
  await page.setContent('<div data-bp-fill="A1:measures" data-bp-peer="pending"></div>')
  await page.evaluate(() => setTimeout(() => { const el = document.querySelector('[data-bp-fill="A1:measures"]')!; el.setAttribute('data-bp-peer', 'unreachable'); el.textContent = 'Peer did not answer' }, 61_000))
  await expect(assertPeerMatch(page)).rejects.toThrow('Peer did not answer')
})
