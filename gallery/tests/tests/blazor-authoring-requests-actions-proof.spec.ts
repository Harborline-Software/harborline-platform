import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const base = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, base).href)
  await page.getByText('Action', { exact: true }).click()
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { rows, frame: page.frameLocator('iframe[src*="iframe.html"]') }
}

async function expectSingleAction(rows: Locator, name: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

function value(row: Locator) {
  return row.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function expand(row: Locator) {
  await row.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  return row.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
}

function field(fields: Locator, name: string) {
  return fields.filter({ has: fields.page().locator('.action-name').getByText(name, { exact: true }) })
}

async function expectField(fields: Locator, name: string, contents: string | RegExp) {
  await expect(value(field(fields, name))).toHaveText(contents)
}

const currentReview = 'platform-data-exchange--current-review'

test('Blazor Data Exchange logs the changed definition with its source and replay policy', async ({ page }) => {
  const { frame, rows } = await openStory(page, currentReview)
  const name = frame.getByRole('textbox', { name: 'Definition name', exact: true })
  await expectStoryMounted(name)
  await expect(name).toHaveValue('Customer intake')
  await name.fill('December customer intake')
  await name.press('Tab')
  await expectSingleAction(rows, 'ValueChanged')
  const fields = await expand(rows)
  await expectField(fields, 'Name', '"December customer intake"')
  await expectField(fields, 'SourceCapability', '"files.csv"')
  await expectField(fields, 'ConnectorVersion', '"2.4.0"')
  await expectField(fields, 'ReplayPolicy', '"append_dedup"')
  await expect(name).toHaveValue('December customer intake')
})

test('Blazor Data Exchange discovers the two local customer columns', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-data-exchange--from-empty')
  await expectStoryMounted(frame.getByRole('button', { name: 'Discover source', exact: true }))
  await expect(frame.getByText('No source columns discovered.', { exact: true })).toBeVisible()
  await frame.getByRole('button', { name: 'Discover source', exact: true }).click()
  await expect(frame.getByRole('checkbox', { name: 'Include CustomerNumber', exact: true })).toBeChecked()
  await expect(frame.getByRole('checkbox', { name: 'Include Email', exact: true })).toBeChecked()
  await expectSingleAction(rows, 'DiscoverSource')
  await expect(value(rows)).toHaveCount(0)
})

for (const [button, callback] of [
  ['Create dry run', 'CreateDryRun'],
  ['Commit reviewed run', 'CommitReviewedRun'],
  ['Save draft', 'SaveDraft'],
]) {
  test('Blazor Data Exchange logs ' + callback + ' once for the current review', async ({ page }) => {
    const { frame, rows } = await openStory(page, currentReview)
    const evidence = frame.getByRole('group', { name: 'Persisted run evidence', exact: true })
    await expectStoryMounted(frame.getByRole('button', { name: button, exact: true }))
    await expect(evidence.getByText('dry-42', { exact: true })).toBeVisible()
    await frame.getByRole('button', { name: button, exact: true }).click()
    await expectSingleAction(rows, callback)
    await expect(value(rows)).toHaveCount(0)
    await expect(evidence.getByText('dry-42', { exact: true })).toBeVisible()
    await expect(evidence.getByText('Not committed', { exact: true })).toBeVisible()
    await expect(frame.getByRole('textbox', { name: 'Definition name', exact: true })).toHaveValue('Customer intake')
  })
}

const emptyList = /^\(0\)\s*\[\]$/

test('Blazor Report editor logs the removed parameter and preserves the report measure', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-report-authoring--report-draft')
  const remove = frame.getByRole('button', { name: 'Remove parameter count', exact: true })
  await expectStoryMounted(remove)
  await remove.click()
  await expect(remove).toHaveCount(0)
  await expect(frame.getByRole('button', { name: 'Remove measure finance.rent', exact: true })).toBeVisible()
  await expectSingleAction(rows, 'ValueChanged')
  const fields = await expand(rows)
  await expectField(fields, 'Tenant', '"tenant-r"')
  await expectField(fields, 'Key', '"report-a"')
  await expectField(fields, 'Version', '"1.0.0"')
  await expectField(fields, 'Parameters', emptyList)
})

