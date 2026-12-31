import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ChatWork, HomeWork } from '../packages/contract/src/index.ts'
import { noSideScroll, withAgents } from './goal-helpers.ts'
import { makeRoom } from './rooms.ts'
import { agent, at, home as homeScenes, item, work } from './work-status-scenes.ts'

// What an agent does now where no step of a list says it (decision 278), on made-up answers of the server: in the card, the window with all
// steps, the strip and on Home. While the steps change nothing moves. How the server makes its answers is proven in
// apps/server/test/work-status/now.test.ts and apps/server/test/runtimes/coding-now.test.ts.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const WIDTHS = (process.env['SCORE_WORK_WIDTHS'] ?? '1920,1440,390').split(',').map(Number)
const HEIGHT: Record<number, number> = { 1920: 1080, 1440: 900, 390: 844 }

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
/** A step began in a reply of this room, as the server tells it: with the reply, or of a long turn alone. */
const step = (page: Page, roomId: string, isLong = false) =>
  page.evaluate(
    ([roomId, isLong, ts]) => {
      const data = isLong
        ? { seq: 1, type: 'long-work.changed', ts, data: { runId: 'run', state: 'working', now: null, updatedAt: ts } } // prettier-ignore
        : { seq: 1, type: 'message.updated', ts, data: { roomId, messageId: 'none', parts: [] } }
      const news = { data: JSON.stringify(data), lastEventId: '1' }
      for (const stream of (window as unknown as { streams: EventSource[] }).streams)
        if (stream.readyState === 1) stream.dispatchEvent(new MessageEvent(data.type, news))
    },
    [roomId, isLong, at('17:00')] as const,
  )

