import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import {
  makeRoom,
  messageWith,
  openBoldRoomById,
  openSteps,
  streamOf,
} from './bold-chat-helpers.ts'
import { callHook } from './bold-connections-look-helpers.ts'
import { pressReady } from './press-ready.ts'
import { makeWorker, send } from './score-worker.ts'

// RT.U3-18, in fake mode: the bell's card says how many calls of an app wait for its answer, and the steps by which agents ask
// each other read as words.
const web = { 'x-score-client': 'web' }
const out = process.env['SCORE_CALLS_SHOTS']
const shot = async (page: Page, name: string, width: number) => {
  if (!out) return
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: join(out, `calls-${name}-${width}.png`) })
}

for (const width of [1440, 390])
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: 'light' })

    test('a card says how many calls wait behind it, and nothing when none do', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      const agentId = await makeWorker(page)
      const app = `Portal ${agentId.slice(-4)}`
      const made = await page.request.post('/api/triggers', {
        headers: web,
        data: {
          ...{ name: `Questions ${agentId}`, app, mapping: { ref: 'id' }, agentId },
          ...{ template: 'Do {{id}} [fake:dangerous]', reportBack: { mode: 'off' } },
          closeWhenAnswered: true,
        },
      })
      expect(made.ok(), await made.text()).toBe(true)
      const { trigger, secret } = (await made.json()) as { trigger: { id: string }; secret: string }
      const statuses = []
      for (const ref of ['one', 'two', 'three'])
        statuses.push(
          (await callHook(page, trigger.id, secret, JSON.stringify({ id: ref }), ref)).status(),
        )
      expect(statuses).toEqual([200, 202, 202])

      await page.goto(`/b/agents`)
      await page
        .getByRole('navigation', { name: 'Main' })
        .getByRole('button', { name: /^Needs you/ })
        .click()
      const panel = page.locator('.bold-needs-panel')
      // Other tests of this server ask too: only this agent's card is looked at.
      const card = panel.getByRole('region', { name: `Worker ${agentId.slice(-4)}` })
      const line = card.locator('.bold-waits-behind')
      await expect(line).toHaveText(`2 more from ${app} wait behind this`, { timeout: 30_000 })
      await line.scrollIntoViewIfNeeded()
      await shot(page, 'behind', width)

      const refuse = card.getByRole('button', { name: 'Don’t', exact: true })
      await refuse.click()
      await expect(line).toHaveText(`1 more from ${app} waits behind this`, { timeout: 30_000 })
      // The next one came where the one before was: it is grey for a moment.
      await pressReady(refuse)
      await refuse.click()
      await expect(line).toHaveCount(0, { timeout: 30_000 })
      await expect(refuse).toBeVisible({ timeout: 30_000 })
      await expect(line).toHaveCount(0)
      await pressReady(refuse)
      await refuse.click()
      await expect(card).toHaveCount(0, { timeout: 30_000 })
      await page.request.delete(`/api/triggers/${trigger.id}`, { headers: web })
    })

    test('the steps of an agent that asks others are words, in the chat and in Activity', async ({
      page,
    }) => {
      test.setTimeout(90_000)
      const ids = [await makeWorker(page, false), await makeWorker(page, false)]
      const [lead, other] = ids as [string, string]
      const room = await makeRoom(page, 'words', ids, lead)
      await openBoldRoomById(page, room.id)
      await send(page, `Ask the other [fake:ask ${other}]`)
      const words = `Worker ${other.slice(-4)}: What do you find?`
      const reply = messageWith(page, 'I asked them all.')
      await expect(reply).toBeVisible({ timeout: 30_000 })
      await openSteps(reply.getByRole('button', { name: /done · 1 step/ }))
      const row = reply.locator('summary').filter({ hasText: 'Asked' })
      await expect(row).toContainText(words)
      await expect(row).toBeVisible()
      await shot(page, 'asked', width)
      await row.click()
      await expect(streamOf(page)).not.toContainText('"to"')
      await shot(page, 'asked-open', width)
      if (width === 390) return
      await page.getByRole('tab', { name: /^Activity/ }).click()
      await expect(page.getByRole('tabpanel')).toContainText(words)
      await expect(page.getByRole('tabpanel')).not.toContainText('"to"')
      await shot(page, 'activity', width)
    })
  })
