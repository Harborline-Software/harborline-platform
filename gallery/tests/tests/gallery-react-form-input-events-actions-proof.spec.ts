import { expect, test, type Locator, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'
const chipStory = 'platform-chip--interactions'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { tab, frame, calls }
}

async function expectCall(calls: Locator, payload: string) {
  await expect(calls).toHaveCount(1)
  await expect(calls.getByText(payload, { exact: true })).toHaveCount(1)
}

async function expectEmptyArgs(calls: Locator, name: string) {
  await expect(calls).toHaveCount(1)
  const entry = calls.locator(':scope > [role="treeitem"]')
  await expect(entry).toHaveCount(1)
  const properties = entry.locator(':scope > [role="group"] > [role="treeitem"]')
  await expect(properties).toHaveCount(2)
  await expect(properties.getByText('args: undefined', { exact: true })).toHaveCount(1)
  await expect(properties.getByText(`name: "${name}"`, { exact: true })).toHaveCount(1)
}

test('React Chip logs selection and the separate removal request', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, chipStory)
  const chip = frame.getByRole('button', { name: 'Priority', exact: true })
  const remove = frame.getByRole('button', { name: 'Remove Priority', exact: true })
  const selections = calls('Chip.onSelectedChange')
  const removals = calls('Chip.onRemove')

  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()

  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(tab).toHaveText('Actions1')
  await expectCall(selections, 'true')
  await expect(removals).toHaveCount(0)
  await remove.click()

  await expect(chip).toBeVisible()
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(tab).toHaveText('Actions2')
  await expectCall(selections, 'true')
  await expectEmptyArgs(removals, 'Chip.onRemove')
})

test('React Input logs the controlled structure name once', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-input--defaults-and-host-attributes')
  const input = frame.getByRole('textbox', { name: 'Structure name', exact: true })

  await expect(input).toHaveValue('')
  await input.fill('Pier inspection')

  await expect(input).toHaveValue('Pier inspection')
  await expect(tab).toHaveText('Actions1')
  await expectCall(calls('Input.onChange'), '"Pier inspection"')
})

test('React Number Field logs the exact raw decimal string', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-number-field--defaults')
  const input = frame.getByRole('spinbutton', { name: 'Quantity', exact: true })

  await expect(input).toHaveValue('42.50')
  await input.fill('37.5')

  await expect(input).toHaveValue('37.5')
  await expect(tab).toHaveText('Actions1')
  await expectCall(calls('NumberField.onChange'), '"37.5"')
})

test('React Numeric Text Box logs focus, one numeric commit, and blur', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-numeric-text-box--editing-and-commit')
  const input = frame.getByRole('textbox', { name: 'Replacement cost', exact: true })
  const focus = calls('NumericTextBox.onFocus')
  const change = calls('NumericTextBox.onChange')
  const blur = calls('NumericTextBox.onBlur')

  await expect(input).toHaveValue('$1,234.50')
  await input.focus()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('1234.5')
  await expect(tab).toHaveText('Actions1')
  await expectEmptyArgs(focus, 'NumericTextBox.onFocus')
  await input.fill('87.25')
  await expect(input).toHaveValue('87.25')
  await expect(change).toHaveCount(0)
  await expect(frame.getByText('Requests: none', { exact: true })).toBeVisible()

  await input.press('Enter')
  await expect(input).toHaveValue('$87.25')
  await expect(frame.getByText('Requests: 87.25', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions2')
  await expectCall(change, '87.25')
  await expect(blur).toHaveCount(0)

  await input.press('Tab')
  await expect(frame.getByRole('button', { name: 'Increment', exact: true })).toBeFocused()
  await expect(input).toHaveValue('$87.25')
  await expect(frame.getByText('Requests: 87.25', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions3')
  await expectEmptyArgs(focus, 'NumericTextBox.onFocus')
  await expectCall(change, '87.25')
  await expectEmptyArgs(blur, 'NumericTextBox.onBlur')
})

test('React Radio Group logs one change and one reselect', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-radio-group--defaults')
  const group = frame.getByRole('radiogroup', { name: 'Billing cycle', exact: true })
  const monthly = group.getByRole('radio', { name: 'Monthly', exact: true })
  const quarterly = group.getByRole('radio', { name: 'Quarterly', exact: true })
  const changed = calls('RadioGroup.onChange')
  const reselected = calls('RadioGroup.onReselect')

  await expect(quarterly).toBeChecked()
  await expect(monthly).not.toBeChecked()
  await monthly.click()

  await expect(monthly).toBeChecked()
  await expect(quarterly).not.toBeChecked()
  await expect(tab).toHaveText('Actions1')
  await expectCall(changed, '"monthly"')
  await expect(reselected).toHaveCount(0)
  await monthly.click()

  await expect(monthly).toBeChecked()
  await expect(tab).toHaveText('Actions2')
  await expectCall(changed, '"monthly"')
  await expectCall(reselected, '"monthly"')
})

test('React Search Input publishes the ordinary query once after debounce', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-search-input--debounce-and-busy-state')
  const search = frame.getByRole('searchbox', { name: 'Search inspections…', exact: true })
  const output = frame.locator('output.hl-gallery-activation')

  await expect(search).toHaveValue('')
  await expect(output).toHaveText('Published: none')
  await search.fill('Pier inspection')

  await expect(output).toHaveText('Published: Pier inspection')
  await expect(search).toHaveValue('Pier inspection')
  await expect(search.locator('..')).toHaveAttribute('aria-busy', 'false')
  await expect(tab).toHaveText('Actions1')
  await expectCall(calls('SearchInput.onChange'), '"Pier inspection"')
})

test('React Switch Field logs one controlled Boolean request', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-switch-field--controlled-form-compatibility')
  const control = frame.getByRole('switch', { name: 'Show archived structures · md', exact: true })
  const output = frame.locator('output')

  await expect(control).toBeChecked()
  await expect(output).toHaveText('Requests: 0')
  await control.click()

  await expect(control).not.toBeChecked()
  await expect(output).toHaveText('Requests: 1')
  await expect(tab).toHaveText('Actions1')
  await expectCall(calls('SwitchField.onCheckedChange'), 'false')
})

test('React Text Area logs the notes and updates the character counter', async ({ page }) => {
  const { tab, frame, calls } = await openActions(page, 'platform-text-area--editing')
  const notes = frame.getByRole('textbox', { name: 'Inspection notes', exact: true })

  await expect(notes).toHaveValue('Observed surface corrosion near the north joint.')
  await notes.fill('Joint checked.')

  await expect(notes).toHaveValue('Joint checked.')
  await expect(frame.locator('.hl-text-area__counter')).toHaveText('14/160')
  await expect(tab).toHaveText('Actions1')
  await expectCall(calls('TextArea.onChange'), '"Joint checked."')
})
