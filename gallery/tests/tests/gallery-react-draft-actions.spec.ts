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

test('React Document Authoring Screen emits the edited template and its local generation', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-document-authoring--invoice-template-screen')
  const name = frame.getByRole('textbox', { name: 'Template name', exact: true })
  await expect(name).toHaveValue('template.invoice')
  await name.fill('template.receipt')
  const args = call('DocumentAuthoringScreen.onDraftChange')
  await expect(await property(await property(args, '0'), 'name')).toHaveText('name: "template.receipt"')
  await expect(await property(args, '1')).toHaveText('1: 1')
  await expect(name).toHaveValue('template.receipt')
  await expect(tab).toHaveText('Actions1')
})

test('React Document Authoring Screen requests one sample preview and shows the fixture result', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-document-authoring--invoice-template-screen')
  await frame.getByRole('combobox', { name: 'Preview target', exact: true }).selectOption('example')
  await frame.getByRole('button', { name: 'Render preview', exact: true }).click()
  const request = call('DocumentAuthoringScreen.onPreview')
  await expect(await property(request, 'mode')).toHaveText('mode: "preview"')
  const target = await property(request, 'target')
  await expect(await property(target, 'kind')).toHaveText('kind: "sample"')
  await expect(await property(target, 'id')).toHaveText('id: "example"')
  await expect(frame.getByRole('region', { name: 'Document preview' })).toHaveText('Total: Not supplied')
  await expect(tab).toHaveText('Actions1')
})

test('React Report Authoring Screen creates a local draft and emits its edited key', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-report-authoring--create-and-edit-screen')
  await frame.getByRole('button', { name: 'Create report', exact: true }).click()
  const created = call('ReportAuthoringScreen.onCreate')
  await expect(await property(created, 'key')).toHaveText('key: ""')
  await expect(await property(created, 'tenant')).toHaveText('tenant: ""')
  await expect(await property(created, 'version')).toHaveText('version: ""')
  await expect(tab).toHaveText('Actions1')

  const key = frame.getByRole('textbox', { name: 'Report key', exact: true })
  await expect(key).toHaveValue('')
  await key.fill('inspection-summary')
  await expect(await property(call('ReportAuthoringScreen.onChange'), 'key')).toHaveText('key: "inspection-summary"')
  await expect(key).toHaveValue('inspection-summary')
  await expect(tab).toHaveText('Actions2')
})

test('React Booking Authoring Screen preserves the resource revision when changing its name', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-booking-authoring--pooled-resource-screen')
  const name = frame.getByRole('textbox', { name: 'Name', exact: true })
  await expect(name).toHaveValue('Training room')
  await name.fill('Inspection room')
  const event = call('BookingAuthoringScreen.onDraftChange')
  await expect(await property(event, 'generation')).toHaveText('generation: 1')
  const draft = await property(event, 'draft')
  await expect(await property(draft, 'expectedRevision')).toHaveText('expectedRevision: "1"')
  await expect(await property(await property(draft, 'body'), 'name')).toHaveText('name: "Inspection room"')
  await expect(name).toHaveValue('Inspection room')
  await expect(tab).toHaveText('Actions1')
})

test('React Layout Authoring Screen emits the change of layout medium', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-layout-authoring-editor--hosted-screen-layout')
  const medium = frame.getByRole('combobox', { name: 'Layout medium', exact: true })
  await expect(medium).toHaveValue('screen')
  await medium.selectOption('page')
  await expect(await property(call('LayoutAuthoringScreen.onChange'), 'medium')).toHaveText('medium: "page"')
  await expect(medium).toHaveValue('page')
  await expect(tab).toHaveText('Actions1')
})

test('React Record Type Draft Editor emits the chosen definition kind at generation one', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-record-type-draft-editor--from-empty')
  const kind = frame.getByRole('combobox', { name: 'Definition kind', exact: true })
  await expect(kind).toHaveValue('')
  await kind.selectOption('Records')
  const event = call('RecordTypeDraftEditor.onDraftChange')
  await expect(await property(event, 'generation')).toHaveText('generation: 1')
  await expect(await property(await property(event, 'draft'), 'definitionKind')).toHaveText('definitionKind: "Records"')
  await expect(frame.getByRole('textbox', { name: 'Record type name', exact: true })).toBeEditable()
  await expect(tab).toHaveText('Actions1')
})

test('React View Authoring Editor emits the selected record type', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-view-authoring-editor--inspection-list')
  const type = frame.getByRole('combobox', { name: 'Record type', exact: true })
  await expect(type).toHaveValue('')
  await type.selectOption('inspection')
  await expect(await property(call('ViewAuthoringEditor.onChange'), 'recordType')).toHaveText('recordType: "inspection"')
  await expect(type).toHaveValue('inspection')
  await expect(tab).toHaveText('Actions1')
})
