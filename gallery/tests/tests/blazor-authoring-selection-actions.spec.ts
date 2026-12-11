import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'
const documentDraftStory = 'platform-document-authoring--template-draft'
const boundScheduleStory = 'platform-scheduling-authoring--bound-solver-and-module'
const radioStory = 'platform-radio-group--selection-and-descriptions'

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

async function expandAction(row: Locator) {
  await row.locator(':scope > .action-log-content > .action-log-parent > .action-args-node').click()
  return row.locator(':scope > .action-log-content > .action-log-children > .action-log-line')
}

function property(page: Page, fields: Locator, name: string) {
  const label = page.locator('.action-name').getByText(name, { exact: true })
  return fields.filter({ has: label })
}

async function readJsonProperty(page: Page, fields: Locator, name: string): Promise<unknown> {
  const serialized = await actionValue(property(page, fields, name)).innerText()
  return JSON.parse(JSON.parse(serialized))
}

test('Blazor Booking authoring logs the edited resource draft', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-booking-authoring--pooled-resource')
  const form = frame.getByRole('form', { name: 'Booking definition draft', exact: true })
  const name = form.getByRole('textbox', { name: 'Name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('Training room')
  await name.fill('Training room east')
  await name.press('Tab')
  await expect(form).toHaveAttribute('data-generation', '1')
  await expect(name).toHaveValue('Training room east')
  await expectAction(rows, 'DraftChanged')

  const fields = await expandAction(rows)
  await expect(actionValue(property(page, fields, 'Identity'))).toHaveText('"resource.training-room"')
  await expect(actionValue(property(page, fields, 'VersionId'))).toHaveText('"1.0.0"')
  await expect(actionValue(property(page, fields, 'ExpectedRevision'))).toHaveText('"1"')
  await expect(actionValue(property(page, fields, 'Generation'))).toHaveText('1')
  expect(await readJsonProperty(page, fields, 'BodyJson')).toMatchObject({
    name: 'Training room east',
    capacity_kind: 'pool',
    pool_size: 2,
  })
})

test('Blazor Document authoring logs the edited template name', async ({ page }) => {
  const { frame, rows } = await openActions(page, documentDraftStory)
  const name = frame.getByRole('textbox', { name: 'Template name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('template.invoice')
  await name.fill('template.inspection')
  await expect(name).toHaveValue('template.inspection')
  await expectAction(rows, 'DraftChanged')
  const fields = await expandAction(rows)
  await expect(actionValue(property(page, fields, 'Generation'))).toHaveText('1')
  const draft = await expandAction(property(page, fields, 'Draft'))
  await expect(actionValue(property(page, draft, 'Name'))).toHaveText('"template.inspection"')
  await expect(actionValue(property(page, draft, 'DocumentType'))).toHaveText('"invoice"')
})

test('Blazor Document authoring logs the sample preview request and renders its result', async ({ page }) => {
  const { frame, rows } = await openActions(page, documentDraftStory)
  const form = frame.getByRole('form', { name: 'Document template draft', exact: true })

  await expectStoryMounted(form.getByRole('combobox', { name: 'Preview source', exact: true }))
  await expect(form.getByRole('combobox', { name: 'Preview source', exact: true })).toHaveValue('sample')
  await form.getByRole('combobox', { name: 'Preview target', exact: true }).selectOption({ label: 'Example invoice (sample)' })
  await expect(rows).toHaveCount(0)
  await form.getByRole('button', { name: 'Render preview', exact: true }).click()

  await expectAction(rows, 'Preview')
  const request = await expandAction(rows)
  await expect(actionValue(property(page, request, 'Mode'))).toHaveText('"preview"')
  const draft = await expandAction(property(page, request, 'Draft'))
  await expect(actionValue(property(page, draft, 'Name'))).toHaveText('"template.invoice"')
  await expect(actionValue(property(page, draft, 'DocumentType'))).toHaveText('"invoice"')
  const locale = await expandAction(property(page, draft, 'Locale'))
  await expect(actionValue(property(page, locale, 'Kind'))).toHaveText('"fixed"')
  await expect(actionValue(property(page, locale, 'Tag'))).toHaveText('"fr-FR"')
  const blocks = await expandAction(property(page, draft, 'Blocks'))
  await expect(blocks).toHaveCount(1)
  const block = await expandAction(blocks)
  await expect(actionValue(property(page, block, 'Id'))).toHaveText('"block-1"')
  await expect(actionValue(property(page, block, 'BreakInside'))).toHaveText('"avoid_page"')
  const lines = await expandAction(property(page, block, 'Lines'))
  await expect(lines).toHaveCount(1)
  const runs = await expandAction(property(page, await expandAction(lines), 'Runs'))
  await expect(runs).toHaveCount(2)
  const fieldRun = await expandAction(runs.nth(1))
  await expect(actionValue(property(page, fieldRun, 'FieldPath'))).toHaveText('"record.total"')
  await expect(actionValue(property(page, fieldRun, 'Fallback'))).toHaveText('"Not supplied"')

  const pageFlow = await expandAction(property(page, request, 'PageFlow'))
  const flowBlocks = await expandAction(property(page, pageFlow, 'Blocks'))
  await expect(flowBlocks).toHaveCount(1)
  const flowBlock = await expandAction(flowBlocks)
  await expect(actionValue(property(page, flowBlock, 'Id'))).toHaveText('"block-1"')
  await expect(actionValue(property(page, flowBlock, 'PageVariant'))).toHaveText('"first"')
  await expect(actionValue(property(page, flowBlock, 'Content'))).toHaveText('"Host contract fixture"')
  const target = await expandAction(property(page, request, 'Target'))
  await expect(actionValue(property(page, target, 'Kind'))).toHaveText('"sample"')
  await expect(actionValue(property(page, target, 'Id'))).toHaveText('"example"')
  await expect(form.getByRole('region', { name: 'Document preview', exact: true })).toHaveText('Total: Not supplied')
  await expect(form.getByRole('status')).toHaveText('Preview only. No document issued.')
})

test('Blazor Scheduling authoring logs the edited schedule and retained solver', async ({ page }) => {
  const { frame, rows } = await openActions(page, boundScheduleStory)
  const name = frame.getByRole('textbox', { name: 'Schedule name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('Inspection')
  await name.fill('Inspection follow-up')
  await name.press('Tab')
  await expect(name).toHaveValue('Inspection follow-up')
  await expectAction(rows, 'ValueChanged')
  const fields = await expandAction(rows)
  expect(await readJsonProperty(page, fields, 'Json')).toMatchObject({
    name: 'Inspection follow-up',
    problem_class: 'Project',
    solver: { backend_id: 'prototype.exhaustive-proof.v2', work_budget: 10 },
  })
})

test('Blazor Scheduling authoring logs the request for an empty draft', async ({ page }) => {
  const { frame, rows } = await openActions(page, boundScheduleStory)
  const name = frame.getByRole('textbox', { name: 'Schedule name', exact: true })

  await expectStoryMounted(name)
  await expect(name).toHaveValue('Inspection')
  await frame.getByRole('button', { name: 'Create Schedule', exact: true }).click()
  await expect(name).toHaveValue('')
  await expectAction(rows, 'CreateRequested')
  await expect(actionValue(rows)).toHaveText('{Json:"{}"}')
})

test('Blazor Radio Group logs a new selection request', async ({ page }) => {
  const { frame, rows } = await openActions(page, radioStory)
  const group = frame.getByRole('radiogroup', { name: 'Billing cycle', exact: true })
  await expectStoryMounted(group.getByRole('radio', { name: 'Quarterly', exact: true }))
  await expect(group.getByRole('radio', { name: 'Quarterly', exact: true })).toBeChecked()

  await group.getByRole('radio', { name: 'Monthly', exact: true }).click()
  await expectAction(rows, 'ValueChanged')
  await expect(actionValue(rows)).toHaveText('"monthly"')
})

test('Blazor Radio Group logs activating the already selected option', async ({ page }) => {
  const { frame, rows } = await openActions(page, radioStory)
  const item = frame.getByRole('radiogroup', { name: 'Billing cycle', exact: true })
    .getByRole('radio', { name: 'Quarterly', exact: true })
  await expectStoryMounted(item)
  await expect(item).toBeChecked()

  await item.click()
  await expectAction(rows, 'OnReselect')
  await expect(actionValue(rows)).toHaveText('"quarterly"')
  await expect(item).toBeChecked()
})
