import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted } from './navigation-resilience.ts'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'
const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

async function openReact(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const panel = page.getByRole('tabpanel')
  const calls = (name: string) => panel.getByRole('tree').filter({ has: page.getByText(name, { exact: true }) })
  return { tab, frame, calls }
}

async function openBlazor(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, blazorBase).href)
  await page.getByText('Action', { exact: true }).click()
  const frame = page.frameLocator('iframe[src*="iframe.html"]')
  const rows = page.locator('.actions-panel-scroll-window > .action-log-line')
  await expect(rows).toHaveCount(0)
  return { frame, rows }
}

function withPayload(calls: Locator, payload: string) {
  return calls.filter({ has: calls.page().getByText(payload, { exact: true }) })
}

function blazorValues(rows: Locator) {
  return rows.locator(':scope > .action-log-content > .action-log-parent > .action-value')
}

async function activateDisabled(page: Page, checkbox: Locator) {
  await expect(checkbox).toBeDisabled()
  await expect(checkbox).toBeChecked()
  await checkbox.scrollIntoViewIfNeeded()
  const box = await checkbox.boundingBox()
  if (!box) throw new Error('Expected the disabled example to have a visible bounding box')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(checkbox).toBeChecked()
}

async function payloadProperty(node: Locator, key: string) {
  await expect(node).toHaveCount(1)
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  await expect(node).toHaveAttribute('aria-expanded', 'true')
  const label = node.page().locator(':scope > div > span:last-child > span:first-child')
    .and(node.page().getByText(key, { exact: true }))
  return node.locator(':scope > [role="group"] > [role="treeitem"]').filter({ has: label })
}

test('React Check Box logs named false and true calls and leaves the disabled example silent', async ({ page }) => {
  const defaults = await openReact(page, 'platform-check-box--defaults')
  const toggle = defaults.frame.getByRole('checkbox', { name: 'Include record', exact: true })
  const changes = defaults.calls('CheckBox.onChange')

  await expect(toggle).toBeChecked()
  await expect(changes).toHaveCount(0)
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(defaults.tab).toHaveText('Actions1')
  await expect(changes).toHaveCount(1)
  await expect(withPayload(changes, 'false')).toHaveCount(1)
  await expect(withPayload(changes, 'true')).toHaveCount(0)

  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(defaults.tab).toHaveText('Actions2')
  await expect(changes).toHaveCount(2)
  await expect(withPayload(changes, 'false')).toHaveCount(1)
  await expect(withPayload(changes, 'true')).toHaveCount(1)

  const states = await openReact(page, 'platform-check-box--states')
  await activateDisabled(page, states.frame.getByRole('checkbox', { name: 'Disabled', exact: true }))
  await expect(states.calls('CheckBox.onChange').first().waitFor({ state: 'attached', timeout: 500 })).rejects.toThrow(/Timeout/)
  await expect(states.tab).toHaveText('Actions')
})

test('Blazor Check Box logs named false and true calls and leaves the disabled example silent', async ({ page }) => {
  const defaults = await openBlazor(page, 'platform-check-box--defaults-and-labels')
  const toggle = defaults.frame.getByRole('checkbox', { name: 'Include record', exact: true })
  const changes = defaults.rows.filter({ has: page.locator('.action-name').getByText('CheckedChanged', { exact: true }) })

  await expectStoryMounted(toggle)
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect(toggle).not.toBeChecked()
  await expect(defaults.rows).toHaveCount(1)
  await expect(changes).toHaveCount(1)
  await expect(blazorValues(changes)).toHaveText('false')
  await expect(defaults.rows.locator('.action-repeat')).toHaveCount(0)

  await toggle.click()
  await expect(toggle).toBeChecked()
  await expect(defaults.rows).toHaveCount(2)
  await expect(changes).toHaveCount(2)
  await expect(blazorValues(changes)).toHaveText(['true', 'false'])
  await expect(defaults.rows.locator('.action-repeat')).toHaveCount(0)

  const states = await openBlazor(page, 'platform-check-box--states-and-sizes')
  await expectStoryMounted(states.frame.getByRole('checkbox', { name: 'Disabled', exact: true }))
  await activateDisabled(page, states.frame.getByRole('checkbox', { name: 'Disabled', exact: true }))
  await expect(states.rows.first().waitFor({ state: 'attached', timeout: 500 })).rejects.toThrow(/Timeout/)
  await expect(states.rows).toHaveCount(0)
})

test('React Select Field logs the selected scalar value once', async ({ page }) => {
  const { tab, frame, calls } = await openReact(page, 'platform-select-field--open-and-select')
  const field = frame.getByRole('combobox', { name: 'Structure status', exact: true })
  const list = frame.getByRole('listbox', { name: 'Structure status', exact: true })
  const changes = calls('SelectField.onValueChange')

  await expect(field).toHaveText('Active')
  await field.click()
  await expect(list).toBeVisible()
  await expect(changes).toHaveCount(0)
  await list.getByRole('option', { name: 'Pending review', exact: true }).click()

  await expect(field).toHaveText('Pending review')
  await expect(field).toHaveAttribute('aria-expanded', 'false')
  await expect(list).toBeHidden()
  await expect(tab).toHaveText('Actions1')
  await expect(changes).toHaveCount(1)
  await expect(withPayload(changes, '"pending"')).toHaveCount(1)
})

test('React Text Box logs the edited text once', async ({ page }) => {
  const { tab, frame, calls } = await openReact(page, 'platform-text-box--input-attributes-and-keyboard-handler')
  const input = frame.getByRole('textbox', { name: 'Structure display name', exact: true })
  const changes = calls('TextBox.onChange')

  await expect(input).toHaveValue('Blueprint C-14')
  await input.fill('Blueprint C-15')

  await expect(input).toHaveValue('Blueprint C-15')
  await expect(frame.locator('output')).toHaveText('Keys: none; value: Blueprint C-15')
  await expect(tab).toHaveText('Actions1')
  await expect(changes).toHaveCount(1)
  await expect(withPayload(changes, '"Blueprint C-15"')).toHaveCount(1)
})

test('React Side Nav logs the selected item id and label once', async ({ page }) => {
  const { tab, frame, calls } = await openReact(page, 'platform-side-nav--activation-disclosure-and-disabled-state')
  const scene = frame.locator('[data-gallery-scenario="side-nav.activation-states"]')
  const activation = scene.locator('output')
  const team = scene.getByRole('button', { name: /Team access/ })
  const selected = calls('SideNav.onItemActivate')

  await expect(activation).toHaveText('Last activation: none')
  await team.press('Enter')

  await expect(activation).toHaveText('Last activation: Team access')
  await expect(team).toHaveAttribute('aria-current', 'page')
  await expect(tab).toHaveText('Actions1')
  await expect(selected).toHaveCount(1)
  const item = selected.locator(':scope > [role="treeitem"]')
  await expect(await payloadProperty(item, 'id')).toHaveText(/^\s*id\s*:\s*"team"$/)
  await expect(await payloadProperty(item, 'label')).toHaveText(/^\s*label\s*:\s*"Team access"$/)
})
