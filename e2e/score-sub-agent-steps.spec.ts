import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ChatWork } from '../packages/contract/src/index.ts'
import { noSideScroll, withAgents } from './goal-helpers.ts'
import { LONG_STEP, scenes, withSteps } from './sub-agent-scenes.ts'
import { at } from './work-status-scenes.ts'

// What each sub-agent does now, in "Work status", on made-up answers of the server: while the steps change nothing moves, neither in the
// card nor beneath it. How the server makes its answers is proven in apps/server/test/runtimes/coding-long-step.test.ts.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const WIDTHS = (process.env['SCORE_WORK_WIDTHS'] ?? '1440,390').split(',').map(Number)
const HEIGHT: Record<number, number> = { 1920: 1080, 1440: 900, 1000: 800, 390: 844 }

/** News of a long turn, as the server sends it. */
const tell = (page: Page) =>
  page.evaluate((updatedAt) => {
    const data = { seq: 1, type: 'long-work.changed', ts: updatedAt, data: { runId: 'run', state: 'working', now: null, updatedAt } } // prettier-ignore
    const news = { data: JSON.stringify(data), lastEventId: '1' }
    for (const stream of (window as unknown as { streams: EventSource[] }).streams)
      if (stream.readyState === 1) stream.dispatchEvent(new MessageEvent(data.type, news))
  }, at('17:00'))
