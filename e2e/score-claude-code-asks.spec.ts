import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { openSteps } from './bold-chat-helpers.ts'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// The questions of Claude Code as cards (RT.CC-11), the whole way in fake mode: the stand-in program starts Score's own
// bridge, its question becomes a card, and the answer goes back over the same way. No real program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`), fullPage: false })
}
const cardsOf = (root: Locator | Page) =>
  root.locator('.score-approval-answers').locator('xpath=..')
const answer = (card: Locator, name: string) => card.getByRole('button', { name, exact: true })
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
/** An agent on Workspace write, for the length of one test. It shares the places of Claude Code with other tests. */
async function withAgent(page: Page, tag: string, work: (id: string) => Promise<void>) {
  const id = `asks-${tag}-${Date.now().toString(36)}`
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    try {
      await page.goto('/b/agents')
      await api(page, 'coding-agents', {
        ...{ id, name: id, runtime: 'claude-code', permission: 'workspace-write' },
        ...{ acknowledgeReads: true, style: { color: '#19C39A', shape: 'hexagon' } },
      })
      await work(id)
    } catch (error) {
      // Its own failure is the one to show, not that of an agent that can't go because it still waits.
      await removeCodingAgent(page, id).catch(() => undefined)
      throw error
    }
    await removeCodingAgent(page, id)
  })
}

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 390])
    test.describe(`${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })
      const name = (what: string) => `${what}-${width}-${colorScheme}`

      test('a question waits as a card, and a yes lets the program go on', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `${colorScheme}${width}`, async (id) => {
          const room = await openRoom(page, 'asks', id)
          await say(room, `@${id} [fixture:asks] build it`)
          const card = cardsOf(room).first()
          await expect(card).toContainText('npm run build -- --mode staging', { timeout: 30_000 })
          await expect(card).toContainText('Runs on this computer as you, outside any sandbox.')
          await expect(card).toContainText('The agent calls it: “Builds the staging version”')
          await expect(card).toContainText('Score can’t see everything that a command does.')
          // What stands in the folder's files can change, so there is no yes for the whole job.
          await expect(card).toContainText('“Always for this job” isn’t offered')
          await expect(answer(card, 'Always for this job')).toHaveCount(0)
          await expect(from(room, id).last()).toContainText('Waiting for your approval')
          await noSideScroll(page)
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('command'))
          await answer(card, 'Approve').click()
          await expect(from(room, id).last()).toContainText('It was allowed.', { timeout: 30_000 })
          await expect(cardsOf(room)).toHaveCount(0)
        })
      })

      test('a long command opens whole; “always” says when it ends', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `l${colorScheme}${width}`, async (id) => {
          const room = await openRoom(page, 'askslong', id)
          await say(room, `@${id} [fixture:askslong] measure it`)
          const card = cardsOf(room).first()
          await expect(card).toContainText('/tmp/example-sizes', { timeout: 30_000 })
          await expect(card).toContainText('until the job ends, 12 hours at most')
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('long'))
          await card.getByRole('button', { name: 'Show all of it' }).click()
          const call = card.locator('.score-approval-call')
          expect(await call.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
          await expect(call).toContainText('part-14.txt')
          await noSideScroll(page)
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('long-open'))
          await answer(card, 'Always for this job').click()
          await expect(from(room, id).last()).toContainText('It was allowed.', { timeout: 30_000 })
        })
      })

      test('settings and hidden code are refused with a sentence, and no card comes', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await withAgent(page, `r${colorScheme}${width}`, async (id) => {
          const room = await openRoom(page, 'askssettings', id)
          await say(room, `@${id} [fixture:askssettings] set it up`)
          const reply = from(room, id).last()
          await expect(reply).toContainText('done · 2 steps · 2 failed', { timeout: 30_000 })
          await expect(cardsOf(room)).toHaveCount(0)
          await expect(reply).not.toContainText('It was allowed.')
          await openSteps(reply.getByRole('button', { name: /2 steps/ }))
          // The person can read why, not only that it failed.
          await reply.locator('summary', { hasText: 'settings.json' }).click()
          await expect(reply).toContainText('Score keeps this from every agent')
          await shot(page, name('refused'))
        })
      })

      test('several at once each have an answer, and a long file can be read whole', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await withAgent(page, `m${colorScheme}${width}`, async (id) => {
          const room = await openRoom(page, 'asksmany', id)
          await say(room, `@${id} [fixture:asksmany] tidy up`)
          const card = cardsOf(room).first()
          await expect(card).toContainText('rm -r build', { timeout: 30_000 })
          // With two more behind it, the card holds its answers whole: nothing of it has to be scrolled.
          const body = card.locator(
            'xpath=ancestor-or-self::*[contains(@class,"bold-approval-body")]',
          )
          await expect
            .poll(() => body.evaluate((el) => el.scrollHeight - el.clientHeight))
            .toBeLessThanOrEqual(1)
          await shot(page, name('several'))
          await answer(card, 'Don’t').click()
          await expect(card).toContainText('docs.example.com', { timeout: 15_000 })
          await expect(card).toContainText('Every page of docs.example.com')
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('page'))
          await answer(card, 'Approve').click()
          await expect(card).toContainText('/srv/example/notes.md', { timeout: 15_000 })
          await expect(card).toContainText('is hidden above')
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('file'))
          const open = card.getByRole('button', { name: /^Show all \d+ lines$/ })
          await open.click()
          const call = card.locator('.score-approval-call')
          expect(await call.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true)
          await noSideScroll(page)
          await answer(card, 'Approve').scrollIntoViewIfNeeded()
          await shot(page, name('file-open'))
          await answer(card, 'Approve').click()
          await expect(from(room, id).last()).toContainText('done · 3 steps · 1 failed', {
            timeout: 30_000,
          })
          await expect(from(room, id).last()).toContainText('It was not allowed.')
        })
      })

      test('it is under the bell too, and Stop closes it for good', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `s${colorScheme}${width}`, async (id) => {
          const room = await openRoom(page, 'asksstop', id)
          await say(room, `@${id} [fixture:asks] build it`)
          await expect(cardsOf(room).first()).toBeVisible({ timeout: 30_000 })
          await page
            .getByRole('navigation', { name: 'Main' })
            .getByRole('button', { name: /^Needs you/ })
            .click()
          const panel = page.locator('.bold-needs-panel')
          await expect(panel).toContainText('npm run build -- --mode staging')
          await expect(panel).toContainText('outside any sandbox')
          await shot(page, name('bell'))
          await page.keyboard.press('Escape')
          await from(room, id)
            .getByRole('button', { name: /^Stop reply from/ })
            .click()
          await expect(from(room, id).filter({ hasText: 'This run was stopped.' })).toBeVisible({
            timeout: 30_000,
          })
          await expect(cardsOf(room)).toHaveCount(0)
          await expect(room).not.toContainText('It was allowed.')
        })
      })

      test('the agent’s page says what it asks for', async ({ page }) => {
        await withAgent(page, `p${colorScheme}${width}`, async (id) => {
          await page.goto(`/b/agents/${encodeURIComponent(id)}`)
          const access = page.getByRole('region', { name: 'Access' })
          await expect(access).toContainText(
            'Edits files in its folder. Asks you before anything else, unless it only reads',
          )
          await access.getByRole('button', { name: 'Change access' }).click()
          await expect(access).toContainText('asks you before anything else, unless')
          await noSideScroll(page)
          await access.scrollIntoViewIfNeeded()
          await shot(page, name('access'))
        })
      })
    })
