import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

async function expectEntry(rows: Locator, name: string, payload: string) {
  const entry = rows.filter({ has: rows.page().locator('.action-name').getByText(name, { exact: true }) })
  await expect(entry).toHaveCount(1)
  await expect(entry.locator(':scope > .action-log-content > .action-log-parent > .action-value')).toHaveText(payload)
}

test('Blazor Capture Surface awaits its Submit result and accepts the saved revision', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-capture-surface--definition-draft-settlement')
  const surface = frame.locator('[data-capture-binding="definition"]')
  const form = surface.getByRole('form', { name: 'Inspection note', exact: true })
  const note = form.getByRole('textbox', { name: 'Note', exact: true })
  const payload = '{Identity:"inspection-17",Revision:"7",Generation:1,Values:{note:"West pier"}}'

  await expectStoryMounted(note)
  await expect(note).toHaveValue('North pier')
  await expect(surface).toHaveAttribute('data-generation', '0')
  await note.fill('West pier')
  await expectEntry(rows, 'OnChange', payload)
  await form.getByRole('button', { name: 'Submit', exact: true }).click()

  await expect(frame.getByText('Awaiting acceptance: West pier', { exact: true })).toBeVisible()
  const pending = form.getByRole('button', { name: 'Submitting…', exact: true })
  await expect(pending).toBeDisabled()
  await expect(pending).toHaveAttribute('aria-busy', 'true')
  await expect(rows).toHaveCount(2)
  await expectEntry(rows, 'Submit', payload)

  await frame.getByRole('button', { name: 'Accept draft', exact: true }).click()
  await expect(frame.getByText('Accepted draft: West pier', { exact: true })).toBeVisible()
  await expect(form.getByRole('button', { name: 'Submit', exact: true })).toBeEnabled()
  await frame.getByRole('button', { name: 'Load saved revision', exact: true }).click()

  await expect(surface).toHaveAttribute('data-generation', '2')
  await expect(surface.getByText('A newer revision arrived while you were editing.', { exact: true })).toHaveCount(0)
  await expect(note).toHaveValue('West pier')
  await expect(rows).toHaveCount(2)
  await expect(rows.locator('.action-name').getByText('OnSubmit', { exact: true })).toHaveCount(0)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Schema Form logs the selected candidate once per public callback', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-schema-form--domain-driven-editors')
  const form = frame.getByRole('form', { name: 'Resolved domain editors', exact: true })
  const record = form.getByRole('combobox', { name: 'Record', exact: true })
  const selected = frame.getByRole('region', { name: 'Selected candidate', exact: true })
  const payload = '{Values:{readOnlyStatus:"Approved",record:"39999"}}'

  await expectStoryMounted(record)
  await record.fill('3999')
  await expect(rows).toHaveCount(0)
  await frame.getByRole('option', { name: '39999', exact: true }).click()

  await expect(record).toHaveValue('39999')
  await expect(selected.getByText('39999', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(2)
  await expectEntry(rows, 'ValuesChanged', payload)
  await expectEntry(rows, 'OnValuesChange', payload)

  await form.getByRole('button', { name: 'Save request', exact: true }).click()
  await expect(selected.getByRole('status')).toHaveText('Saved selected candidate.')
  await expect(record).toHaveValue('39999')
  await expect(rows).toHaveCount(3)
  await expectEntry(rows, 'OnSubmit', payload)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})