const keepStreams = () => {
  const streams: EventSource[] = []
  const Real = window.EventSource
  window.EventSource = class extends Real {
    constructor(...args: ConstructorParameters<typeof EventSource>) {
      super(...args)
      streams.push(this)
    }
  }
  Object.assign(window, { streams })
}

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of WIDTHS)
    test(`what each sub-agent does now, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(240_000)
      // There the results lie over the chat.
      const over = width <= 1180
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: HEIGHT[width] ?? 900 },
      })
      page.setDefaultTimeout(20_000)
      await page.addInitScript(keepStreams)
      /** The pictures for the design check, when asked for (SCORE_WORK_SHOTS=<folder>). */
      const shot = async (what: string) => {
        await noSideScroll(page)
        const folder = process.env['SCORE_WORK_SHOTS']
        if (folder) await page.screenshot({ path: join(folder, `${what}-${width}-${colorScheme}.png`) }) // prettier-ignore
      }
      let now: ChatWork | null = null
      let here: string | null = null
      await page.route(/\/api\/work-status/, (route) => {
        if (route.request().method() === 'POST') return route.fulfill({ status: 204 })
        if (route.request().url().endsWith('/home')) return route.continue()
        return route.fulfill({ json: { asOfSeq: 0, work: now } })
      })
      await page.route(
        /\/api\/coding-agents\/at-work/,
        (route) =>
        route.fulfill({ json: { asOfSeq: 0, running: { ...now!.running, at: at('17:00'), turns: [] } } }), // prettier-ignore
      )
      const card = page.getByRole('region', { name: 'Work status' }).filter({ visible: true })
      const dialog = page.getByRole('dialog', { name: 'Work status' })
      const box = page.getByRole('combobox', { name: /^(Message|Write to)/ })
      const beneath = page.getByRole('heading', { name: 'Agents in this chat' }).filter({ visible: true }) // prettier-ignore
      /** Every line of the card or the window, the card itself, and what stands under it. */
      const places = async (root = card) => ({
        ...{ root: await root.boundingBox(), beneath: await beneath.boundingBox() },
        lines: await root.locator('h4, .wst-row, .wst-step').evaluateAll(
          (all) =>
            all.map((one) => [one.className, one.getBoundingClientRect().y, one.getBoundingClientRect().height]), // prettier-ignore
        ),
      })
      const step = (task: string, root = card) =>
        root.getByRole('listitem').filter({ hasText: task }).locator('.wst-step')

      await withAgents(page, `sub${colorScheme}${width}`, async (ids) => {
        const askId = 'ask-sub'
        const all = scenes(ids, askId)
        const open = async (scene: string) => {
          now = all[scene]!
          await page.goto(`/b?with=${ids[0]}`)
          await expect(box).toBeVisible()
          if (over) {
            await page.getByRole('button', { name: 'Results', exact: true }).first().click()
          }
          await expect(card).toBeVisible()
        }
        const approval = (roomId: string) => ({
          ...{ id: askId, origin: 'score-run', phase: 'human_pending', status: 'pending' },
          refs: [{ kind: 'run', runId: 'run' }, { kind: 'room', roomId }],
          ...{ actionable: true, linkedTo: null, agentId: ids[0], title: 'A subagent of Atlas wants to run this' }, // prettier-ignore
          ...{ command: 'npm install focus-trap', cwd: '/srv/app', description: '', choices: ['once', 'deny'] }, // prettier-ignore
          ...{ createdAt: at('16:58'), expiresAt: null, decision: null, delivery: 'none', blocking: null }, // prettier-ignore
        }) // prettier-ignore
        await page.route(
          /\/api\/approvals\?/,
          (route) =>
          route.fulfill({ json: { asOfSeq: 1, items: here && now?.agents[0]?.state === 'asks' ? [approval(here)] : [], nextCursor: null } }), // prettier-ignore
        )

        let size: { y: number; root: unknown; under: unknown } | null = null
        for (const scene of Object.keys(all)) {
          await open(scene)
          if (!here) {
            const answer = await page.request.get(`/api/agents/${ids[0]}/direct`)
            here = ((await answer.json()) as { room: { id: string } }).room.id
          }
          await shot(scene)
          if (scene.startsWith('nolist')) continue
          const body = card.locator('.wst-body')
          expect(await body.evaluate((one) => one.scrollHeight - one.clientHeight), scene).toBeLessThanOrEqual(0) // prettier-ignore
          // A sub-agent with a step takes two of the ten lines, no more and no less.
          for (const one of await card.locator('.wst-item.is-two').all())
            expect((await one.boundingBox())!.height).toBe(width <= 900 ? 72 : 64)
          const { root, beneath: under } = await places()
          // Over the chat the request itself stands over the results, as before.
          const above = over && scene.endsWith('yes') ? root!.y - size!.y : 0
          for (const box of [root!, under!]) box.y -= above
          size ??= { y: root!.y, root, under }
          // One height, whatever runs, and what stands beneath keeps its place.
          expect({ y: root!.y, root, under }, scene).toEqual(size)
          await expect(card.locator('.wst-step')).toHaveCount({ 'one-fail': 0, 'four-a': 0, 'four-yes': 0, 'one-work': 1, 'one-start': 1, 'one-yes': 1, 'one-cmd': 1 }[scene] ?? 2) // prettier-ignore
        }

        // The steps change in an open page: nothing moves, and the newest one is reached.
        const menu = 'Repair the menu on small screens'
        for (const scene of ['two-agent', 'nolist-two']) {
          await open(scene)
          await expect(step(menu)).toHaveText('Reads src/menu/Menu.tsx')
          const before = await places()
          for (const [said, words] of [
            [LONG_STEP, LONG_STEP.replace('Reading', 'Reads')],
            ['Running npm test -- menu', 'Runs npm test -- menu'],
          ] as const) {
            now = withSteps(all[scene]!, said)
            await tell(page)
            await expect(step(menu)).toHaveText(words)
            expect(await places(), words).toEqual(before)
          }
          // The step begins where the task begins.
          const left = (one: Element) => {
            const range = document.createRange()
            range.selectNodeContents(one)
            return Math.round(range.getBoundingClientRect().x * 10) / 10
          }
          const line = card.getByRole('listitem').filter({ hasText: menu })
          expect(await line.locator('.wst-step').evaluate(left)).toBe(await line.locator('.wst-text').evaluate(left)) // prettier-ignore
        }
        // More of them come and go: the lines change, the card doesn't.
        await open('two-agent')
        const two = await places()
        for (const [scene, count] of [
          ['four-a', 0],
          ['one-work', 1],
          ['two-agent', 2],
        ] as const) {
          now = all[scene]!
          await tell(page)
          await expect(card.locator('.wst-step')).toHaveCount(count)
          const { root, beneath: under } = await places()
          expect({ root, under }, scene).toEqual({ root: two.root, under: two.beneath })
        }

        // All steps: every sub-agent has its step there, and room for two lines of it.
        for (const [scene, name] of [
          ...([
            ['two-agent', 'all-two'],
            ['four-a', 'all-four'],
          ] as const),
          ...([
            ['four-yes', 'all-yes'],
            ['two-room', 'all-room'],
          ] as const),
        ] as const) {
          await open(scene)
          await card.getByRole('button', { name: /^All \d+ steps/ }).click()
          await expect(dialog.getByRole('heading', { name: 'Work status' })).toBeFocused()
          const subs = all[scene]!.running.items.length
          await expect(dialog.locator('.wst-step')).toHaveCount(subs)
          const before = await places(dialog)
          now = withSteps(all[scene]!, LONG_STEP)
          await tell(page)
          await expect(step(menu, dialog)).toHaveText(LONG_STEP.replace('Reading', 'Reads'))
          expect(await places(dialog), scene).toEqual(before)
          await shot(name)
        }
        if (width <= 900)
          for (const [scene, name] of [
            ['two-agent', 'phone-two'],
            ['four-a', 'phone-four'],
            ['nolist-one', 'phone-nolist'],
          ] as const) {
            // prettier-ignore
            await open(scene)
            await shot(name)
          }
      })
      await page.close()
    })