test('Blazor Report editor requests creation of an empty report', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-report-authoring--from-empty')
  const create = frame.getByRole('button', { name: 'Create report', exact: true })
  await expectStoryMounted(create)
  await create.click()
  await expectSingleAction(rows, 'Created')
  const fields = await expand(rows)
  for (const key of ['Tenant', 'Key', 'Version']) await expectField(fields, key, '""')
  for (const key of ['Measures', 'Parameters']) await expectField(fields, key, emptyList)
  await expect(create).toBeVisible()
  await expect(frame.getByRole('textbox', { name: 'Report key', exact: true })).toHaveCount(0)
})

test('Blazor Rules editor logs the name of a new local draft', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-rule-authoring--author-from-empty')
  const name = frame.getByRole('textbox', { name: 'Rule name', exact: true })
  await expectStoryMounted(name)
  await expect(name).toHaveValue('')
  await name.fill('Inspection amount')
  await name.press('Tab')
  await expectSingleAction(rows, 'ValueChanged')
  const fields = await expand(rows)
  await expectField(fields, 'Name', '"Inspection amount"')
  await expectField(fields, 'Identity', '""')
  await expectField(fields, 'VersionSelection', '"Draft"')
  await expect(name).toHaveValue('Inspection amount')
})

test('Blazor Rules editor requests a preview of the stored amount check', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-rule-authoring--field-check-promotion')
  await expectStoryMounted(frame.getByRole('button', { name: 'Preview', exact: true }))
  await frame.getByRole('button', { name: 'Preview', exact: true }).click()
  await expectSingleAction(rows, 'OperationRequested')
  const fields = await expand(rows)
  await expectField(fields, 'Operation', '"preview"')
  await expectField(fields, 'Identity', '"amount-check"')
  await expectField(fields, 'ExpectedRevision', '""')
  await expectField(fields, 'Generation', '1')
  const draft = await expand(field(fields, 'Draft'))
  await expectField(draft, 'Name', '"Amount check"')
  await expectField(draft, 'Identity', '"amount-check"')
  await expect(frame.getByLabel('Stored rule reference', { exact: true })).toHaveText('self')
})

test('Blazor Rules editor adds one required amount check to the field catalogue', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-rule-authoring--field-presets')
  const required = frame.getByRole('checkbox', { name: 'Amount is required', exact: true })
  await expectStoryMounted(required)
  await expect(required).not.toBeChecked()
  await required.check()
  await expect(required).toBeChecked()
  await expect(frame.getByRole('button', { name: 'Edit Amount Required', exact: true })).toBeVisible()
  await expectSingleAction(rows, 'CatalogueChanged')
  const fields = await expand(rows)
  const rules = await expand(field(fields, 'Rules'))
  await expect(rules).toHaveCount(1)
  const rule = await expand(rules)
  await expectField(rule, 'Identity', '"field.amount.required"')
  await expectField(rule, 'Name', '"Amount Required"')
  await expectField(rule, 'VersionSelection', '"Draft"')
})

test('Blazor Schema Form emits the enabled Preview block intent for the berth draft', async ({ page }) => {
  const { frame, rows } = await openStory(page, 'platform-schema-form--host-refusals-and-intents')
  const form = frame.getByRole('form', { name: 'Berth booking draft', exact: true })
  const preview = form.getByRole('button', { name: 'Preview', exact: true })
  await expectStoryMounted(preview)
  await expect(preview).toBeEnabled()
  await preview.click()
  await expectSingleAction(rows, 'OnBlockAction')
  const fields = await expand(rows)
  await expectField(fields, 'IntentId', '"preview"')
  const label = await expand(field(fields, 'Label'))
  await expectField(label, 'DefaultLocale', '"en"')
  await expect(form.getByRole('textbox', { name: 'Berth name', exact: true })).toHaveValue('North quay berth with an unusually long display name')
})
