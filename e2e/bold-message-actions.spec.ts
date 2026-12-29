import { expect, test, type Locator, type Page } from '@playwright/test'
import { pair } from './pair.ts'

// PLAN 2.0.11: the message actions (Edit, Copy, Retry, Pin, Delete) and the chat delete are in the one-to-one chat too,
// against the fake adapter. Each test makes its own chat so nothing else's seeded history changes.
test.use({ reducedMotion: 'reduce' })

const web = { 'x-score-client': 'web' }
const sizes = [
  { name: '1440×900', viewport: { width: 1440, height: 900 }, agent: 'designer' },
  { name: '390×844', viewport: { width: 390, height: 844 }, agent: 'lead' },
] as const

const side = (page: Page) => page.locator('#bold-room-stream') // 3.22.0: a one-to-one is the chat's one conversation (no side-panel thread)

/**
 * Presses an action of a message, as a person with a mouse does: what comes late under a reply (the files it changed) moves the
 * chat up, and the actions show only on the message under the mouse, so it is pointed at again.
 */
async function press(message: Locator, name: string | RegExp) {
  await expect(async () => {
    await message.hover({ timeout: 2_000 })
    await message.getByRole('button', { name }).click({ timeout: 2_000 })
  }).toPass({ timeout: 20_000 })
}

async function makeChat(page: Page, agent: string, text: string) {
  const made = await page.request.post(`/api/agents/${agent}/chats`, { headers: web, data: {} })
  expect(made.ok()).toBeTruthy()
  const chat = (await made.json()) as { id: string; roomId: string }
  const sent = await page.request.post(`/api/rooms/${chat.roomId}/messages`, {
    headers: { ...web, 'Idempotency-Key': `mk-${Date.now()}-${Math.random()}` },
    data: { text, jobId: chat.id },
  })
  expect(sent.ok()).toBeTruthy()
  return chat
}

