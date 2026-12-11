import { expect, test, type Locator, type Page } from '@playwright/test'

import { expectStoryMounted, storyReadyTimeoutMs } from './navigation-resilience.ts'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

// Alert's public interface requires at most one close callback per activation.
for (const activation of ['pointer', 'keyboard'] as const) {
  test(`React Alert Close logs one public event by ${activation}`, async ({ page }) => {
    await page.goto(new URL('/?path=/story/platform-alert--dismissal', reactBase).href)
    const actions = page.getByRole('tab', { name: /^Actions/ })
    await actions.click()
    const panel = page.getByRole('tabpanel')
    const close = page.frameLocator('#storybook-preview-iframe').getByRole('button', { name: 'Close notice' })

    if (activation === 'pointer') await close.click()
    else await close.press('Enter')

    await expect(panel.getByText('onClose', { exact: true })).toHaveCount(1)
    await expect(actions).toHaveText('Actions1')
  })
}

const blazorBase = process.env.BLAZOR_GALLERY_URL ?? 'http://127.0.0.1:6107'

for (const activation of ['pointer', 'keyboard'] as const) {
  test(`Blazor Alert Close logs one public event by ${activation}`, async ({ page }) => {
    await page.goto(new URL('/?path=/story/platform-alert--dismissal', blazorBase).href)
    await page.getByText('Action', { exact: true }).click()
    const close = page.frameLocator('iframe[src*="iframe.html"]').getByRole('button', { name: 'Close notice' })

    await expectStoryMounted(close)
    if (activation === 'pointer') await close.click()
    else await close.press('Enter')

    const rows = page.locator('.actions-panel .action-log-line')
    await expect(rows).toHaveCount(1)
    await expect(rows.locator('.action-name')).toHaveText('OnClose')
    await expect(rows.locator('.action-repeat')).toHaveCount(0)
  })
}

