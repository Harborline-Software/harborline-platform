import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openCapture(page: Page) {
  await page.goto(new URL('/?path=/story/platform-capture-surface--record-bound-note', blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const form = frame.getByRole('form', { name: 'Inspection note', exact: true })
  const input = form.getByRole('textbox', { name: 'Note', exact: true })
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expectStoryMounted(input)
  await expect(input).toHaveValue('North pier')
  await expect(rows).toHaveCount(0)
  return { frame, form, input, rows }
}

function namedRow(rows: Locator, name: string) {
  const label = rows.page().locator('.action-name').getByText(name, { exact: true })
  return rows.filter({ has: label })
}

function value(row: Locator) {
  return row.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function expand(row: Locator) {
  await row.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  return row.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
}

function capturePayload(note: string, generation: number) {
  return `{Identity:"inspection-17",Revision:"7",Generation:${generation},Values:{note:"${note}"}}`
}

test('Blazor Capture Surface logs the edited draft once', async ({ page }) => {
  const { input, rows } = await openCapture(page)
  await input.fill('South pier')

  await expect(input).toHaveValue('South pier')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('OnChange')
  await expect(value(rows)).toHaveText(capturePayload('South pier', 1))
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Capture Surface logs the current draft in its submit request', async ({ page }) => {
  const { frame, form, input, rows } = await openCapture(page)
  await input.fill('East pier')
  await expect(rows).toHaveCount(1)
  await expect(value(namedRow(rows, 'OnChange'))).toHaveText(capturePayload('East pier', 1))

  await form.getByRole('button', { name: 'Submit', exact: true }).click()

  await expect(frame.getByText('Submit requested: East pier', { exact: true })).toBeVisible()
  await expect(input).toHaveValue('East pier')
  await expect(rows).toHaveCount(2)
  await expect(namedRow(rows, 'OnChange')).toHaveCount(1)
  const submit = namedRow(rows, 'OnSubmit')
  await expect(submit).toHaveCount(1)
  await expect(value(submit)).toHaveText(capturePayload('East pier', 1))
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('Blazor Capture Surface logs the preview intent and its bound draft', async ({ page }) => {
  const { frame, form, input, rows } = await openCapture(page)
  await form.getByRole('button', { name: 'Preview note', exact: true }).click()

  await expect(frame.getByText('Preview: North pier', { exact: true })).toBeVisible()
  await expect(input).toHaveValue('North pier')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('OnIntent')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
  const intent = await expand(rows)
  await expect(value(namedRow(intent, 'Change'))).toHaveText(capturePayload('North pier', 0))
  const action = await expand(namedRow(intent, 'Action'))
  await expect(value(namedRow(action, 'IntentId'))).toHaveText('"preview"')
})
