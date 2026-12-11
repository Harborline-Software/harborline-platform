import { expect, test, type Locator, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const call = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
    .locator(':scope > [role="treeitem"]')
  return { tab, frame, call }
}

// Read the actual inspector properties, including nested drafts and positional arguments.
async function property(node: Locator, key: string) {
  await expect(node).toHaveCount(1)
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  await expect(node).toHaveAttribute('aria-expanded', 'true')
  const ownName = node.page().locator(':scope > div > span:last-child > span:first-child')
    .and(node.page().getByText(key, { exact: true }))
  return node.locator(':scope > [role="group"] > [role="treeitem"]').filter({ has: ownName })
}

test('React Document Authoring Editor emits the edited template and its local generation', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-document-authoring--template-draft')
  const name = frame.getByRole('textbox', { name: 'Template name', exact: true })
  await expect(name).toHaveValue('template.invoice')
  await name.fill('template.receipt')
  const args = call('DocumentAuthoringEditor.onDraftChange')
  await expect(await property(await property(args, '0'), 'name')).toHaveText('name: "template.receipt"')
  await expect(await property(args, '1')).toHaveText('1: 1')
  await expect(name).toHaveValue('template.receipt')
  await expect(tab).toHaveText('Actions1')
})

test('React Document Authoring Editor requests one sample preview and shows the fixture result', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-document-authoring--template-draft')
  await frame.getByRole('combobox', { name: 'Preview target', exact: true }).selectOption('example')
  await frame.getByRole('button', { name: 'Render preview', exact: true }).click()
  const request = call('DocumentAuthoringEditor.onPreview')
  await expect(await property(request, 'mode')).toHaveText('mode: "preview"')
  const target = await property(request, 'target')
  await expect(await property(target, 'kind')).toHaveText('kind: "sample"')
  await expect(await property(target, 'id')).toHaveText('id: "example"')
  await expect(frame.getByRole('region', { name: 'Document preview' })).toHaveText('Total: Not supplied')
  await expect(tab).toHaveText('Actions1')
})

test('React Booking Authoring Editor preserves the resource revision when changing its name', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-booking-authoring--pooled-resource')
  const name = frame.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toHaveValue('Training room')
  await name.fill('Inspection room')
  const event = call('BookingAuthoringEditor.onDraftChange')
  await expect(await property(event, 'generation')).toHaveText('generation: 1')
  const draft = await property(event, 'draft')
  await expect(await property(draft, 'expectedRevision')).toHaveText('expectedRevision: "1"')
  await expect(await property(await property(draft, 'body'), 'name')).toHaveText('name: "Inspection room"')
  await expect(name).toHaveValue('Inspection room')
  await expect(tab).toHaveText('Actions1')
})

test('React Report Authoring Editor requests an empty report draft', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-report-authoring--from-empty')
  const create = frame.getByRole('button', { name: 'Create report', exact: true })
  await create.click()
  const event = call('ReportAuthoringEditor.onCreate')
  await expect(await property(event, 'tenant')).toHaveText('tenant: ""')
  await expect(await property(event, 'key')).toHaveText('key: ""')
  await expect(await property(event, 'version')).toHaveText('version: ""')
  await expect(await property(event, 'measures')).toHaveText('measures: Array(0)')
  await expect(await property(event, 'parameters')).toHaveText('parameters: Array(0)')
  // The story observes the request while retaining its empty editor.
  await expect(create).toBeVisible()
  await expect(frame.getByRole('textbox', { name: 'Report key', exact: true })).toHaveCount(0)
  await expect(tab).toHaveText('Actions1')
})

