import { expect, test, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'
const reactiveStory = 'platform-reactive-schema-form--edit-and-preview'

async function openStory(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { tab, calls, frame: page.frameLocator('#storybook-preview-iframe') }
}

test('React Guided Expression Editor emits the edited typed literal once', async ({ page }) => {
  const { frame, calls, tab } = await openStory(page, 'platform-guided-expression-editor--default-value')
  const input = frame.getByRole('textbox', { name: 'Default value literal value' })
  await expect(input).toHaveValue('Draft')
  await input.fill('Reviewed')
  const change = calls('GuidedExpressionEditor.onChange')
  await expect(change).toHaveCount(1)
  await expect(change).toContainText('kind: "Literal"')
  await expect(change).toContainText('valueType: "Text"')
  await expect(change).toContainText('value: "Reviewed"')
  await expect(input).toHaveValue('Reviewed')
  await expect(tab).toHaveText('Actions1')
})

test('React Layout Authoring Editor emits the renamed screen draft once', async ({ page }) => {
  const { frame, calls, tab } = await openStory(page, 'platform-layout-authoring-editor--screen-layout')
  const name = frame.getByRole('textbox', { name: 'Layout name', exact: true })
  await expect(name).toHaveValue('')
  await name.fill('Inspection summary')
  const change = calls('LayoutAuthoringEditor.onChange')
  await expect(change).toHaveCount(1)
  await expect(change).toContainText('name: "Inspection summary"')
  await expect(change).toContainText('medium: "screen"')
  await expect(name).toHaveValue('Inspection summary')
  await expect(tab).toHaveText('Actions1')
})

test('React Reactive Schema Form emits the edited candidate map once', async ({ page }) => {
  const { frame, calls, tab } = await openStory(page, reactiveStory)
  const note = frame.getByRole('textbox', { name: 'Note', exact: true })
  await expect(note).toHaveValue('North pier')
  await note.fill('South pier')
  const change = calls('ReactiveSchemaForm.onChange')
  await expect(change).toHaveCount(1)
  await expect(change).toContainText('note: "South pier"')
  await expect(note).toHaveValue('South pier')
  await expect(tab).toHaveText('Actions1')
})

test('React Reactive Schema Form submits the current candidate map once', async ({ page }) => {
  const { frame, calls, tab } = await openStory(page, reactiveStory)
  await frame.getByRole('textbox', { name: 'Note', exact: true }).fill('East pier')
  await expect(tab).toHaveText('Actions1')
  await frame.getByRole('button', { name: 'Submit note', exact: true }).click()
  const submit = calls('ReactiveSchemaForm.onSubmit')
  await expect(submit).toHaveCount(1)
  await expect(submit).toContainText('note: "East pier"')
  await expect(frame.getByLabel('Inspection feedback')).toHaveText('Submitted: East pier')
  await expect(tab).toHaveText('Actions2')
})

test('React Reactive Schema Form emits one preview intent and keeps the form editable', async ({ page }) => {
  const { frame, calls, tab } = await openStory(page, reactiveStory)
  await frame.getByRole('button', { name: 'Preview note', exact: true }).click()
  const intent = calls('ReactiveSchemaForm.onBlockAction')
  await expect(intent).toHaveCount(1)
  await expect(intent).toContainText('kind: "intent"')
  await expect(intent).toContainText('intentId: "preview"')
  await expect(frame.getByLabel('Inspection feedback')).toHaveText('Preview: North pier')
  await expect(frame.getByRole('textbox', { name: 'Note', exact: true })).toBeEditable()
  await expect(tab).toHaveText('Actions1')
})
