import { expect, test, type Locator, type Page } from '@playwright/test'

const reactBase = process.env.REACT_GALLERY_URL ?? 'http://127.0.0.1:6106'

async function openActions(page: Page, story: string) {
  await page.goto(new URL('/?path=/story/' + story, reactBase).href)
  const tab = page.getByRole('tab', { name: /^Actions/ })
  await tab.click()
  await expect(tab).toHaveText('Actions')
  const frame = page.frameLocator('#storybook-preview-iframe')
  const call = (name: string) => page.getByRole('tabpanel').getByRole('tree')
    .filter({ has: page.getByText(name, { exact: true }) })
  return { frame, tab, call }
}

test('React Chat logs the edited text, one submission and the cleared controlled composer', async ({ page }) => {
  const { frame, tab, call } = await openActions(page, 'platform-chat--controlled-composer-story')
  const input = frame.getByRole('textbox', { name: 'Message input', exact: true })
  const text = 'Inspection at the north pier'
  const changes = call('Chat.onInputValueChange')
  await expect(input).toHaveValue('Review grid C-7')
  await input.fill(text)
  await expect(input).toHaveValue(text)
  await expect(tab).toHaveText('Actions1')
  await expect(changes).toHaveCount(1)
  await expect(changes.getByText(JSON.stringify(text), { exact: true })).toBeVisible()

  await frame.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(frame.getByText('Submitted once: ' + text, { exact: true })).toBeVisible()
  await expect(frame.getByRole('article').getByText(text, { exact: true })).toBeVisible()
  await expect(input).toHaveValue('')
  await expect(tab).toHaveText('Actions3')
  const submit = call('Chat.onSubmit')
  await expect(submit).toHaveCount(1)
  await expect(submit.getByText(JSON.stringify(text), { exact: true })).toBeVisible()
  await expect(changes).toHaveCount(2)
  await expect(changes.getByText('""', { exact: true })).toHaveCount(1)
  await expect(changes.getByText(JSON.stringify(text), { exact: true })).toHaveCount(1)
})

test('React Conversation List logs opening the Settled group and reveals the two threads', async ({ page }) => {
  const { frame, tab, call } = await openActions(page, 'platform-conversation-list--groups')
  const group = frame.getByRole('button', { name: /^Settled/ })
  await expect(group).toHaveAttribute('aria-expanded', 'false')
  await expect(frame.getByText('Gate 2 barrier', { exact: true })).toBeHidden()
  await group.click()
  await expect(group).toHaveAttribute('aria-expanded', 'true')
  await expect(frame.getByText('Gate 2 barrier', { exact: true })).toBeVisible()
  await expect(frame.getByText('P-04 · Chilled water pump 4', { exact: true })).toBeVisible()
  const change = call('ConversationListCollapsibleGroup.onOpenChange')
  await expect(change).toHaveCount(1)
  await expect(change.getByText('true', { exact: true })).toBeVisible()
  await expect(tab).toHaveText('Actions1')
})

async function openNotifications(page: Page) {
  const actions = await openActions(page, 'platform-notification-center--item-actions')
  const bell = actions.frame.getByRole('button', { name: 'Notifications, 1 approvals pending', exact: true })
  await bell.click()
  const dialog = actions.frame.getByRole('dialog', { name: 'Notifications', exact: true })
  await expect(dialog).toBeVisible()
  await expect(actions.tab).toHaveText('Actions')
  return { ...actions, bell, dialog }
}

const proposal = {
  id: 'proposal-1', title: 'Approve blueprint placement', body: 'Bay 4 matches the captured pose.',
  preview: 'Place photo marker at grid C-7', actor: 'Avery', timestamp: '2 min ago', kind: 'proposal', read: false,
}
const result = {
  id: 'result-1', title: 'Pose calculation complete', body: 'Orientation confidence is 97%.',
  timestamp: '10 min ago', kind: 'result', read: false,
}

async function expectItem(call: Locator, expected: Record<string, string | boolean>) {
  await expect(call).toHaveCount(1)
  const node = call.locator(':scope > [role="treeitem"]')
  if (await node.getAttribute('aria-expanded') !== 'true') await node.locator(':scope > div').click()
  const fields = node.locator(':scope > [role="group"] > [role="treeitem"]')
  await expect(fields).toHaveCount(Object.keys(expected).length)
  for (const [key, val] of Object.entries(expected)) {
    const label = call.page().locator(':scope > div > span:last-child > span:first-child')
      .and(call.page().getByText(key, { exact: true }))
    await expect(fields.filter({ has: label })).toHaveText(key + ': ' + JSON.stringify(val))
  }
}

for (const [verb, callback] of [['Confirm', 'NotificationCenter.onConfirm'], ['Deny', 'NotificationCenter.onDeny']]) {
  test('React Notification Center logs ' + verb + ' with the selected proposal', async ({ page }) => {
    const { tab, call, bell, dialog } = await openNotifications(page)
    await dialog.getByRole('button', { name: verb + ': Approve blueprint placement', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(bell).toHaveAttribute('aria-expanded', 'false')
    await expect(tab).toHaveText('Actions1')
    await expectItem(call(callback), proposal)
  })
}

for (const [button, callback] of [
  ['Pose calculation complete', 'NotificationCenter.onAction'],
  ['Dismiss: Pose calculation complete', 'NotificationCenter.onDismiss'],
]) {
  test('React Notification Center logs ' + callback + ' with the result item', async ({ page }) => {
    const { tab, call, dialog } = await openNotifications(page)
    const item = dialog.getByRole('listitem').filter({ hasText: 'Orientation confidence is 97%.' })
    await item.getByRole('button', { name: button, exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(item.getByText(result.body, { exact: true })).toBeVisible()
    await expect(tab).toHaveText('Actions1')
    await expectItem(call(callback), result)
  })
}

for (const [button, callback] of [
  ['Mark all read', 'NotificationCenter.onMarkAllRead'],
  ['View all', 'NotificationCenter.onViewAll'],
]) {
  test('React Notification Center logs one parameterless ' + callback + ' request', async ({ page }) => {
    const { dialog, tab, call, bell } = await openNotifications(page)
    await dialog.getByRole('button', { name: button, exact: true }).click()
    if (button === 'View all') {
      await expect(dialog).toBeHidden()
      await expect(bell).toHaveAttribute('aria-expanded', 'false')
    } else {
      const row = dialog.getByRole('listitem').filter({ hasText: result.body })
      await expect(row.getByRole('img', { name: 'Unread', exact: true })).toBeVisible()
    }
    const entry = call(callback)
    await expect(entry).toHaveCount(1)
    await expect(entry).toContainText('name: "' + callback + '"')
    await expect(tab).toHaveText('Actions1')
  })
}