/** The fake agent answers a new message, and Edit, Delete and Delete chat wait until it has finished. */
async function settled(page: Page, roomId: string, chatId: string) {
  const replies = side(page).locator(
    'article[aria-label^="Message from "]:not([aria-label="Message from You"])',
  )
  await expect(replies.first()).toBeVisible({ timeout: 30_000 })
  await expect(side(page).locator('.bold-typing')).toHaveCount(0, { timeout: 30_000 })
  await expect(side(page).getByRole('button', { name: /^Stop/ })).toHaveCount(0, {
    timeout: 30_000,
  })
  // The server's own view: no run pending or active, which is what lets a rewind or a delete through.
  const page_ = (await (
    await page.request.get(`/api/rooms/${roomId}/messages?jobId=${chatId}`)
  ).json()) as {
    items: { id: string; author: { kind: string } }[]
  }
  const own = page_.items.find((item) => item.author.kind === 'you')!
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/rooms/${roomId}/messages/${own.id}/rewind-plan`)
          ).json()) as { blocked: string | null }
        ).blocked,
      { timeout: 30_000 },
    )
    .toBeNull()
}

async function openChat(page: Page, agent: string, chatId: string) {
  await page.goto(`/b?with=${agent}&chat=${chatId}`)
  await expect(side(page).locator('.bold-stream')).toBeVisible({ timeout: 30_000 })
}

// A rewind or a delete waits while anything in the same room is running, so each size works in its own agent's room
// (the other specs use builder and reviewer) and the tests of one size run one after another.
for (const { name, viewport, agent } of sizes) {
  test.describe.serial(`one-to-one message actions at ${name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
      await pair(page)
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    })

    test('copy, pin, delete and edit your own message', async ({ page }) => {
      const tag = `act-${Date.now().toString(36)}`
      const chat = await makeChat(page, agent, `First ${tag}`)
      await openChat(page, agent, chat.id)
      await settled(page, chat.roomId, chat.id)
      const mine = side(page).locator('.bold-message', { hasText: `First ${tag}` })
      await expect(mine).toBeVisible()
      await press(mine, 'Copy message from You')
      await expect(mine.getByText('Copied')).not.toHaveCount(0)
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`First ${tag}`)

      await press(mine, 'Pin message from You')
      await expect(mine.locator('button[aria-label="Unpin message from You"]')).not.toHaveCount(0)

      // Edit (RT.U1-19): the message turns into a text box in its place and the composer keeps its draft; on Send the
      // rewind happens and the correction replaces it.
      const composer = page.getByPlaceholder(`Message ${agent} privately`)
      await composer.fill('A draft of mine')
      await press(mine, 'Edit message from You')
      const box = side(page).getByRole('textbox', { name: 'Your message' })
      await expect(box).toHaveValue(`First ${tag}`)
      await box.fill(`Corrected ${tag}`)
      await page.getByRole('button', { name: 'Save and send' }).click()
      // 2.0.12: Send rewinds and posts by itself when every agent can be rewound.
      await expect(
        side(page).locator('.bold-message', { hasText: `Corrected ${tag}` }),
      ).toBeVisible({
        timeout: 20_000,
      })
      await expect(side(page).getByText(`First ${tag}`)).toHaveCount(0)
      await expect(composer).toHaveValue('A draft of mine')
    })

    test('try another reply, then delete a message', async ({ page }) => {
      const tag = `retry-${Date.now().toString(36)}`
      const chat = await makeChat(page, agent, `Question ${tag}`)
      await openChat(page, agent, chat.id)
      // 3.22.0: the action row sits beside the article, inside the message's `.bold-message` row.
      const replies = side(page)
        .locator('.bold-message')
        .filter({
          has: page.locator(
            'article[aria-label^="Message from "]:not([aria-label="Message from You"])',
          ),
        })
      await settled(page, chat.roomId, chat.id)
      await press(replies.last(), /^Try another reply from/)
      // The new reply is a second version of the same message (one message with a pager), not a new message.
      await expect(side(page).getByText('2 / 2')).toBeVisible({ timeout: 30_000 })
      await settled(page, chat.roomId, chat.id)

      const mine = side(page).locator('.bold-message', { hasText: `Question ${tag}` })
      await press(mine, 'Delete message from You')
      const rewind = page.getByRole('dialog', { name: 'Delete this message?' })
      await rewind.getByRole('button', { name: /^Rewind and delete/ }).click()
      await expect(side(page).getByText(`Question ${tag}`)).toHaveCount(0, { timeout: 20_000 })
      await page.getByRole('button', { name: 'Chat menu' }).click() // 3.22.0: in the chat header
      await page.getByRole('menuitemcheckbox', { name: 'Show deleted messages' }).click()
      await expect(
        side(page).getByRole('region', { name: 'Deleted messages' }).first(),
      ).toBeVisible()
    })

    test('delete the chat from its menu, with an undo', async ({ page }) => {
      const tag = `gone-${Date.now().toString(36)}`
      const chat = await makeChat(page, agent, `Bye ${tag}`)
      await openChat(page, agent, chat.id)
      await settled(page, chat.roomId, chat.id)
      await page.getByRole('button', { name: 'Chat menu' }).click() // 3.22.0: in the chat header
      await page.getByRole('menuitem', { name: 'Delete chat' }).click()
      const dialog = page.getByRole('dialog', { name: /^Delete this chat with/ })
      await expect(dialog).toHaveAttribute('data-protected', 'any')
      await expect(dialog.getByText(/not touched/)).toBeVisible()
      await dialog.getByRole('button', { name: 'Delete chat' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText(/Job deleted/)).toBeVisible()
      await expect
        .poll(async () => {
          const direct = (await (await page.request.get(`/api/agents/${agent}/direct`)).json()) as {
            chats: { id: string }[]
          }
          return direct.chats.some((item) => item.id === chat.id)
        })
        .toBe(false)
    })

    test('Clear chat empties the main chat and keeps other chats', async ({ page }) => {
      const tag = `clear-${Date.now().toString(36)}`
      const other = await makeChat(page, agent, `Other ${tag}`)
      const direct = (await (await page.request.get(`/api/agents/${agent}/direct`)).json()) as {
        chats: { id: string; isDefault: boolean }[]
      }
      const main = direct.chats.find((item) => item.isDefault)
      expect(main, 'the direct room has a main chat').toBeDefined()
      const sent = await page.request.post(`/api/rooms/${other.roomId}/messages`, {
        headers: { ...web, 'Idempotency-Key': `mk-${Date.now()}-${Math.random()}` },
        data: { text: `Main ${tag}`, jobId: main!.id },
      })
      expect(sent.ok()).toBeTruthy()
      await openChat(page, agent, main!.id)
      await settled(page, other.roomId, main!.id)
      await expect(side(page).getByText(`Main ${tag}`)).toBeVisible()
      await page.getByRole('button', { name: 'Chat menu' }).click() // 3.22.0: in the chat header
      await expect(page.getByRole('menuitem', { name: 'Delete chat' })).toHaveCount(0)
      await page.getByRole('menuitem', { name: 'Clear chat' }).click()
      const dialog = page.getByRole('dialog', { name: /^Clear this chat with/ })
      await expect(dialog).toHaveAttribute('data-protected', 'any')
      await dialog.getByRole('button', { name: 'Clear chat' }).click()
      await expect(dialog.getByRole('status')).toHaveText(/^Cleared \d+ messages?\.$/)
      await dialog.getByRole('button', { name: 'Done' }).click()
      await expect(side(page).getByText(`Main ${tag}`)).toHaveCount(0)
      const after = (await (await page.request.get(`/api/agents/${agent}/direct`)).json()) as {
        chats: { id: string }[]
      }
      expect(after.chats.some((item) => item.id === other.id)).toBe(true)
    })
  })
}
