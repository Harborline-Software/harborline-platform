import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'
const chipStory = 'platform-chip--selection-and-removal'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()

  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

async function expectAction(rows: Locator, name: string, payload?: string | RegExp) {
  const entry = rows.filter({ has: rows.page().locator('.action-name').getByText(name, { exact: true }) })
  const value = entry.locator(':scope > .action-log-content > .action-log-parent > .action-value')
  await expect(entry).toHaveCount(1)
  if (payload === undefined) {
    await expect(value).toHaveCount(0)
  } else {
    await expect(value).toHaveText(payload)
  }
  await expect(entry.locator('.action-repeat')).toHaveCount(0)
}

test('Blazor Chip logs selecting Priority once', async ({ page }) => {
  const { frame, rows } = await openActions(page, chipStory)
  const chip = frame.getByRole('button', { name: 'Priority', exact: true })

  await expectStoryMounted(chip)
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await chip.click()

  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'SelectedChanged', 'true')
})

test('Blazor Chip logs the separate Priority removal request once', async ({ page }) => {
  const { frame, rows } = await openActions(page, chipStory)
  const chip = frame.getByRole('button', { name: 'Priority', exact: true })
  const remove = frame.getByRole('button', { name: 'Remove Priority', exact: true })

  await expectStoryMounted(chip)
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
  await remove.click()

  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'OnRemove')
  await expect(chip).toBeVisible()
  await expect(chip).toHaveAttribute('aria-pressed', 'false')
})

test('Blazor Input logs the edited structure name once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-input--defaults-and-host-attributes')
  const input = frame.getByRole('textbox', { name: 'Structure name', exact: true })

  await expectStoryMounted(input)
  await expect(input).toHaveValue('')
  await input.fill('Pier inspection')

  await expect(input).toHaveValue('Pier inspection')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'ValueChanged', '"Pier inspection"')
})

test('Blazor Number Field logs raw decimal text as a string', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-number-field--raw-values-and-constraints')
  const input = frame.getByRole('spinbutton', { name: 'Quantity', exact: true })

  await expectStoryMounted(input)
  await expect(input).toHaveValue('42.50')
  await input.fill('37.5')

  await expect(input).toHaveValue('37.5')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'ValueChanged', '"37.5"')
})

test('Blazor Numeric Text Box logs focus, a single commit, and blur', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-numeric-text-box--editing-and-commit-order')
  const input = frame.getByRole('textbox', { name: 'Replacement cost', exact: true })
  const focused = /^\{\s*Type\s*:\s*"focus"\s*\}$/
  const amount = /^\{\s*Value\s*:\s*87\.25\s*\}$/

  await expectStoryMounted(input)
  await expect(input).toHaveValue('$1,234.50')
  await input.focus()
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('1234.5')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'Focused', focused)
  await input.fill('87.25')
  await expect(input).toHaveValue('87.25')
  await expect(frame.getByText('Requests: none', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(1)

  await input.press('Enter')
  await expect(input).toHaveValue('$87.25')
  await expect(frame.getByText('Requests: 87.25', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(2)
  await expectAction(rows, 'ValueChanged', amount)

  await input.press('Tab')
  await expect(frame.getByRole('button', { name: 'Increment', exact: true })).toBeFocused()
  await expect(input).toHaveValue('$87.25')
  await expect(frame.getByText('Requests: 87.25', { exact: true })).toBeVisible()
  await expect(rows).toHaveCount(3)
  await expectAction(rows, 'Focused', focused)
  await expectAction(rows, 'ValueChanged', amount)
  await expectAction(rows, 'Blurred', /^\{\s*Type\s*:\s*"blur"\s*\}$/)
})

test('Blazor Search Input publishes the edited query once', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-search-input--content-resilience')
  const input = frame.getByRole('searchbox', { name: 'Large number', exact: true })
  const search = input.locator('..')

  await expectStoryMounted(input)
  await expect(input).toHaveValue('1,284,905')
  await input.fill('1,285,000')

  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'ValueChanged', '"1,285,000"')
  await expect(input).toHaveValue('1,285,000')
  await expect(search).toHaveAttribute('aria-busy', 'false')
})

test('Blazor Text Area logs the notes and updates the character counter', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-text-area--editing-and-metadata')
  const input = frame.getByRole('textbox', { name: 'Inspection notes', exact: true })
  const counter = frame.locator('.hl-text-area__counter')

  await expectStoryMounted(input)
  await expect(input).toHaveValue('Observed surface corrosion near the north joint.')
  await input.fill('Joint checked.')

  await expect(input).toHaveValue('Joint checked.')
  await expect(counter).toHaveText('14/160')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'ValueChanged', '"Joint checked."')
})

test('Blazor Text Box logs the updated value through its controlled story', async ({ page }) => {
  const { frame, rows } = await openActions(page, 'platform-text-box--value-ownership-and-form-state')
  const input = frame.getByRole('textbox', { name: 'Structure name', exact: true })

  await expectStoryMounted(input)
  await expect(input).toHaveValue('Blueprint C-14')
  await input.fill('Blueprint C-15')

  await expect(input).toHaveValue('Blueprint C-15')
  await expect(rows).toHaveCount(1)
  await expectAction(rows, 'ValueChanged', '"Blueprint C-15"')
})
