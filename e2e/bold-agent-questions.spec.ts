import { expect, test, type Page } from '@playwright/test'
import { holdLockPerTest } from './locks.ts'
import { pair } from './pair.ts'
import { pressReady } from './press-ready.ts'

// 2.3.0 (decision 128): an agent's question is a needs-you card of its own. The fake adapter asks when a message says
// "ask me" (free text) or "ask me to pick" (main / develop); an agent on Hermes also when it says "ask me to choose several"
// (staging / production / preview): Score's own agents have no such question.
test.use({ reducedMotion: 'reduce' })

const web = { 'x-score-client': 'web' }
const sizes = [
  { name: '1440×900', viewport: { width: 1440, height: 900 } },
  { name: '390×844', viewport: { width: 390, height: 844 } },
] as const

function tag(prefix: string) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

// 3.22.0: a one-to-one is the chat view itself (no side panel), so the chat's own stream and cards are the scope.
const side = (page: Page) => page

/** A fresh one-to-one chat with the agent, opened in the chat view; returns the composer. */
async function openChat(page: Page, agent = 'builder') {
  const made = await page.request.post(`/api/agents/${agent}/chats`, {
    headers: web,
    data: { title: tag('Question chat') },
  })
  expect(made.status()).toBe(201)
  const chat = (await made.json()) as { id: string }
  await page.goto(`/b?with=${agent}&chat=${chat.id}`)
  const composer = side(page).getByPlaceholder(`Message ${agent} privately`)
  await expect(composer).toBeVisible()
  return composer
}

async function ask(page: Page, text: string, agent?: string) {
  const composer = await openChat(page, agent)
  await composer.fill(text)
  await composer.press('Enter')
}

holdLockPerTest('builder-questions')
holdLockPerTest('keeper-chat', '@hermes')

for (const { name, viewport } of sizes) {
  test.describe(`agent questions at ${name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport)
      await pair(page)
    })

    test('a free-text question is answered in a one-to-one and leaves a muted line', async ({
      page,
    }) => {
      await ask(page, 'ask me something')
      const card = side(page).getByRole('region', { name: 'builder asks' })
      await expect(card).toBeVisible({ timeout: 30_000 })
      await expect(card).toHaveAttribute('data-protected', /.+/)
      await expect(card).toContainText('What should the release be called?')
      const answer = card.getByRole('textbox')
      await expect(answer).not.toBeFocused()
      await answer.fill('Aurora')
      await answer.press('Enter')
      await expect(card).toHaveCount(0, { timeout: 30_000 })
      await expect(side(page).locator('#bold-room-stream')).toContainText(
        'Thanks, going with Aurora.',
        { timeout: 30_000 },
      )
      // The merged conversation lists every muted line of the agent's chats (earlier runs too), so find this one.
      await expect(
        side(page)
          .locator('.bold-question-note')
          .filter({
            hasText: 'builder asked: What should the release be called? — you answered: Aurora',
          })
          .first(),
      ).toBeVisible()
    })

    test('a single-select question is answered by tapping an option', async ({ page }) => {
      await ask(page, 'ask me to pick')
      const card = side(page).getByRole('region', { name: 'builder asks' })
      await expect(card).toBeVisible({ timeout: 30_000 })
      await expect(card.getByRole('button', { name: 'develop' })).toBeVisible()
      await card.getByRole('button', { name: 'main' }).click()
      await expect(card).toHaveCount(0, { timeout: 30_000 })
      await expect(side(page).locator('#bold-room-stream')).toContainText(
        'Thanks, going with main.',
        { timeout: 30_000 },
      )
    })

    test(
      'a multi-select question needs a pick, then sends them together',
      { tag: '@hermes' },
      async ({ page }) => {
        await ask(page, 'ask me to choose several', 'keeper')
        const card = side(page).getByRole('region', { name: 'keeper asks' })
        await expect(card).toBeVisible({ timeout: 30_000 })
        const send = card.getByRole('button', { name: 'Send' })
        await expect(send).toBeDisabled()
        const staging = card.getByRole('button', { name: 'staging' })
        await staging.click()
        await expect(staging).toHaveAttribute('aria-pressed', 'true')
        await card.getByRole('button', { name: 'preview' }).click()
        await send.click()
        await expect(card).toHaveCount(0, { timeout: 30_000 })
        await expect(side(page).locator('#bold-room-stream')).toContainText(
          'Thanks, going with staging and preview.',
          { timeout: 30_000 },
        )
      },
    )

    test('a team-room question joins Needs you and leaves it when answered', async ({ page }) => {
      test.setTimeout(90_000)
      await page.goto('/b?open=1')
      await expect
        .poll(async () => (await page.request.get('/api/team-room')).status(), { timeout: 30_000 })
        .toBe(200)
      const team = (await (await page.request.get('/api/team-room')).json()) as {
        room: { id: string }
      }
      // The Needs you button's count says how many things wait on the person (a phone's tab carries the same name).
      const chats = page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: /^Needs you/ })
      const waitingCount = async () =>
        Number((await chats.getAttribute('aria-label'))?.match(/(\d+) waiting/)?.[1] ?? 0)
      await expect(chats).toBeVisible()
      // The count settles once every read has answered: take it when two reads a second apart agree.
      let before = await waitingCount()
      for (let settled = false; !settled;) {
        await page.waitForTimeout(1000)
        const now = await waitingCount()
        settled = now === before
        before = now
      }
      const sent = await page.request.post(`/api/rooms/${team.room.id}/messages`, {
        headers: { ...web, 'Idempotency-Key': tag('ask') },
        data: { text: '@reviewer ask me to pick' },
      })
      expect(sent.status(), await sent.text()).toBeLessThan(300)
      // 3.24.0: the question card sits in the conversation (no Needs you strip above it).
      const card = page.locator('#bold-room-stream').getByRole('region', { name: 'reviewer asks' })
      await expect(card).toBeVisible({ timeout: 30_000 })
      // The reviewer's question adds exactly one to the count while it waits...
      await expect.poll(waitingCount, { timeout: 30_000 }).toBe(before + 1)
      // Where another request just was, a press doesn't count for half a second.
      await pressReady(card.getByRole('button', { name: 'develop' }))
      await card.getByRole('button', { name: 'develop' }).click()
      await expect(card).toHaveCount(0, { timeout: 30_000 })
      // ...and answering it takes that one away again (the dock ring's "clears" check).
      await expect.poll(waitingCount, { timeout: 30_000 }).toBe(before)
      if (viewport.width > 860) {
        await expect(page.locator('.bold-question-note').last()).toContainText(
          'you answered: develop',
        )
      }
    })
  })
}