const DONE = [
  ['Read the old orders', 'done', '16:12'],
  ['Write the import', 'done', '16:27'],
  ['Run the tests', 'done', '16:44'],
] as Parameters<typeof agent>[1]
const PATH = '/srv/shop/packages/orders/src/import/import.ts'
/** As the server tells it: a command in the words of the model, and since when. */
const does = (words: string | null) => ({
  now: words,
  ...(words?.startsWith('Bash: ') ? { nowSaid: true as const } : {}),
  ...(words === null ? {} : { nowSince: words === 'Thinking' ? null : at(words.startsWith('Bash: ') ? '16:57' : '17:00') }), // prettier-ignore
})
const LONG = 'Bash: Compare every order of the last three years with what the old shop wrote down for it and count the differences' // prettier-ignore

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of WIDTHS)
    test(`what an agent does now, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(180_000)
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
      let now: ChatWork = work([])
      let atHome: HomeWork = homeScenes('r', 'j')['home-none']!
      await page.route(/\/api\/work-status/, (route) => {
        if (route.request().method() === 'POST') return route.fulfill({ status: 204 })
        const isHome = route.request().url().endsWith('/home')
        return route.fulfill({ json: { asOfSeq: 0, ...(isHome ? { home: atHome } : { work: now }) } }) // prettier-ignore
      })
      await page.route(/\/api\/coding-agents\/at-work/, (route) => {
        const [one] = now.agents
        const turn = one && {
          ...{
            runId: 'run',
            state: 'working',
            now: one.now,
            ...(one.nowSaid && { nowSaid: one.nowSaid }),
            steps: [],
            stepsLeft: 0,
          },
          ...{ agentId: one.agentId, roomId: one.roomId, messageId: 'message', startedAt: one.startedAt }, // prettier-ignore
        }
        const turns = turn && now.agents.length === 1 ? [turn] : []
        return route.fulfill({ json: { asOfSeq: 0, running: { ...now.running, at: at('17:00'), turns } } }) // prettier-ignore
      })
      const card = page.getByRole('region', { name: 'Work status' }).filter({ visible: true })
      const dialog = page.getByRole('dialog', { name: 'Work status' })
      const strip = page.getByRole('region', { name: 'Work in progress' })
      const box = page.getByRole('combobox', { name: /^(Message|Write to|Describe|Ask)/ })
      const beneath = page.getByRole('heading', { name: 'Agents in this chat' }).filter({ visible: true }) // prettier-ignore
      const places = async (root = card) => ({
        ...{ root: await root.boundingBox(), beneath: await beneath.boundingBox() },
        lines: await root.locator('h4, .wst-row, .wst-foot, .is-quiet > *').evaluateAll((all) =>
          all.map((one) => {
            const { x, y, width, height } = one.getBoundingClientRect()
            return [one.className, x, y, width, height]
          }),
        ),
      })
      /** Since when, beside it. */
      const time = (root = card) => root.locator('.is-quiet > .wst-side').first()
      const line = (root = card) => root.locator('.wst-row.is-quiet .wst-text').first()

      await withAgents(
        page,
        `now${colorScheme}${width}`,
        async ([atlas, birch]) => {
          // Its room is made when its page is opened first.
          await page.goto(`/b?with=${atlas}`)
          await expect(box).toBeVisible()
          const answer = await page.request.get(`/api/agents/${atlas}/direct`)
          const { room: own, chats } = (await answer.json()) as { room: { id: string }; chats: { id: string; isDefault: boolean }[] } // prettier-ignore
          const roomId = own.id
          const after = (words: string | null, more: Partial<ChatWork> = {}): ChatWork =>
            work([agent(atlas!, DONE, { roomId, listIsOver: true, ...does(words) })], [], more)
          const between = (words: string | null) =>
            work([agent(atlas!, [...DONE, ['Write down what changed', 'to_do']], { roomId, ...does(words) })]) // prettier-ignore
          const open = async (scene: ChatWork, where = `/b?with=${atlas}`) => {
            now = scene
            await page.goto(where)
            await expect(box).toBeVisible()
            if (over) await page.getByRole('button', { name: 'Results', exact: true }).first().click() // prettier-ignore
            await expect(card).toBeVisible()
          }
          // The owner's case first. On a build without the change the pictures come all the same.
          await open(after('Bash: Count the orders of last week'))
          await shot('after-a-list')
          if (over) {
            await page.keyboard.press('Escape')
            await expect(strip).toBeVisible()
            await shot('strip')
          }
          await open(between(`Write: ${PATH}`))
          await shot('between-two-steps')
          const room = await makeRoom(page, 'orders', [atlas!, birch!], atlas)
          const inRoom = work([agent(atlas!, DONE, { roomId: room.id, listIsOver: true, ...does(`Edit: ${PATH}`) }), agent(birch!, [], { roomId: room.id, ...does(LONG) })], [item(birch!, 'npm run test:watch', 4)]) // prettier-ignore
          await open(inRoom, `/b?room=${room.id}`)
          await shot('room')

          await expect(card).toContainText('Changes import.ts')
          await expect(card).toContainText('Compare every order of the last three years')
          await expect(card.locator('.is-quiet')).toHaveCount(2)
          await open(between(`Write: ${PATH}`))
          await expect(line()).toHaveText('Writes import.ts')

          // The steps change in an open page: nothing moves, in the card and in the window.
          await open(after('Thinking'))
          await expect(line()).toHaveText('Thinking')
          const before = await places()
          for (const [said, words] of [
            ['Bash: Count the orders of last week', 'Count the orders of last week'],
            [LONG, LONG.slice(6)],
            ['Read: src/import.ts', 'Reads src/import.ts'],
          ] as const) {
            now = after(said)
            await step(page, roomId)
            await expect(line()).toHaveText(words)
            expect(await places(), words).toEqual(before)
          }
          // Nothing known, as from an older server: the words of before, in the same place.
          await open(after(null))
          await expect(line()).toHaveText('Works, no new list yet')
          expect(await places()).toEqual(before)
          await expect(time()).toHaveText('48 min')
          await open(after(LONG))
          await expect(time()).toHaveText('3 min')
          await card.getByRole('button', { name: 'All 3 steps' }).click()
          await expect(line(dialog)).toHaveText(LONG.slice(6))
          const inWindow = await places(dialog)
          now = after(`Write: ${PATH}`)
          await step(page, roomId)
          await expect(line(dialog)).toHaveText('Writes import.ts')
          expect((await places(dialog)).lines).toEqual(inWindow.lines)
          await shot('all-steps')
          await page.keyboard.press('Escape')
          if (over) {
            await page.keyboard.press('Escape')
            await step(page, roomId, true)
            await expect(strip).toContainText('Writes import.ts')
          }

          // Home.
          const chat = (words: string): HomeWork => {
            const one = homeScenes(room.id, 'job')['home-one']!
            const [first] = one.lines
            return { ...one, lines: [{ ...first!, name: 'Shop', step: null, next: [], ...does(words), now: words }] } // prettier-ignore
          }
          const main = { agentId: atlas, roomId, jobId: chats.find((one) => one.isDefault)!.id }
          await page.route(
            /\/api\/home$/,
            (route) =>
            route.fulfill({ json: { asOfSeq: 0, main, candidates: [atlas], passed: [], sent: [], outside: null } }), // prettier-ignore
          )
          atHome = chat('Bash: Count the orders of last week')
          await page.goto('/b/home')
          await expect(box).toBeVisible()
          if (width <= 600) await page.getByRole('button', { name: /^Work status:/ }).click()
          const root = width <= 600 ? dialog : card
          const words = root.getByRole('link').locator('.wst-text')
          await expect(words).toHaveText('Count the orders of last week')
          await expect(time(root)).toHaveText('3 min')
          await shot('home')
          const size = await root.boundingBox()
          atHome = chat(LONG)
          await step(page, roomId)
          await expect(words).toHaveText(LONG.slice(6))
          expect(await root.boundingBox()).toEqual(size)
          atHome = chat(`Edit: ${PATH}`)
          await step(page, roomId)
          await expect(words).toHaveText('Changes import.ts')
          expect(await root.boundingBox()).toEqual(size)
        },
        'claude-code',
        ['Atlas', 'Birch'],
      )
      await page.unrouteAll({ behavior: 'ignoreErrors' })
      await page.close()
    })
