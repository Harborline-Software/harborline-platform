import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'
const documentStory = 'actions-document-authoring--screen-template-draft'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

function actionValue(row: Locator) {
  return row.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function expectAction(rows: Locator, name: string) {
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText(name)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
}

async function expand(row: Locator) {
  await row.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  return row.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
}

function property(fields: Locator, name: string) {
  return fields.filter({ has: fields.page().locator('.action-name').getByText(name, { exact: true }) })
}

async function expectProperty(fields: Locator, name: string, value: string) {
  await expect(actionValue(property(fields, name))).toHaveText(value)
}

async function readBody(fields: Locator): Promise<unknown> {
  return JSON.parse(JSON.parse(await actionValue(property(fields, 'BodyJson')).innerText()))
}

test('Blazor Booking screen forwards the resource draft edit once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-booking-authoring--pooled-resource-screen')
  const form = frame.getByRole('form', { name: 'Booking definition draft', exact: true })
  const name = form.getByRole('textbox', { name: 'Name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('Training room')
  await name.fill('Training room west')
  await name.press('Tab')

  await expect(form).toHaveAttribute('data-generation', '1')
  await expect(name).toHaveValue('Training room west')
  await expectAction(rows, 'DraftChanged')
  const fields = await expand(rows)
  await expectProperty(fields, 'Identity', '"resource.training-room"')
  await expectProperty(fields, 'VersionId', '"1.0.0"')
  await expectProperty(fields, 'ExpectedRevision', '"1"')
  await expectProperty(fields, 'Generation', '1')
  expect(await readBody(fields)).toMatchObject({ name: 'Training room west', capacity_kind: 'pool', pool_size: 2 })
})

test('Blazor Document screen forwards a template edit once', async ({ page }) => {
  const { frame, rows } = await openActions(page, documentStory)
  const name = frame.getByRole('textbox', { name: 'Template name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('template.invoice')
  await name.fill('template.harbor-invoice')

  await expect(name).toHaveValue('template.harbor-invoice')
  await expectAction(rows, 'DraftChanged')
  const fields = await expand(rows)
  await expectProperty(fields, 'Generation', '1')
  const draft = await expand(property(fields, 'Draft'))
  await expectProperty(draft, 'Name', '"template.harbor-invoice"')
  await expectProperty(draft, 'DocumentType', '"invoice"')
})

test('Blazor Document screen forwards the sample preview and renders the reply', async ({ page }) => {
  const { frame, rows } = await openActions(page, documentStory)
  const form = frame.getByRole('form', { name: 'Document template draft', exact: true })

  await expectStoryMounted(form.getByRole('combobox', { name: 'Preview source', exact: true }))
  await expect(form.getByRole('combobox', { name: 'Preview source', exact: true })).toHaveValue('sample')
  await form.getByRole('combobox', { name: 'Preview target', exact: true }).selectOption({ label: 'Example invoice (sample)' })
  await expect(rows).toHaveCount(0)
  await form.getByRole('button', { name: 'Render preview', exact: true }).click()

  await expectAction(rows, 'Preview')
  const request = await expand(rows)
  await expectProperty(request, 'Mode', '"preview"')
  const draft = await expand(property(request, 'Draft'))
  await expectProperty(draft, 'Name', '"template.invoice"')
  await expectProperty(draft, 'DocumentType', '"invoice"')
  const locale = await expand(property(draft, 'Locale'))
  await expectProperty(locale, 'Kind', '"fixed"')
  await expectProperty(locale, 'Tag', '"fr-FR"')
  const blocks = await expand(property(draft, 'Blocks'))
  await expect(blocks).toHaveCount(1)
  const block = await expand(blocks)
  await expectProperty(block, 'Id', '"block-1"')
  await expectProperty(block, 'BreakInside', '"avoid_page"')
  const lines = await expand(property(block, 'Lines'))
  await expect(lines).toHaveCount(1)
  const runs = await expand(property(await expand(lines), 'Runs'))
  await expect(runs).toHaveCount(2)
  const fieldRun = await expand(runs.nth(1))
  await expectProperty(fieldRun, 'FieldPath', '"record.total"')
  await expectProperty(fieldRun, 'Fallback', '"Not supplied"')

  const pageFlow = await expand(property(request, 'PageFlow'))
  const flowBlocks = await expand(property(pageFlow, 'Blocks'))
  await expect(flowBlocks).toHaveCount(1)
  const flowBlock = await expand(flowBlocks)
  await expectProperty(flowBlock, 'Id', '"block-1"')
  await expectProperty(flowBlock, 'PageVariant', '"first"')
  await expectProperty(flowBlock, 'Content', '"Host contract fixture"')
  const target = await expand(property(request, 'Target'))
  await expectProperty(target, 'Kind', '"sample"')
  await expectProperty(target, 'Id', '"example"')
  await expect(form.getByRole('region', { name: 'Document preview', exact: true })).toHaveText('Total: Not supplied')
  await expect(form.getByRole('status')).toHaveText('Preview only. No document issued.')
})

test('Blazor Report screen forwards creation and opens an empty draft', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-report-authoring--screen-from-empty')
  const create = frame.getByRole('button', { name: 'Create report', exact: true })

  await expectStoryMounted(create)
  await create.click()

  await expect(create).toHaveCount(0)
  const report = frame.getByRole('region', { name: 'Report authoring', exact: true })
  await expect(report.getByRole('textbox', { name: 'Report key', exact: true })).toHaveValue('')
  await expectAction(rows, 'Created')
  const fields = await expand(rows)
  await expectProperty(fields, 'Tenant', '""')
  await expectProperty(fields, 'Key', '""')
  await expectProperty(fields, 'Version', '""')
  await expect(actionValue(property(fields, 'Measures'))).toHaveText(/^\(0\)\s*\[\]$/)
  await expect(actionValue(property(fields, 'Parameters'))).toHaveText(/^\(0\)\s*\[\]$/)
})

test('Blazor Report screen forwards an edited report key once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'actions-report-authoring--screen-report-draft')
  const report = frame.getByRole('region', { name: 'Report authoring', exact: true })
  const key = report.getByRole('textbox', { name: 'Report key', exact: true })

  await expectStoryMounted(key)
  await expect(key).toHaveValue('report-a')
  await key.fill('report-inspection')
  await key.press('Tab')

  await expect(key).toHaveValue('report-inspection')
  await expect(report.getByRole('button', { name: 'Remove measure finance.rent', exact: true })).toBeVisible()
  await expectAction(rows, 'ValueChanged')
  const fields = await expand(rows)
  await expectProperty(fields, 'Tenant', '"tenant-r"')
  await expectProperty(fields, 'Key', '"report-inspection"')
  await expectProperty(fields, 'Version', '"1.0.0"')
})

for (const [surface, story] of [
  ['editor', 'platform-layout-authoring--layout-draft'],
  ['screen', 'platform-layout-authoring--screen-layout-draft'],
]) {
  test(`Blazor Layout ${surface} logs the medium change and displays page controls`, async ({ page }) => {
    const { frame, rows } = await openActions(page, story)
    const medium = frame.getByRole('combobox', { name: 'Layout medium', exact: true })
    const addRun = frame.getByRole('button', { name: 'Add page run', exact: true })

    await expectStoryMounted(medium)
    await expect(medium).toHaveValue('screen')
    await expect(addRun).toHaveCount(0)
    await medium.selectOption('page')

    await expect(medium).toHaveValue('page')
    await expect(addRun).toBeVisible()
    await expectAction(rows, 'ValueChanged')
    const fields = await expand(rows)
    await expectProperty(fields, 'Name', '"Inspection layout"')
    await expectProperty(fields, 'Medium', '"page"')
  })
}

test('Blazor Records editor logs the renamed type and preserves its revision', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-records-authoring--record-type-draft')
  const name = frame.getByRole('textbox', { name: 'Record type name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('Inspection')
  await name.fill('Harbor inspection')
  await name.press('Tab')

  await expect(name).toHaveValue('Harbor inspection')
  await expect(frame.getByLabel('Expected revision', { exact: true })).toHaveText('7')
  await expectAction(rows, 'DraftChanged')
  const fields = await expand(rows)
  await expectProperty(fields, 'Identity', '"eam.inspection"')
  await expectProperty(fields, 'VersionId', '"1.0.0"')
  await expectProperty(fields, 'ExpectedRevision', '"7"')
  await expectProperty(fields, 'Generation', '1')
  expect(await readBody(fields)).toEqual({ name: 'Harbor inspection', fields: [] })
})

test('Blazor View editor logs the grid density change once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-view-authoring--inspection-grid')
  const density = frame.getByRole('combobox', { name: 'Density', exact: true })

  await expectStoryMounted(density)
  await expect(density).toHaveValue('standard')
  await density.selectOption('compact')

  await expect(density).toHaveValue('compact')
  await expect(frame.getByRole('combobox', { name: 'Record type', exact: true })).toHaveValue('eam.inspection')
  await expectAction(rows, 'ValueChanged')
  const fields = await expand(rows)
  await expectProperty(fields, 'Name', '"Inspection grid"')
  await expectProperty(fields, 'RecordType', '"eam.inspection"')
  await expectProperty(fields, 'ViewKind', '"grid"')
  await expectProperty(fields, 'Density', '"compact"')
})

test('Blazor Layout Runtime logs one submit request from the inspection plan', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-layout-runtime--inspection-submit-request')
  const layout = frame.locator('[data-fragmentainer="screen"]')

  await expectStoryMounted(layout)
  await expect(layout).toHaveAttribute('data-definition-source', '{"definitionId":"inspection","definitionVersionId":"version-7"}')
  await expect(frame.getByRole('status')).toHaveCount(0)
  await layout.getByRole('button', { name: 'Submit', exact: true }).click()

  await expect(frame.getByRole('status')).toHaveText('Inspection submission requested.')
  await expectAction(rows, 'OnSubmit')
  await expect(actionValue(rows)).toHaveCount(0)
})