test('Blazor logs the toggled checkbox value', async ({ page }) => {
  await page.goto(new URL('/?path=/story/platform-check-box--defaults-and-labels', blazorBase).href)
  await page.getByText('Action', { exact: true }).click()
  const checkbox = page.frameLocator('iframe[src*="iframe.html"]').getByRole('checkbox', { name: 'Include record' })

  await expectStoryMounted(checkbox)
  await checkbox.click()

  const rows = page.locator('.actions-panel .action-log-line')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('CheckedChanged')
  await expect(rows.locator('.action-value').first()).toHaveText('false')
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('React logs the Accordion public selection exactly once', async ({ page }) => {
  const a = await openActions(page, 'React', 'platform-accordion--defaults')
  const details = a.frame.getByRole('button', { name: 'Details', exact: true })
  await expect(details).toHaveAttribute('aria-expanded', 'false')
  await details.press('Enter')
  await expect(details).toHaveAttribute('aria-expanded', 'true')
  await expect(a.panel.getByText('Accordion.onValueChange', { exact: true })).toHaveCount(1)
  await expect(a.panel.getByText('["details"]', { exact: true })).toBeVisible()
  await expect(a.tab).toHaveText('Actions1')
})

test('Blazor logs all values in the Accordion callback', async ({ page }) => {
  await page.goto(new URL('/?path=/story/platform-accordion--defaults', blazorBase).href)
  await page.getByText('Action', { exact: true }).click()
  await expectStoryMounted(page.frameLocator('iframe[src*="iframe.html"]').getByRole('button', { name: 'Details', exact: true }))
  await page.frameLocator('iframe[src*="iframe.html"]').getByRole('button', { name: 'Details', exact: true }).click()

  const rows = page.locator('.actions-panel .action-log-line')
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('ExpandedValuesChanged')
  await expect(rows.locator('.action-value').first()).toHaveText(/^\{Values:\(1\)\s*\["details"\]\}$/)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

async function openActions(page: Page, host: 'React' | 'Blazor', story: string) {
  const react = host === 'React'
  await page.goto(new URL('/?path=/story/' + story, react ? reactBase : blazorBase).href)
  const tab = react ? page.getByRole('tab', { name: /^Actions/ }) : page.getByText('Action', { exact: true })
  await tab.click()
  const frame = page.frameLocator(react ? '#storybook-preview-iframe' : 'iframe[src*="iframe.html"]')
  const panel = react ? page.getByRole('tabpanel') : page.locator('.actions-panel')
  return { react, tab, frame, panel }
}

async function clickEvenIfInert(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  if (!box) throw new Error('Expected the example control to have a bounding box')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

async function expectSingleCallback(page: Page, action: Awaited<ReturnType<typeof openActions>>, name: string, payload: string) {
  const event = page.getByText(name, { exact: true })
  if (action.react) {
    const tree = action.panel.getByRole('tree').filter({ has: event })
    await expect(tree).toHaveCount(1)
    await expect(tree.getByText(payload, { exact: true }).first()).toBeVisible()
    // Storybook puts its repeated-call counter beside the inspector container.
    await expect(tree.locator('../..').getByText(/^\d+$/)).toHaveCount(0)
  } else {
    const row = action.panel.locator('.actions-panel-scroll-window > .action-log-line').filter({ has: event })
    await expect(row).toHaveCount(1)
    await expect(row.locator('.action-value').first()).toHaveText(payload)
    await expect(row.locator('.action-repeat')).toHaveCount(0)
  }
}

// Native panels receive callbacks asynchronously from their preview frames.
async function expectNoAction(panel: Locator, event: string) {
  await expect(panel.getByText(event, { exact: true }).first().waitFor({
    state: 'attached', timeout: 500,
  })).rejects.toThrow(/Timeout/)
}

for (const host of ['React', 'Blazor'] as const) {
  const assertLogCount = async (action: Awaited<ReturnType<typeof openActions>>, count: number) => {
    if (action.react) await expect(action.tab).toHaveText(count ? 'Actions' + count : 'Actions')
    else {
      await expect(action.panel.locator('.action-log-line')).toHaveCount(count)
      await expect(action.panel.locator('.action-repeat')).toHaveCount(0)
    }
  }
  for (const [story, label, count] of [
    ['defaults', 'Save changes', 1], ['disabled', 'Primary', 0], ['loading', 'Saving changes', 0],
  ] as const) {
    test(host + ' Button logs only an enabled activation: ' + story, async ({ page }) => {
      const a = await openActions(page, host, 'platform-button--' + story)
      await assertLogCount(a, 0)
      if (!a.react) await expectStoryMounted(a.frame.getByRole('button', { name: label, exact: true }))
      await clickEvenIfInert(page, a.frame.getByRole('button', { name: label, exact: true }))
      await assertLogCount(a, count)
      const event = a.react ? 'Button.onClick' : 'OnClick'
      if (count) await expect(a.panel.getByText(event, { exact: true })).toHaveCount(1)
      else await expectNoAction(a.panel, event)
    })
  }

  test(host + ' Icon Button logs enabled activation and keeps disabled states silent', async ({ page }) => {
    const a = await openActions(page, host, 'platform-icon-button--states-and-sizes')
    const event = a.react ? 'IconButton.onClick' : 'OnClick'
    await assertLogCount(a, 0)
    if (!a.react) await expectStoryMounted(a.frame.getByRole('button', { name: 'Default action', exact: true }))
    for (const label of ['Disabled action', 'Loading action']) {
      await clickEvenIfInert(page, a.frame.getByRole('button', { name: label, exact: true }))
      await expectNoAction(a.panel, event)
    }
    const button = a.frame.getByRole('button', { name: 'Default action', exact: true })
    await button.focus()
    await button.press('Enter')
    await expect(a.panel.getByText(event, { exact: true })).toHaveCount(1)
    await assertLogCount(a, 1)
  })

  test(host + ' Segmented Control logs Day once and keeps disabled Month silent', async ({ page }) => {
    const a = await openActions(page, host, 'platform-segmented-control--activation-and-disabled-options')
    const group = a.frame.getByRole('radiogroup', { name: 'Schedule range' })
    const month = group.getByRole('radio', { name: 'Month', exact: true })
    const day = group.getByRole('radio', { name: 'Day', exact: true })
    const name = a.react ? 'SegmentedControl.onValueChange' : 'ValueChanged'
    if (!a.react) await expectStoryMounted(day)
    await expect(group.getByRole('radio', { name: 'Week view' })).toBeChecked()
    await expect(month).toBeDisabled()
    await month.scrollIntoViewIfNeeded()
    await clickEvenIfInert(page, month)
    await expectNoAction(a.panel, name)
    await assertLogCount(a, 0)

    await day.click()
    await expect(day).toBeChecked()
    await expectSingleCallback(page, a, name, '"day"')
    await assertLogCount(a, 1)
  })

  test(host + ' Text Box logs Escape once without changing the value', async ({ page }) => {
    const a = await openActions(page, host, 'platform-text-box--input-attributes-and-keyboard-handler')
    const input = a.frame.getByRole('textbox', { name: a.react ? 'Structure display name' : 'Structure name', exact: true })
    if (!a.react) await expectStoryMounted(input)
    await expect(input).toHaveValue('Blueprint C-14')
    await assertLogCount(a, 0)
    await input.press('Escape')
    if (a.react) {
      await expectSingleCallback(page, a, 'TextBox.onKeyDown', '"Escape"')
      await expect(a.frame.locator('output')).toContainText('Keys: Escape')
    } else {
      const row = a.panel.locator('.actions-panel-scroll-window > .action-log-line')
      await expect(row.locator('.action-name')).toHaveText('KeyDown')
      await expect(row.locator('.action-value').first()).toContainText(/(?:\{|,)Key:"Escape"(?=,|\})/)
    }
    await expectNoAction(a.panel, a.react ? 'TextBox.onChange' : 'ValueChanged')
    await assertLogCount(a, 1)
    await expect(input).toHaveValue('Blueprint C-14')
  })

  test(host + ' Switch logs true then false and ignores the disabled large switch', async ({ page }) => {
    const a = await openActions(page, host, 'platform-switch--controlled-state-and-stable-naming')
    const small = a.frame.locator('#inspection-alerts-sm')
    const large = a.frame.locator('#inspection-alerts-lg')
    const event = a.react ? 'Switch.onCheckedChange' : 'CheckedChanged'

    if (!a.react) await expectStoryMounted(large)
    await expect(large).toBeDisabled()
    await assertLogCount(a, 0)
    await large.scrollIntoViewIfNeeded()
    await clickEvenIfInert(page, large)
    await expectNoAction(a.panel, event)
    await assertLogCount(a, 0)

    await expect(small).toBeEnabled()
    await expect(small).not.toBeChecked()
    for (const checked of [true, false]) {
      await small.click()
      await expect(small).toBeChecked({ checked })
      const count = checked ? 1 : 2
      await assertLogCount(a, count)
      await expect(a.panel.getByText(event, { exact: true })).toHaveCount(count)
      await expect(a.panel.getByText(String(checked), { exact: true })).toBeVisible()
    }
  })

  test(host + ' Tabs logs selecting tasks and closing the unselected meeting tab', async ({ page }) => {
    const story = host === 'React' ? 'platform-tabs--strip' : 'platform-tabs--end-panel-strip'
    const a = await openActions(page, host, story)
    const tasks = a.frame.getByRole('tab', { name: 'Tasks', exact: true })
    const meeting = a.frame.getByRole('tab', { name: 'Meeting notes', exact: true })
    const selection = a.react ? 'Tabs.onValueChange' : 'ValueChanged'
    await assertLogCount(a, 0)
    if (!a.react) await expectStoryMounted(tasks)
    await tasks.click()
    await expect(tasks).toHaveAttribute('aria-selected', 'true')
    await assertLogCount(a, 1)
    await expectSingleCallback(page, a, selection, '"tasks"')

    await expect(meeting).toHaveAttribute('aria-selected', 'false')
    await a.frame.getByRole('button', { name: 'Close Meeting notes', exact: true }).click()
    await assertLogCount(a, 2)
    await expectSingleCallback(page, a, a.react ? 'Tabs.onClose' : 'OnClose', '"meeting"')
    await expectSingleCallback(page, a, selection, '"tasks"')
  })

  test(host + ' Data Grid logs activation of asset-0-1', async ({ page }) => {
    const story = host === 'React' ? 'platform-data-grid--app-grid-dump' : 'platform-data-grid--harborline-grid-dump'
    const a = await openActions(page, host, story)
    const name = a.react ? 'DataGrid.onRowActivate' : 'OnRowActivate'
    if (!a.react) {
      // The Actions panel can open while the separate WASM preview is still mounting.
      await expect(a.frame.locator('[data-gallery-scenario="data-grid.app-grid-dump"]')).toBeVisible({ timeout: storyReadyTimeoutMs })
    }
    const grid = a.frame.getByRole('grid', { name: 'Asset inventory', exact: true })
    const cell = grid.locator('[data-row-id="asset-0-1"]').getByRole('gridcell').first()
    await expect(cell).toBeVisible()
    await expect(a.panel.getByText(name, { exact: true })).toHaveCount(0)
    await cell.press('Enter')
    await expectSingleCallback(page, a, name, a.react ? '{rowId: "asset-0-1"}' : '{RowId:"asset-0-1"}')
  })

  test(host + ' Activity Log exposes the bounded disclosure callback', async ({ page }) => {
    const a = await openActions(page, host, host === 'React' ? 'platform-activity-log--disclosure' : 'platform-activity-log--bounded-disclosure')
    const showMore = a.frame.getByRole('button', { name: 'Show more', exact: true })
    await assertLogCount(a, 0)
    if (!a.react) await expectStoryMounted(showMore)
    await showMore.focus()
    await showMore.press('Enter')
    await assertLogCount(a, 1)
    await expect(a.panel.getByText(a.react ? 'ActivityLog.onShowMore' : 'OnShowMore', { exact: true })).toHaveCount(1)
  })

  for (const choice of ['Cancel', 'Confirm'] as const) {
    test(host + ' Confirm Dialog logs the callbacks for ' + choice, async ({ page }) => {
      const id = host === 'React' ? 'ui-confirmdialog--action-pair' : 'ui-confirmdialog--action-pair-and-confirm-ordering'
      const a = await openActions(page, host, id)
      const openChanged = a.react ? 'ConfirmDialog.onOpenChange' : 'OpenChanged'
      const confirm = a.react ? 'ConfirmDialog.onConfirm' : 'OnConfirm'
      await assertLogCount(a, 0)
      if (!a.react) await expectStoryMounted(a.frame.getByRole('button', { name: choice, exact: true }))
      await a.frame.getByRole('button', { name: choice, exact: true }).press('Enter')
      await assertLogCount(a, choice === 'Confirm' ? 2 : 1)
      await expect(a.panel.getByText(openChanged, { exact: true })).toHaveCount(1)
      await expect(a.panel).toContainText('false')
      if (choice === 'Confirm') await expect(a.panel.getByText(confirm, { exact: true })).toHaveCount(1)
      else await expectNoAction(a.panel, confirm)
    })
  }

  test(host + ' Empty State keeps its count and logs the public action', async ({ page }) => {
    const a = await openActions(page, host, 'platform-empty-state--actionable')
    if (!a.react) await expectStoryMounted(a.frame.getByRole('button', { name: 'Record the first payment' }))
    await expect(a.frame.getByText('Action activations: 0')).toBeVisible()
    await assertLogCount(a, 0)
    await a.frame.getByRole('button', { name: 'Record the first payment' }).click()
    await expect(a.frame.getByText('Action activations: 1')).toBeVisible()
    await expect(a.panel.getByText(a.react ? 'EmptyState.action.onClick' : 'OnAction', { exact: true })).toHaveCount(1)
    await assertLogCount(a, 1)
  })

  test(host + ' Check Box logs both Boolean values while the disabled example is silent', async ({ page }) => {
    const defaults = await openActions(page, host, host === 'React' ? 'platform-check-box--defaults' : 'platform-check-box--defaults-and-labels')
    const toggle = defaults.frame.getByRole('checkbox', { name: 'Include record', exact: true })
    if (!defaults.react) await expectStoryMounted(toggle)
    await expect(toggle).toBeChecked()
    await assertLogCount(defaults, 0)
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect(defaults.panel).toContainText('false')
    await toggle.click()
    await expect(toggle).toBeChecked()
    await expect(defaults.panel).toContainText('true')
    await assertLogCount(defaults, 2)

    const states = await openActions(page, host, host === 'React' ? 'platform-check-box--states' : 'platform-check-box--states-and-sizes')
    const disabled = states.frame.getByRole('checkbox', { name: 'Disabled', exact: true })
    if (!states.react) await expectStoryMounted(disabled)
    await expect(disabled).toBeDisabled()
    await assertLogCount(states, 0)
    await clickEvenIfInert(page, disabled)
    await expectNoAction(states.panel, states.react ? 'CheckBox.onChange' : 'CheckedChanged')
    await assertLogCount(states, 0)
  })
}

for (const [id, groupName, initial, nextName, selectedBefore, payloads] of [
  ['single-selection', 'View mode', 'Summary', 'Details', 'false', ['"details"']],
  ['multiple-selection', 'Inspection filters', 'Open', 'Flagged', 'true', ['"open"', '"flagged"']],
] as const) {
  test('React Button Group logs its ' + id + ' payload and ignores disabled input', async ({ page }) => {
    const a = await openActions(page, 'React', 'actions-react-button-group--' + id)
    const group = a.frame.getByRole('group', { name: groupName })
    const before = group.getByRole('button', { name: initial })
    const next = group.getByRole('button', { name: nextName })
    const disabled = group.getByRole('button', { name: 'Unavailable' })

    await expect(before).toHaveAttribute('aria-pressed', 'true')
    await expect(next).toHaveAttribute('aria-pressed', 'false')
    await expect(disabled).toBeDisabled()
    await clickEvenIfInert(page, disabled)
    await expectNoAction(a.panel, 'ButtonGroup.onValueChange')

    await next.click()
    await expect(next).toHaveAttribute('aria-pressed', 'true')
    await expect(before).toHaveAttribute('aria-pressed', selectedBefore)
    await expect(a.panel.getByText('ButtonGroup.onValueChange', { exact: true })).toHaveCount(1)
    for (const payload of payloads) await expect(a.panel).toContainText(payload)
    await expect(a.tab).toHaveText('Actions1')
  })
}

test('Blazor Data Grid logs one lazy child request and reuses the supplied rows', async ({ page }) => {
  const a = await openActions(page, 'Blazor', 'actions-data-grid--load-children')
  const parent = a.frame.locator('.hl-data-grid__group-cell')
  const child = a.frame.getByText('Synthetic inspection step', { exact: true })
  const rows = a.panel.locator('.actions-panel-scroll-window > .action-log-line')
  await expectStoryMounted(parent)
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await expect(child).toHaveCount(0)
  await expect(rows).toHaveCount(0)

  await parent.click()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-name')).toHaveText('OnChildrenRequest')
  await expect(rows.locator('.action-value').first()).toHaveText('{RowId:"fixture-parent"}')
  await expect(child).toBeVisible()

  await parent.click()
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await parent.click()
  await expect(child).toBeVisible()
  await expect(rows).toHaveCount(1)
  await expect(rows.locator('.action-repeat')).toHaveCount(0)
})

test('React Data Grid logs one lazy child request and reuses the supplied rows', async ({ page }) => {
  const a = await openActions(page, 'React', 'actions-data-grid--load-children')
  const grid = a.frame.getByRole('treegrid', { name: 'Lazy children' })
  const parent = grid.locator('.hl-data-grid__group-cell[aria-expanded]')
  const child = grid.getByText('Synthetic inspection step', { exact: true })
  const event = a.panel.getByText('DataGrid.onChildrenRequest', { exact: true })
  await expect(parent).toHaveAttribute('aria-expanded', 'false')
  await expect(child).toHaveCount(0)
  await expect(a.tab).toHaveText('Actions')

  await parent.click()
  await expect(child).toBeVisible()
  await expect(event).toHaveCount(1)
  await expect(a.panel).toContainText('rowId: "fixture-parent"')

  await parent.click()
  await expect(child).toHaveCount(0)
  await parent.click()
  await expect(child).toBeVisible()
  await expect(event.nth(1).waitFor({ state: 'attached', timeout: 500 })).rejects.toThrow(/Timeout/)
  await expect(a.tab).toHaveText('Actions1')
})

for (const host of ['React', 'Blazor'] as const) {
  test(host + ' Schema Form logs a create intent without replacing the selection', async ({ page }) => {
    const a = await openActions(page, host, 'actions-schema-form--request-record-creation')
    const picker = a.frame.getByRole('form', { name: 'Synthetic inspection' }).getByRole('combobox')
    if (!a.react) await expectStoryMounted(picker)
    await expect(picker).toHaveValue('Beta')
    await picker.fill('Al')
    await a.frame.getByRole('option', { name: "Create asset 'Al'", exact: true }).click()

    if (a.react) {
      await expect(a.panel.getByText('SchemaForm.onRecordCreate', { exact: true })).toHaveCount(1)
      await expect(a.panel).toContainText('fieldName: "primaryAsset"')
      await expect(a.panel).toContainText('targetKind: "facility.asset"')
      await expect(a.panel).toContainText('text: "Al"')
      await expect(a.tab).toHaveText('Actions1')
    } else {
      const rows = a.panel.locator('.actions-panel-scroll-window > .action-log-line')
      await expect(rows).toHaveCount(1)
      await expect(rows.locator('.action-name')).toHaveText('OnRecordCreate')
      await expect(rows.locator('.action-value').first()).toHaveText('{FieldName:"primaryAsset",TargetKind:"facility.asset",Text:"Al"}')
      await expect(rows.locator('.action-repeat')).toHaveCount(0)
    }
    await expect(picker).toHaveValue('Beta')
  })
}

for (const host of ['React', 'Blazor'] as const) {
  for (const refused of [false, true]) {
    test(host + ' Data Exchange ' + (refused ? 'keeps refused publish silent' : 'logs one publish intent'), async ({ page }) => {
      const story = 'actions-data-exchange--publish-' + (refused ? 'refused' : 'definition')
      const a = await openActions(page, host, story)
      const publish = a.frame.getByRole('button', { name: 'Publish definition', exact: true })
      const commit = a.frame.getByRole('button', { name: 'Commit reviewed run', exact: true })
      const rows = a.panel.locator('.actions-panel-scroll-window > .action-log-line')
      const name = 'DataExchangeAuthoringEditor.onPublish'
      if (!a.react) await expectStoryMounted(commit)
      await expect(commit).toBeDisabled()
      if (refused) {
        await expect(publish).toBeDisabled()
        await clickEvenIfInert(page, publish)
        if (a.react) await expectNoAction(a.panel, name)
        else await expect(rows.first().waitFor({ state: 'attached', timeout: 500 })).rejects.toThrow(/Timeout/)
      } else {
        await expect(publish).toBeEnabled()
        await publish.click()
        if (a.react) {
          await expect(a.panel.getByText(name, { exact: true })).toHaveCount(1)
          await expect(a.tab).toHaveText('Actions1')
        } else {
          await expect(rows).toHaveCount(1)
          await expect(rows.locator('.action-name')).toHaveText('PublishDefinition')
          await expect(rows.locator('.action-repeat')).toHaveCount(0)
        }
      }
      await expect(commit).toBeDisabled()
    })
  }
}

for (const host of ['React', 'Blazor'] as const) {
  test(host + ' Guarded Control logs a commit only after a separate activation', async ({ page }) => {
    const { react, frame, panel } = await openActions(page, host, 'platform-guarded-control--arm-and-commit')
    const scene = frame.locator('[data-gallery-scenario="guarded-control.two-step"]')
    const button = scene.getByRole('button', { name: 'Sign and save package' })
    const count = scene.locator('output.hl-gallery-activation')
    const commits = react
      ? panel.getByText('GuardedControl.onCommit', { exact: true })
      : panel.locator('.action-log-line').filter({ has: page.locator('.action-name').getByText('OnCommit', { exact: true }) })
    if (!react) await expectStoryMounted(button)
    await expect(button).toBeEnabled()
    await button.click()
    await expect(button).toHaveAttribute('data-guard-state', 'armed')
    await expect(count).toHaveText('Commit requests: 0')
    await expect(commits).toHaveCount(0)
    await button.click()
    await expect(count).toHaveText('Commit requests: 1')
    await expect(commits).toHaveCount(1)
    if (!react) await expect(commits.locator('.action-repeat')).toHaveCount(0)
  })
}

for (const host of ['React', 'Blazor'] as const) {
  test(host + ' Side Nav logs one public item activation', async ({ page }) => {
    const { react, tab, frame, panel } = await openActions(page, host, 'platform-side-nav--activation-disclosure-and-disabled-state')
    const scene = frame.locator('[data-gallery-scenario="side-nav.activation-states"]')
    const activation = scene.locator('output')
    if (!react) await expectStoryMounted(scene.getByRole('button', { name: /Team access/ }))
    await expect(activation).toHaveText('Last activation: none')
    await scene.getByRole('button', { name: /Team access/ }).press('Enter')
    await expect(activation).toHaveText('Last activation: Team access')
    if (react) {
      await expect(panel.getByText('SideNav.onItemActivate', { exact: true })).toHaveCount(1)
      await expect(tab).toHaveText('Actions1')
    } else {
      const rows = panel.locator('.action-log-line')
      await expect(rows).toHaveCount(1)
      await expect(rows.locator('.action-name')).toHaveText('ItemActivated')
      await expect(rows.locator('.action-repeat')).toHaveCount(0)
    }
  })
}
