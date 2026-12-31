import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ChatRunning, RunningItem } from '../packages/contract/src/index.ts'
import { api, removeCodingAgent } from './coding-helpers.ts'
import { withLock } from './locks.ts'
import { pair } from './pair.ts'
import { setScorePassword } from './score-worker.ts'

// What runs beside a turn (decisions 246 and 260), in a chat whose agent keeps no list. Nothing in fake mode works long, so the server's answers are made up here; what they are made from is
// proven in apps/server/test/runtimes/coding-long-running*.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

/** The pictures for the design check, when asked for (SCORE_RUNNING_SHOTS=<folder>). */
async function shot(page: Page, name: string) {
  const folder = process.env['SCORE_RUNNING_SHOTS']
  if (folder) await page.screenshot({ path: join(folder, `${name}.png`) })
}
const noSideScroll = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true)

const START = Date.UTC(2026, 9, 24, 9)
const min = (n: number) => new Date(START + n * 60_000).toISOString()
const item = (id: string, name: string, at: number, over: Partial<RunningItem> = {}) => ({
  ...{ runId: 'run', id, agentId: 'atlas', kind: 'command' as const, name, state: 'running' },
  ...{ exitCode: null, startedAt: min(at), endedAt: null, canStop: true, only: false },
  ...over,
})
const three = [
  item('1', 'npm run dev', 154),
  item('2', 'Write tests for the export', 198, { kind: 'agent' }),
  item('3', 'npm run test:orders', 242),
]
const output = Array.from({ length: 60 }, (_, n) => `ok ${n + 1}  keeps the filter`).join('\n')

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of [1440, 1920, 390])
    test(`what runs beside a turn, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(120_000)
      const phone = width === 390
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: phone ? 844 : width === 1920 ? 1080 : 900 },
      })
      page.setDefaultTimeout(20_000)
      const name = (what: string) => `${what}-${width}-${colorScheme}`
      const id = `atlas-${colorScheme}${width}-${Date.now().toString(36)}`
      await pair(page, 'score-agent')
      await setScorePassword(page)
      await withLock('roster', async () => {
        try {
          await page.goto('/b/agents')
          await api(page, 'coding-agents', {
            ...{ id, name: 'Atlas', runtime: 'claude-code', permission: 'workspace-write' },
            acknowledgeReads: true,
            style: { color: '#19C39A', shape: 'triangle' },
          })
          await look(page, id)
        } finally {
          await removeCodingAgent(page, id, 'Atlas')
        }
      })
      await page.close()

      async function look(page: Page, id: string) {
        const sent: string[] = []
        let now: Partial<ChatRunning> | null = null
        const strip = page.getByRole('region', { name: 'Work in progress' })
        await page.route(/\/api\/coding-agents\/(?:at-work|runs\/run\/)/, async (route) => {
          const url = new URL(route.request().url())
          if (route.request().method() === 'POST') {
            sent.push(url.pathname.split('/runs/run/')[1]!)
            return route.fulfill({ status: 204 })
          }
          if (url.pathname.endsWith('/output'))
            return route.fulfill({ json: { text: output, cut: true } })
          const turn = {
            ...{ runId: 'run', state: 'working', now: 'Bash: npm run test:orders', steps: [] },
            ...{ stepsLeft: 0, agentId: id, messageId: 'message', startedAt: min(0) },
            roomId: url.searchParams.get('roomId'),
          }
          const running = { at: min(255), items: [], itemsLeft: 0, over: [], turns: now ? [turn] : [], ...now } // prettier-ignore
          return route.fulfill({ json: { asOfSeq: 0, running } })
        })
        await page.route(/\/api\/work-status/, (route) => {
          if (route.request().method() === 'POST') return route.fulfill({ status: 204 })
          if (route.request().url().endsWith('/home')) return route.continue()
          const items = (now?.items ?? []).map((one) => ({ ...one, agentId: id }))
          const beside = { itemsLeft: 0, over: [], ...now, items }
          const at = min(255)
          const agent = { agentId: id, runId: 'run', roomId: 'room', messageId: 'message', state: 'works', forAgent: null, waitsFor: null, now: null, startedAt: min(0), endedAt: null, ask: null, done: 0, total: 0, steps: [], stepsLeft: 0, changedAt: null, listIsOver: false } // prettier-ignore
          const work = { at, show: beside.items.length > 0, goal: null, done: 0, total: 0, agents: now ? [agent] : [], pauses: [], earlier: [], running: beside } // prettier-ignore
          return route.fulfill({ json: { asOfSeq: 0, work } })
        })
        const open = async (next: typeof now) => {
          now = next
          await page.goto(`/b?with=${id}`)
          await expect(page.getByRole('combobox', { name: /^Message/ })).toBeVisible()
          if (next) await expect(strip).toBeVisible()
        }
        const places = (...names: string[]) =>
          page.evaluate(
            (names) =>
              names.map((name) => {
                const all = [...document.querySelectorAll(name)].filter((one) => one.clientWidth)
                const { x, y, width, height } = all[0]!.getBoundingClientRect()
                return [name, ...[x, y, width, height].map(Math.round)]
              }),
            names,
          )
        const still = ['.goal-strip', '.bold-room-composer', '.stream']
        const card = page.getByRole('region', { name: 'Work status' })
        const list = page.getByRole('dialog', { name: 'Work status' })

        await open(null)
        await expect(strip).toHaveCount(0)
        // How full the chat is stands before the quota (decision 276); a phone has a dot between the two.
        const quota = page.locator('.bold-quota-pill')
        await expect(quota).toBeVisible()
        await expect(page.locator('.cx-meter')).toBeVisible()
        expect(await quota.evaluate((pill) => getComputedStyle(pill, '::before').content)).toBe(phone ? '"·"' : 'none') // prettier-ignore
        await shot(page, name('before'))
        // The strip has one size, whatever runs beside the work.
        await open({})
        const bare = await places(...still)
        await open({ items: three as RunningItem[] })
        const count = strip.getByRole('button', { name: /^3 running/ }) // prettier-ignore
        // Beside the chat Results says it.
        await expect(count).toHaveCount(phone ? 1 : 0)
        expect(await places(...still)).toEqual(bare)
        await noSideScroll(page)
        await shot(page, name('running'))
        if (phone) {
          // The list lies over the page: nothing moves.
          await count.click()
          await expect(list.getByRole('listitem')).toHaveCount(3)
          await shot(page, name('running-list'))
          await page.keyboard.press('Escape')
          await expect(list).toHaveCount(0)
          expect(await places(...still)).toEqual(bare)
        }

        // In the panel.
        const results = page.getByRole('button', { name: 'Results', exact: true })
        const showPanel = async () => {
          if (!(await card.isVisible())) await results.first().click()
          await expect(card).toBeVisible()
        }
        await showPanel()
        await expect(card.getByRole('listitem').first()).toContainText('1 h 41 min')
        for (const button of await card.getByRole('button').all())
          expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(phone ? 44 : 28)
        await noSideScroll(page)
        await shot(page, name('running-card'))
        await card.getByRole('button', { name: 'Output: npm run test:orders' }).click()
        const window = page.getByRole('dialog', { name: 'npm run test:orders' })
        await expect(window).toContainText('running for 13 min · only the end is kept')
        const lines = window.getByLabel('The last lines')
        await expect(lines).toContainText('ok 60')
        // It stands at the end, and scrolls in itself.
        await expect.poll(() => lines.evaluate((at) => at.scrollHeight - at.scrollTop - at.clientHeight)).toBeLessThan(2) // prettier-ignore
        await noSideScroll(page)
        await shot(page, name('running-output'))
        await window.getByRole('button', { name: 'Stop' }).click()
        await expect.poll(() => sent).toEqual(['tasks/3/stop'])
        await page.keyboard.press('Escape')
        await expect(window).toHaveCount(0)

        const failed = item('3', 'npm run test:orders', 242, { state: 'failed', exitCode: 1, endedAt: min(250), canStop: false }) // prettier-ignore
        await open({ items: [three[0], failed] as RunningItem[] })
        if (phone) await expect(strip.getByRole('button', { name: /^1 failed/ })).toBeVisible()
        expect(await places(...still.slice(0, 2))).toEqual(bare.slice(0, 2))
        await showPanel()
        await shot(page, name('running-failed'))
        await card.getByRole('button', { name: 'Output: npm run test:orders' }).click()
        await expect.poll(() => sent.at(-1)).toBe('tasks/3/seen')
        await page.keyboard.press('Escape')

        await open({ items: [{ ...three[0]!, only: true }] as RunningItem[] })
        await showPanel()
        await expect(card.getByTitle('npm run dev · only this keeps the turn open')).toBeVisible()
        await noSideScroll(page)
        await shot(page, name('running-only-this'))

        const many = Array.from({ length: 7 }, (_, n) => item(String(n), `npm run part-${n}`, 200 + n)) // prettier-ignore
        await open({ items: many as RunningItem[] })
        expect(await places(...still.slice(0, 2))).toEqual(bare.slice(0, 2))
        await showPanel()
        await expect(card.getByRole('listitem')).toHaveCount(5)
        await shot(page, name('running-many'))
        await card.getByRole('button', { name: '2 more' }).click()
        await expect(list.getByRole('listitem')).toHaveCount(7)
        await noSideScroll(page)
        await shot(page, name('running-many-open'))
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      }
    })
