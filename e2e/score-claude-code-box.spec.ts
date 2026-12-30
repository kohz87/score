import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { CodingBox } from '../packages/contract/src/index.ts'
import { api, from, openRoom, removeCodingAgent, say } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// Decision 266: where a Claude Code agent's commands run. The stand-in program is too old for the box, so its state and what a step or a card
// is marked with are told to the page here; the choice itself goes to the server. No real program is started.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

/** The pictures for the design check, when asked for (SCORE_CC_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_CC_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`) })
}
const BOX = 'In a closed box, without asking'
const HERE = 'On this computer, asks each time'

async function withAgent(page: Page, tag: string, work: (id: string) => Promise<void>) {
  const id = `box-${tag}-${Date.now().toString(36)}`
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    await page.goto('/b/agents')
    await api(page, 'coding-agents', {
      ...{ id, name: id, runtime: 'claude-code', permission: 'workspace-write' },
      ...{ acknowledgeReads: true, style: { color: '#19C39A', shape: 'hexagon' } },
    })
    try {
      await work(id)
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await removeCodingAgent(page, id)
    }
  })
}
type Json = Record<string, unknown>
/** Every answer of the server with some of its objects changed, however deep they are. */
const told = (page: Page, change: (one: Json) => Json) => {
  const walk = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(walk)
      : value !== null && typeof value === 'object'
        ? change(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v)])))
        : value
  return page.route(/\/api\/(?!stream)/, async (route) => {
    const answer = await route.fetch()
    if (!answer.headers()['content-type']?.includes('json'))
      return route.fulfill({ response: answer })
    return route.fulfill({ response: answer, json: walk(await answer.json()) })
  })
}
const boxed = (page: Page, problem: string | null) =>
  told(page, (one) =>
    'heldGroups' in one && one['box']
      ? { ...one, box: { ...(one['box'] as CodingBox), problem } }
      : one,
  )
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)
const cardsOf = (root: Locator) => root.locator('.score-approval-answers').locator('xpath=..')

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1920, 1440, 768, 390])
    test.describe(`${colorScheme} ${width}px`, () => {
      test.use({ colorScheme, viewport: { width, height: width === 390 ? 844 : 900 } })
      const name = (what: string) => `box-${what}-${width}-${colorScheme}`
      const small = width <= 860

      test('the choice on the agent’s page', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `${colorScheme}${width}`, async (id) => {
          await boxed(page, null)
          const card = page.getByRole('region', { name: 'Commands' })
          const show = async () => {
            await page.goto(`/b/agents/${id}#agent-safety`)
            // The same address again loads nothing anew.
            await page.reload()
            await expect(card).toContainText(BOX, { timeout: 20_000 })
            await expect(page.locator('.bold-coding').getByText(/^Loading/)).toHaveCount(0)
            await card.scrollIntoViewIfNeeded()
            await noSideScroll(page)
          }
          await show()
          await expect(card).toContainText('It can’t reach your other files')
          await shot(page, name('on'))
          const height = async () => Math.round((await card.boundingBox())!.height)
          const before = await height()
          if (small) {
            await expect(card).toContainText('You can change this on a computer.')
            await expect(card.getByRole('radio')).toHaveCount(0)
          } else {
            await card.getByRole('radio', { name: HERE }).click()
            await expect(card.getByRole('radio', { name: HERE })).toBeChecked()
            await expect(card.getByRole('radio', { name: HERE })).toBeEnabled()
            await page.mouse.move(0, 0)
            await shot(page, name('off'))
            expect(await height()).toBe(before)
            await card.getByRole('radio', { name: BOX }).click()
            await expect(card.getByRole('radio', { name: BOX })).toBeChecked()
          }
          await page.unrouteAll({ behavior: 'ignoreErrors' })
          await boxed(
            page,
            'The box can’t start: the program bubblewrap is missing on this computer. Commands ask as before.',
          )
          await show()
          await expect(card).toContainText('Commands ask as before.')
          await shot(page, name('broken'))
          expect(await height()).toBe(before)
        })
      })

      test('a step in the box, and the card of a command that leaves it', async ({ page }) => {
        test.setTimeout(120_000)
        await withAgent(page, `c${colorScheme}${width}`, async (id) => {
          let kind: 'leaves' | 'downloads' = 'leaves'
          await told(page, (one) =>
            one['kind'] === 'tool' && one['tool'] === 'Bash'
              ? { ...one, inBox: true }
              : 'actionable' in one && one['program']
                ? {
                    ...one,
                    ...(kind === 'downloads'
                      ? {
                          title: 'May download packages from the npm registry',
                          command: 'npm install',
                          description:
                            'May download packages from the npm registry\nFor this job. The command stays in the box.',
                        }
                      : {}),
                    program: { ...(one['program'] as Json), box: kind },
                  }
                : one,
          )
          const room = await openRoom(page, 'box', id)
          await say(room, `@${id} [fixture:asks] build it`)
          const card = cardsOf(room).first()
          await expect(card).toBeVisible({ timeout: 30_000 })
          await page.reload()
          await expect(card).toContainText('Runs on this computer as you, outside the box')
          await expect(card).toContainText(`${id} says: “`)
          await noSideScroll(page)
          await card.getByRole('button', { name: 'Approve' }).scrollIntoViewIfNeeded()
          await shot(page, name('leaves'))
          kind = 'downloads'
          await page.reload()
          await expect(card).toContainText('For this job. The command stays in the box.')
          await card.getByRole('button', { name: 'Approve' }).scrollIntoViewIfNeeded()
          await shot(page, name('downloads'))
          await card.getByRole('button', { name: 'Approve' }).click()
          await expect(from(room, id).last()).toContainText('It was allowed.', { timeout: 30_000 })
          await page.reload()
          const head = from(room, id).last().locator('.chat-step-head')
          await expect(head).toContainText('in the box')
          await noSideScroll(page)
          await shot(page, name('folded'))
          await head.click()
          await expect(from(room, id).last().locator('summary').first()).toContainText('In the box')
          await shot(page, name('steps'))
        })
      })
    })
