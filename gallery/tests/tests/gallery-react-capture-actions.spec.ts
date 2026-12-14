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

const captureStory = 'platform-capture-surface--record-bound-note'

async function expectCapture(node: Locator, note: string, generation: number) {
  await expect(await property(node, 'identity')).toHaveText('identity: "inspection-17"')
  await expect(await property(node, 'revision')).toHaveText('revision: "7"')
  await expect(await property(node, 'generation')).toHaveText('generation: ' + generation)
  await expect(await property(await property(node, 'values'), 'note')).toHaveText('note: "' + note + '"')
}

test('React Capture Surface emits the edited candidate at the next local generation', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, captureStory)
  const input = frame.getByRole('textbox', { name: 'Note', exact: true })
  await expect(input).toHaveValue('North pier')
  await input.fill('South pier')
  await expectCapture(call('CaptureSurface.onChange'), 'South pier', 1)
  await expect(input).toHaveValue('South pier')
  await expect(tab).toHaveText('Actions1')
})

test('React Capture Surface submits the current bound draft once and the host accepts it locally', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, captureStory)
  await frame.getByRole('textbox', { name: 'Note', exact: true }).fill('East pier')
  await expect(call('CaptureSurface.onChange')).toHaveCount(1)
  await expect(tab).toHaveText('Actions1')
  await frame.getByRole('button', { name: 'Submit', exact: true }).click()
  await expectCapture(call('CaptureSurface.onSubmit'), 'East pier', 1)
  await expect(frame.getByText('Saved locally: East pier', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions2')
})

test('React Capture Surface sends the preview intent and its bound draft as separate arguments', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, captureStory)
  await frame.getByRole('button', { name: 'Preview note', exact: true }).click()
  const args = call('CaptureSurface.onIntent')
  const intent = await property(args, '0')
  await expect(await property(intent, 'kind')).toHaveText('kind: "intent"')
  await expect(await property(intent, 'intentId')).toHaveText('intentId: "preview"')
  await expectCapture(await property(args, '1'), 'North pier', 0)
  await expect(frame.getByText('Preview: North pier', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

test('React Reactive Schema Form creates a local asset and selects the returned tag', async ({ page }) => {
  const { tab, frame, call } = await openStory(page, 'platform-reactive-schema-form--create-local-asset')
  const picker = frame.getByRole('form', { name: 'Asset assignment' }).getByRole('combobox')
  const entries = frame.getByRole('list', { name: 'Local asset register' }).getByRole('listitem')
  await expect(entries).toHaveText(['PUMP-01'])
  await expect(picker).toHaveValue('PUMP-01')
  await picker.fill('PUMP-02')
  await expect(tab).toHaveText('Actions')
  await frame.getByRole('option', { name: "Create asset 'PUMP-02'", exact: true }).click()

  const request = call('ReactiveSchemaForm.onRecordCreate')
  await expect(await property(request, 'fieldName')).toHaveText('fieldName: "asset"')
  await expect(await property(request, 'targetKind')).toHaveText('targetKind: "facility.asset"')
  await expect(await property(request, 'text')).toHaveText('text: "PUMP-02"')
  await expect(await property(call('ReactiveSchemaForm.onChange'), 'asset')).toHaveText('asset: "PUMP-02"')
  await expect(entries).toHaveText(['PUMP-01', 'PUMP-02'])
  await expect(picker).toHaveValue('PUMP-02')
  await expect(tab).toHaveText('Actions2')
})
