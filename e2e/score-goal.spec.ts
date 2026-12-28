import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { api, removeCodingAgent } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// A goal on its card (decision 240). Fake mode has nothing that works on one, so the card says so; how it looks at work,
// paused and ended is shown with made-up answers of the server.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

/** The pictures for the design check, when asked for (SCORE_GOAL_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_GOAL_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`) })
}
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)

async function withAgents(page: Page, tag: string, work: (ids: string[]) => Promise<void>) {
  const ids = ['atlas', 'birch'].map((name) => `${name}-${tag}-${Date.now().toString(36)}`)
  await pair(page, 'score-agent')
  await setScorePassword(page)
  await withLock('roster', async () => {
    try {
      await page.goto('/b/agents')
      for (const [n, id] of ids.entries())
        await api(page, 'coding-agents', {
          ...{
            id,
            name: n ? 'Birch' : 'Atlas',
            runtime: 'claude-code',
            permission: 'workspace-write',
          },
          acknowledgeReads: true,
          style: { color: n ? '#FFB61E' : '#19C39A', shape: 'triangle' },
        })
      await work(ids)
    } finally {
      for (const [n, id] of ids.entries()) await removeCodingAgent(page, id, n ? 'Birch' : 'Atlas')
    }
  })
}

const AT = '2026-10-24T09:00:00.000Z'
/** The goal of the chat as it would be while something works on it. */
async function madeUp(page: Page, goalId: string, atlas: string, birch: string, over: object) {
  const answer = (await (await page.request.get(`/api/goals/${goalId}`)).json()) as {
    goal: Record<string, unknown>
  }
  const one = { agentId: atlas, name: 'Atlas', waitsFor: null, chat: null, state: 'working' }
  const own = (words: string) => ({ ...one, id: words, parentId: 'a', own: true, words })
  const line = { kind: 'see', state: 'met', by: 'Birch', round: 3, note: null }
  const goal = {
    ...answer.goal,
    ...{ state: 'running', round: 4, startedAt: AT },
    parts: [
      { ...one, id: 'a', parentId: null, own: false, words: 'Puts the parts together' },
      ...['Say what is missing in a form', 'The reminder emails', 'The table of visitors'].map(own),
      { ...one, id: 'b', parentId: 'a', own: false, agentId: birch, name: 'Birch', words: 'Goes through the app', state: 'waits', waitsFor: 'Atlas' }, // prettier-ignore
    ],
    lines: [
      { ...line, id: '1', kind: 'command', words: 'npm run check', by: null, note: '418 tests passed' }, // prettier-ignore
      { ...line, id: '2', words: 'Every form can be sent at 390 px.' },
      { ...line, id: '3', words: 'A missing answer is named beside its field.', state: 'unchecked', by: null, round: null }, // prettier-ignore
    ],
    ...over,
  }
  await page.unroute(/\/api\/goals/)
  await page.route(/\/api\/goals/, (route) => {
    const url = route.request().url()
    if (url.endsWith('/started')) {
      const { id, roomId, jobId, state, paused } = goal as unknown as Record<string, unknown>
      const text = 'Make the portal easy to use on a phone.'
      const one = { id, roomId, jobId, state, paused, agentId: atlas, name: 'Atlas', text }
      return route.fulfill({ json: { ...answer, goals: state === 'ended' ? [] : [one] } })
    }
    if (url.includes('?')) return route.fulfill({ json: { ...answer, goal: goal.state === 'ended' ? null : goal } }) // prettier-ignore
    return url.includes(goalId) ? route.fulfill({ json: { ...answer, goal } }) : route.continue()
  })
  await page.reload()
}

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 1920, 390])
    test(`a goal in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(180_000)
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: width === 390 ? 844 : width === 1920 ? 1080 : 900 },
      })
      page.setDefaultTimeout(20_000)
      const name = (what: string) => `${what}-${width}-${colorScheme}`
      await withAgents(page, `${colorScheme}${width}`, async ([atlas, birch]) => {
        await page.goto(`/b?with=${atlas}`)
        const box = page.getByRole('combobox', { name: /^Message/ })
        await box.fill('Half a sentence')
        await page.getByRole('button', { name: 'Attach, voice and commands' }).click()
        await page.getByRole('button', { name: 'Start long work' }).click()
        const card = page.getByRole('region', { name: 'Goal', exact: true })
        await expect(card).toBeVisible({ timeout: 20_000 })
        await expect(box).toHaveValue('Half a sentence')
        await expect(card.getByText('This Score can’t start long work yet.')).toBeVisible()
        await expect(card.getByRole('button', { name: 'Start', exact: true })).toHaveCount(0)
        // Discarded, the chat takes another one, with words this time.
        await card.getByRole('button', { name: 'Discard' }).click()
        await expect(page.getByText('You discarded this goal.')).toBeVisible()
        await expect(box).toBeFocused()
        await box.fill('/goal Make the portal easy to use on a phone.')
        await box.press('Enter')
        const text = card.getByRole('textbox', { name: 'Goal' })
        await expect(text).toHaveValue('Make the portal easy to use on a phone.')
        await text.fill(
          `Make the portal easy to use on a phone.\n@${atlas} splits this among its own sub-agents. After each round @${birch} goes through the app and reports back.\nRepeat until nothing serious is left.`,
        )
        await expect(card.getByRole('button', { name: 'Birch' })).toBeVisible()
        await noSideScroll(page)
        await shot(page, name('card'))
        await card.getByRole('button', { name: /^More/ }).click()
        await card.getByRole('button', { name: /^Done when/ }).click()
        await card.getByRole('button', { name: 'Add something to see' }).click()
        await card.getByRole('textbox', { name: 'Something to be seen' }).fill('Every form fits.')
        await card.getByRole('button', { name: 'Birch' }).click()
        await noSideScroll(page)
        await card.getByRole('button', { name: 'Birch' }).scrollIntoViewIfNeeded()
        await shot(page, name('more'))
        // Nothing scrolls inside the card.
        const inner = await card.evaluate((root) =>
          [...root.querySelectorAll('*')]
            .filter(
              (el) =>
                el.scrollHeight > el.clientHeight + 2 &&
                /auto|scroll/.test(getComputedStyle(el).overflowY),
            ) // prettier-ignore
            .map((el) => el.className),
        )
        expect(inner).toEqual([])
        await expect
          .poll(async () => {
            const open = await page.request.get('/api/rooms')
            const { directs } = (await open.json()) as { directs: { id: string; leadAgentId: string }[] } // prettier-ignore
            const room = directs.find(({ leadAgentId }) => leadAgentId === atlas)!.id
            const { goal } = (await (await page.request.get(`/api/goals?roomId=${room}`)).json()) as { goal: { orders: { doneWhen: { words: string }[] } } } // prettier-ignore
            return goal.orders.doneWhen.map(({ words }) => words)
          })
          .toEqual(['Every form fits.'])
        await page.reload()
        await expect(card.getByText('Done when: 1 line')).toBeVisible({ timeout: 20_000 })
        await expect(text).toHaveValue(/Repeat until/)
        await card.getByRole('button', { name: 'Draft it for me' }).click()
        await expect(card.getByText('Done when: 3 lines')).toBeVisible()

        const rooms = (await (await page.request.get('/api/rooms')).json()) as { directs: { id: string; leadAgentId: string }[] } // prettier-ignore
        const roomId = rooms.directs.find(({ leadAgentId }) => leadAgentId === atlas)!.id
        const { goal } = (await (await page.request.get(`/api/goals?roomId=${roomId}`)).json()) as { goal: { id: string } } // prettier-ignore

        await madeUp(page, goal.id, atlas!, birch!, {})
        const strip = page.getByRole('region', { name: 'Goal at work' })
        await expect(strip).toContainText('Round 4 of 10', { timeout: 20_000 })
        await noSideScroll(page)
        await shot(page, name('work'))
        const places = () =>
          page.evaluate(() =>
            ['.goal-strip', '.bold-room-composer', '.stream', '.goal-card'].map((name) => {
              const { x, y, width, height } = document.querySelector(name)!.getBoundingClientRect()
              return [x, y, width, height].map(Math.round)
            }),
          )
        const before = await places()
        await strip.getByRole('button', { name: /4 working/ }).click()
        const over = page.getByRole('region', { name: 'Who does what' })
        await expect(over).toContainText('waits for Atlas')
        // It opens over the chat: nothing else has moved.
        expect(await places()).toEqual(before)
        await shot(page, name('tree'))
        await page.keyboard.press('Escape')
        await strip.getByRole('button', { name: /2 of 3 met/ }).click()
        expect(await places()).toEqual(before)
        await shot(page, name('lines'))
        await page.keyboard.press('Escape')
        await strip.getByRole('button', { name: 'Change' }).click()
        const change = page.getByRole('region', { name: 'Change the goal' })
        await expect(change.getByRole('heading', { name: 'Change the goal' })).toBeFocused()
        // The title is in sight, however tall the card is, and it stays there.
        await expect(change.getByRole('heading', { name: 'Change the goal' })).toBeInViewport({ ratio: 1 }) // prettier-ignore
        await expect(change).toContainText('Holds from round 5')
        await expect(change.getByRole('textbox', { name: 'Goal' })).toHaveCount(width === 390 ? 0 : 1) // prettier-ignore
        expect((await places()).slice(0, 3)).toEqual(before.slice(0, 3))
        await noSideScroll(page)
        await shot(page, name('change'))

        const offers = { noStart: null, agents: [], commands: [], screens: {}, limit: false, draft: false } // prettier-ignore
        await madeUp(page, goal.id, atlas!, birch!, {
          ...{ state: 'paused', offers },
          paused: { reason: 'brake', note: 'The same check failed three times.', at: AT },
        })
        const paused = page.getByRole('region', { name: 'It gets nowhere, so it paused' })
        await expect(paused.getByRole('button', { name: 'Go on' })).toBeVisible({ timeout: 20_000 })
        await expect(strip).toHaveCount(0)
        await paused.scrollIntoViewIfNeeded()
        await noSideScroll(page)
        await shot(page, name('paused'))
        const bell = page.getByRole('button', { name: /^Needs you, / }).filter({ visible: true })
        await bell.first().click()
        const waits = page.getByRole('article', { name: 'Needs you: Atlas’s goal: It gets nowhere, so it paused' }) // prettier-ignore
        await expect(waits.getByRole('link', { name: 'Open the goal' })).toBeVisible()
        await noSideScroll(page)
        await shot(page, name('bell'))

        await madeUp(page, goal.id, atlas!, birch!, {
          ...{ state: 'ended', round: 5, lines: [{ kind: 'command', words: 'npm run check', state: 'met', by: null, round: null, note: '418 tests passed', id: '1' }] }, // prettier-ignore
          ended: { outcome: 'met', note: 'The forms, emails and tables fit on a phone.', at: '2026-10-24T16:27:00.000Z' }, // prettier-ignore
        })
        const met = page.getByRole('region', { name: 'Goal met' })
        await expect(met).toContainText('5 rounds · 7 h 27 min', { timeout: 20_000 })
        await noSideScroll(page)
        await shot(page, name('done'))
        await page.unroute(/\/api\/goals/)
      })
      await page.close()
    })
