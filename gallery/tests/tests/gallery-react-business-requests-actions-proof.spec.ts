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

const exchangeStory = 'platform-data-exchange--current-review'
const exchange = 'DataExchangeAuthoringEditor.'

async function expectNoArgs(call: Locator, label: string) {
  // Storybook shows action metadata in place of the argument when invoked without arguments.
  await expect(await property(call, 'name')).toHaveText('name: "' + label + '"')
}

test('React Data Exchange emits the renamed local definition', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, exchangeStory)
  const name = frame.getByRole('textbox', { name: 'Definition name', exact: true })
  await expect(name).toHaveValue('Customer intake')
  await name.fill('December customer intake')
  const draft = call(exchange + 'onChange')
  await expect(await property(draft, 'name')).toHaveText('name: "December customer intake"')
  await expect(await property(draft, 'sourceCapability')).toHaveText('sourceCapability: "files.csv"')
  await expect(await property(draft, 'connectorVersion')).toHaveText('connectorVersion: "2.4.0"')
  await expect(await property(draft, 'replayPolicy')).toHaveText('replayPolicy: "append_dedup"')
  await expect(name).toHaveValue('December customer intake')
  await expect(tab).toHaveText('Actions1')
})

test('React Data Exchange discovers both local fixture columns', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, 'platform-data-exchange--from-empty')
  await expect(frame.getByText('No source columns discovered.', { exact: true })).toBeVisible()
  await frame.getByRole('button', { name: 'Discover source', exact: true }).click()
  await expect(frame.getByRole('checkbox', { name: 'Include CustomerNumber', exact: true })).toBeChecked()
  await expect(frame.getByRole('checkbox', { name: 'Include Email', exact: true })).toBeChecked()
  const label = exchange + 'onDiscoverSource'
  await expectNoArgs(call(label), label)
  await expect(tab).toHaveText('Actions1')
})

for (const [button, callback] of [
  ['Create dry run', 'onDryRun'],
  ['Commit reviewed run', 'onCommit'],
  ['Save draft', 'onSaveDraft'],
]) {
  test('React Data Exchange emits ' + callback + ' for the reviewed fixture', async ({ page }) => {
    const { frame, tab, call } = await openStory(page, exchangeStory)
    const evidence = frame.getByRole('group', { name: 'Persisted run evidence', exact: true })
    await expect(evidence.getByText('dry-42', { exact: true })).toBeVisible()
    await frame.getByRole('button', { name: button, exact: true }).click()
    const label = exchange + callback
    await expectNoArgs(call(label), label)
    await expect(evidence.getByText('Not committed', { exact: true })).toBeVisible()
    await expect(evidence.getByText('dry-42', { exact: true })).toBeVisible()
    await expect(tab).toHaveText('Actions1')
  })
}

test('React Schema Form changes and submits the selected local record', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, 'platform-schema-form--domain-driven-editors')
  const picker = frame.getByRole('combobox', { name: 'Record', exact: true })
  const candidate = frame.getByRole('region', { name: 'Selected candidate', exact: true })
  await picker.fill('3999')
  await expect(tab).toHaveText('Actions')
  await frame.getByRole('option', { name: '39999', exact: true }).click()
  await expect(candidate.getByText('39999', { exact: true })).toBeVisible()
  const change = call('SchemaForm.onChange')
  await expect(await property(change, 'record')).toHaveText('record: "39999"')
  await expect(await property(change, 'readOnlyStatus')).toHaveText('readOnlyStatus: "Approved"')
  await expect(tab).toHaveText('Actions1')

  await frame.getByRole('button', { name: 'Save request', exact: true }).click()
  const submit = call('SchemaForm.onSubmit')
  await expect(await property(submit, 'record')).toHaveText('record: "39999"')
  await expect(await property(submit, 'readOnlyStatus')).toHaveText('readOnlyStatus: "Approved"')
  await expect(candidate.getByRole('status')).toHaveText('Saved selected candidate.')
  await expect(tab).toHaveText('Actions2')
})

test('React Schema Form emits the edited arrival window in its values map', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, 'platform-schema-form--controls-and-structure')
  const window = frame.getByRole('textbox', { name: 'Arrival window', exact: true })
  await expect(window).toHaveValue('04:00–06:00')
  await window.fill('06:00–08:00')
  const values = call('SchemaForm.onValuesChange')
  await expect(await property(values, 'arrivalWindow')).toHaveText('arrivalWindow: "06:00–08:00"')
  await expect(await property(values, 'berthCode')).toHaveText('berthCode: "D-14"')
  await expect(window).toHaveValue('06:00–08:00')
  await expect(tab).toHaveText('Actions1')
})

test('React Schema Form emits the enabled Preview block intent', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, 'platform-schema-form--capture-refusals')
  await frame.getByRole('button', { name: 'Preview', exact: true }).click()
  const intent = call('SchemaForm.onBlockAction')
  await expect(await property(intent, 'kind')).toHaveText('kind: "intent"')
  await expect(await property(intent, 'intentId')).toHaveText('intentId: "preview"')
  const values = await property(await property(intent, 'label'), 'values')
  await expect(await property(values, 'en')).toHaveText('en: "Preview"')
  await expect(frame.getByRole('textbox', { name: 'Berth name', exact: true })).toBeEditable()
  await expect(tab).toHaveText('Actions1')
})

test('React View Runtime emits the activated Pier row ID', async ({ page }) => {
  const { frame, tab, call } = await openStory(page, 'platform-view-runtime--grid-definition')
  const grid = frame.getByRole('grid', { name: 'View results', exact: true })
  const asset = grid.locator('[data-row-id="a1"]').getByRole('gridcell', { name: 'Pier', exact: true })
  await expect(asset).toBeVisible()
  await asset.press('Enter')
  await expect(call('ViewRuntime.onRowActivate')).toHaveText(/^ViewRuntime\.onRowActivate\s*:\s*"a1"$/)
  await expect(asset).toBeFocused()
  await expect(tab).toHaveText('Actions1')
})