test('React Report Authoring Editor emits the edited report key', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-report-authoring--report-draft-story')
  const key = frame.getByRole('textbox', { name: 'Report key', exact: true })
  await expect(key).toHaveValue('report-a')
  await key.fill('inspection-summary')
  const event = call('ReportAuthoringEditor.onChange')
  await expect(await property(event, 'key')).toHaveText('key: "inspection-summary"')
  await expect(await property(event, 'tenant')).toHaveText('tenant: "tenant-r"')
  await expect(await property(event, 'version')).toHaveText('version: "1.0.0"')
  await expect(key).toHaveValue('inspection-summary')
  await expect(tab).toHaveText('Actions1')
})

test('React Scheduling Authoring Editor renames a bound schedule then creates an empty one', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-scheduling-authoring--bound-solver-and-module')
  const name = frame.getByRole('textbox', { name: 'Schedule name', exact: true })
  await expect(name).toHaveValue('Inspection')
  await name.fill('Room inspection')
  const event = call('SchedulingAuthoringEditor.onChange')
  await expect(await property(event, 'name')).toHaveText('name: "Room inspection"')
  await expect(await property(await property(event, 'starts'), 'target_id')).toHaveText('target_id: "forms.inspection"')
  await expect(name).toHaveValue('Room inspection')
  await expect(tab).toHaveText('Actions1')

  await frame.getByRole('button', { name: 'Create Schedule', exact: true }).click()
  await expect(call('SchedulingAuthoringEditor.onCreate')).toHaveText(/^SchedulingAuthoringEditor\.onCreate\s*:\s*\{\s*\}$/)
  await expect(name).toHaveValue('')
  await expect(tab).toHaveText('Actions2')
})

test('React Rules Authoring Editor requests a sample preview of the renamed field check', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-rule-authoring--field-check-promotion')
  const name = frame.getByRole('textbox', { name: 'Rule name', exact: true })
  await expect(name).toHaveValue('Amount check')
  await name.fill('Inspection amount')
  const changed = call('RulesAuthoringEditor.onChange')
  await expect(await property(changed, 'identity')).toHaveText('identity: "amount-check"')
  await expect(await property(changed, 'name')).toHaveText('name: "Inspection amount"')
  await expect(name).toHaveValue('Inspection amount')
  await expect(tab).toHaveText('Actions1')

  await frame.getByRole('button', { name: 'Preview', exact: true }).click()
  const request = call('RulesAuthoringEditor.onOperation')
  await expect(await property(request, 'operation')).toHaveText('operation: "preview"')
  await expect(await property(request, 'requestId')).toHaveText('requestId: "amount-check:open:preview:1"')
  await expect(await property(request, 'generation')).toHaveText('generation: 1')
  await expect(await property(request, 'identity')).toHaveText('identity: "amount-check"')
  await expect(await property(request, 'expectedRevision')).toHaveText('expectedRevision: ""')
  await expect(await property(await property(request, 'draft'), 'name')).toHaveText('name: "Inspection amount"')
  await expect(frame.getByLabel('Stored rule reference', { exact: true })).toHaveText('self')
  await expect(tab).toHaveText('Actions2')
})

test('React Rules Authoring Editor adds one required amount rule to the catalogue', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-rule-authoring--field-presets')
  const required = frame.getByRole('checkbox', { name: 'Amount is required', exact: true })
  await expect(required).not.toBeChecked()
  await required.check()
  const rules = await property(call('RulesAuthoringEditor.onCatalogueChange'), 'rules')
  await expect(rules.locator(':scope > div')).toHaveText(/^(?:▶\s*)?rules: Array\(1\)$/)
  const rule = await property(rules, '0')
  await expect(await property(rule, 'identity')).toHaveText('identity: "field.amount.required"')
  await expect(await property(rule, 'name')).toHaveText('name: "Amount Required"')
  const draft = await property(rule, 'draft')
  await expect(await property(draft, 'outputType')).toHaveText('outputType: "Required"')
  await expect(await property(draft, 'scopeTarget')).toHaveText('scopeTarget: "amount"')
  await expect(required).toBeChecked()
  await expect(tab).toHaveText('Actions1')
})
