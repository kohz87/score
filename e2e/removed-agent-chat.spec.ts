import { expect, test } from '@playwright/test'
import { composerOf, makeDirectChat, messageWith } from './bold-chat-helpers.ts'
import { api, removeCodingAgent } from './coding-helpers.ts'
import { pair } from './pair.ts'
import { openSearch } from './shell.ts'

// NEW-4 and NEW-6 (docs/design/RT-runtime.md 11.3): the chat of an agent that left opens to read, by link and from Search.
test('the chat of a removed agent opens read-only from a link and from Search', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await pair(page)
  await page.goto('/b?open=1')
  const id = `gone-${Date.now().toString(36)}`
  const words = `Marmalade ${id}`
  await api(page, 'coding-agents', {
    id,
    name: id,
    role: 'Worker',
    style: { color: '#4C8DFF', shape: 'hexagon' },
    runtime: 'codex',
    acknowledgeReads: true,
  })
  const chat = await makeDirectChat(page, id, `Old chat ${id}`, words)
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await expect(messageWith(page, words)).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0, { timeout: 30_000 })
  await removeCodingAgent(page, id)

  const readOnly = async () => {
    await expect(messageWith(page, words).first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('You can read this chat, but not write in it.')).toBeVisible()
    await expect(composerOf(page)).toHaveCount(0)
  }
  await page.goto(`/b?with=${id}&chat=${chat.id}`)
  await readOnly()

  await page.goto('/b?open=1')
  await openSearch(page)
  await page.getByRole('combobox', { name: 'Search or run a command' }).fill(words)
  await page
    .getByRole('option', { name: /Marmalade/ })
    .first()
    .click()
  await expect(page).toHaveURL(new RegExp(`with=${id}`))
  await readOnly()

  const refused = await page.request.post(`/api/rooms/${chat.roomId}/messages`, {
    headers: { 'x-score-client': 'web' },
    data: { text: 'Hello', jobId: chat.id, to: ['lead'] },
  })
  expect(refused.status()).toBe(409)
})
