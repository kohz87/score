import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import type { ChatWork, HomeWork } from '../packages/contract/src/index.ts'
import { noSideScroll, withAgents } from './goal-helpers.ts'
import { makeRoom, say } from './rooms.ts'
import { at, direct, goal as goalScenes, home as homeScenes, room as roomScenes } from './work-status-scenes.ts' // prettier-ignore

// "Work status" (decision 260) on made-up answers of the server: every scene of its design, on a wide screen and on a phone, in both looks.
test.describe.configure({ mode: 'serial' })
test.use({ reducedMotion: 'reduce' })

const WIDTHS = (process.env['SCORE_WORK_WIDTHS'] ?? '1440,390').split(',').map(Number)
const HEIGHT: Record<number, number> = { 1920: 1080, 1440: 900, 768: 1024, 390: 844 }

for (const colorScheme of ['dark', 'light'] as const)
  for (const width of WIDTHS)
    test(`the steps of the agents, in ${colorScheme} at ${width}px`, async ({ browser }) => {
      test.setTimeout(240_000)
      const over = width <= 900
      const page = await browser.newPage({
        ...{ colorScheme, reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
        viewport: { width, height: HEIGHT[width]! },
      })
      page.setDefaultTimeout(20_000)
      /** The pictures for the design check, when asked for (SCORE_WORK_SHOTS=<folder>). */
      const shot = async (what: string) => {
        await noSideScroll(page)
        const folder = process.env['SCORE_WORK_SHOTS']
        if (folder) await page.screenshot({ path: join(folder, `${what}-${width}-${colorScheme}.png`) }) // prettier-ignore
      }
      let now: ChatWork | null = null
      let atHome: HomeWork | null = null
      const sent: string[] = []
      await page.route(/\/api\/work-status/, (route) => {
        const url = route.request().url()
        if (route.request().method() === 'POST') {
          sent.push(route.request().postData() ?? '')
          return route.fulfill({ status: 204 })
        }
        if (url.endsWith('/home'))
          return route.fulfill({ json: { asOfSeq: 0, home: atHome ?? homeScenes('r', 'j')['home-none'] } }) // prettier-ignore
        const none = { ...direct('x')['now']!, show: false, agents: [], done: 0, total: 0 }
        const all = now && (url.includes('all=1') ? now : { ...now, earlier: [] })
        return route.fulfill({ json: { asOfSeq: 0, work: all ?? none } })
      })
      const card = page.getByRole('region', { name: 'Work status' }).filter({ visible: true })
      const strip = page.getByRole('region', { name: 'Work in progress' })
      const dialog = page.getByRole('dialog', { name: 'Work status' })
      const box = page.getByRole('combobox', { name: /^(Message|Write to|Describe|Ask)/ })
      const results = page.getByRole('button', { name: 'Results', exact: true }).first()
      const sizeOf = async () => (await card.boundingBox())!
      const showResults = async () => {
        if (over) await results.click()
        await expect(card).toBeVisible()
      }

      await withAgents(
        page,
        `steps${colorScheme}${width}`,
        async ([atlas, birch, cedar]) => {
          // In a chat with one agent.
          const scenes = direct(atlas!)
          await page.route(/\/api\/coding-agents\/at-work/, (route) => {
            const roomId = new URL(route.request().url()).searchParams.get('roomId')
            const works = now?.agents[0]?.state === 'works' && now.agents[0].agentId === atlas
            const turn = {
              ...{ runId: 'run', state: 'working', now: 'Edit: src/start.tsx', steps: [], stepsLeft: 0 },
              ...{ agentId: atlas, roomId, messageId: 'message', startedAt: now?.agents[0]?.startedAt },
            } // prettier-ignore
            const running = { ...(now?.running ?? { items: [], itemsLeft: 0, over: [] }), at: at('17:00'), turns: works && now?.agents.length === 1 ? [turn] : [] } // prettier-ignore
            return route.fulfill({ json: { asOfSeq: 0, running } })
          })
          const open = async (scene: string) => {
            now = scenes[scene] ?? null
            await page.goto(`/b?with=${atlas}`)
            await expect(box).toBeVisible()
          }
          await open('none')
          await expect(strip).toHaveCount(0)
          if (!over) await expect(page.getByRole('heading', { name: 'Agents in this chat' })).toBeVisible() // prettier-ignore
          await expect(card).toHaveCount(0)
          await shot('none')
          // Nothing failed there, so whoever looks at it sends nothing.
          await page.mouse.move(40, 40)
          await page.mouse.move(60, 60)
          // An open window alone takes no failure off Home; the first move in it does.
          await open('failed')
          await showResults()
          await page.mouse.move(80, 80)
          await page.mouse.move(60, 60)
          await expect.poll(() => sent.length).toBe(1)

          await open('side')
          const count = strip.getByRole('button', { name: /3 of 7 done$/ })
          if (over) {
            await expect(count).toBeVisible()
            await expect(strip.getByRole('button', { name: /running/ })).toBeVisible()
            await shot('side-chat')
          } else {
            await expect(card).toBeVisible()
            // Results says it, so the strip doesn't.
            await expect(strip).toContainText('Working for 48 min')
            await expect(strip.getByRole('button')).toHaveCount(1)
          }
          // Stop looks held back while it is, under a custom look too.
          const held = await strip.locator('.wst-press').evaluate((one) => {
            document.documentElement.dataset['look'] = 'custom'
            one.toggleAttribute('data-settling', true)
            const { opacity } = getComputedStyle(one)
            const { pointerEvents } = getComputedStyle(one.querySelector('button')!)
            one.toggleAttribute('data-settling', false)
            delete document.documentElement.dataset['look']
            return { opacity, pointerEvents }
          })
          expect(held).toEqual({ opacity: '0.55', pointerEvents: 'none' })
          let size: { height: number; width: number; y: number } | null = null
          for (const scene of Object.keys(scenes).filter((name) => name !== 'nolist')) {
            await open(scene)
            await showResults()
            await shot(scene)
            const { height, width: wide, y } = await sizeOf()
            size ??= { height, width: wide, y }
            // One height for every list, and nothing in it is cut.
            expect({ height, width: wide, y }, scene).toEqual(size)
            const cut = await card.locator('.wst-body').evaluate((body) => body.scrollHeight - body.clientHeight) // prettier-ignore
            expect(cut, scene).toBeLessThanOrEqual(0)
          }
          await open('commands')
          await showResults()
          await expect(card.getByRole('button', { name: 'Output: npm run part-8' })).toBeVisible()
          await expect(card).toContainText('4 of 10')

          await open('nolist')
          await showResults()
          await expect(card.getByRole('button', { name: /^All/ })).toHaveCount(0)
          expect((await sizeOf()).height).toBeLessThan(size!.height)
          await shot('nolist')

          // The whole list, over the page: nothing beneath it moves.
          await open('side')
          await showResults()
          const all = card.getByRole('button', { name: 'All 7 steps' })
          const before = await sizeOf()
          await all.click()
          await expect(dialog.getByRole('heading', { name: 'Work status' })).toBeFocused()
          await expect(dialog.getByRole('listitem')).toHaveCount(9)
          await shot('all')
          // The output of a command opens in front, and leads back.
          await dialog.getByRole('button', { name: 'Output: npm run test:watch' }).click()
          const output = page.getByRole('dialog', { name: 'npm run test:watch' })
          await expect(output.getByRole('button', { name: 'Back' })).toBeVisible()
          await page.keyboard.press('Escape')
          await expect(output).toHaveCount(0)
          await expect(dialog.getByRole('button', { name: 'Output: npm run test:watch' })).toBeFocused() // prettier-ignore
          await page.keyboard.press('Escape')
          await expect(dialog).toHaveCount(0)
          await expect(all).toBeFocused()
          expect(await sizeOf()).toEqual(before)
          for (const button of await card.getByRole('button').all())
            expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(over ? 44 : 28)

          // In a room.
          const room = await makeRoom(page, 'website', [atlas!, birch!, cedar!], atlas)
          const approval = {
            ...{ id: 'ask-steps', origin: 'score-run', phase: 'human_pending', status: 'pending' },
            refs: [{ kind: 'run', runId: 'run' }, { kind: 'room', roomId: room.id }],
            ...{ actionable: true, linkedTo: null, agentId: atlas, title: 'May I install a package?' },
            ...{ command: 'npm install sharp', cwd: '/srv/app', description: '', choices: ['once', 'deny'] }, // prettier-ignore
            ...{ createdAt: at('16:58'), expiresAt: null, decision: null, delivery: 'none', blocking: null }, // prettier-ignore
          } // prettier-ignore
          await say(page, room.id, 'Build the start page from my notes.', atlas)
          const inRoom = roomScenes([atlas!, birch!, cedar!], room.id, 'ask-steps')
          now = inRoom['room-now']!
          await page.goto(`/b?room=${room.id}`)
          await expect(box).toBeVisible()
          if (over) await expect(strip).toContainText('3 at work')
          else await expect(strip).toHaveCount(0)
          if (over) await shot('room-now-chat')
          await showResults()
          await expect(card).toContainText('Works, keeps no list')
          expect((await sizeOf()).height).toBe(size!.height)
          await shot('room-now')
          now = inRoom['room-yes']!
          await page.route(/\/api\/approvals\?/, (route) =>
            route.fulfill({ json: { asOfSeq: 1, items: [approval], nextCursor: null } }),
          )
          await page.reload()
          if (over) {
            await expect(strip).toContainText('Atlas waits for you')
            await shot('room-yes-chat')
          }
          await showResults()
          expect((await sizeOf()).height).toBe(size!.height)
          await shot('room-yes')
          // "Answer" leads to the request, and what lies over it closes.
          await card.getByRole('button', { name: /^Answer/ }).click()
          // The request has the focus, not a button of it: the next key answers nothing.
          await expect(page.locator('[data-pin-key="approval:ask-steps"]')).toBeFocused()
          await expect(page.getByRole('button', { name: 'Allow', exact: true })).toBeInViewport()
          if (over) await expect(card).toHaveCount(0)
          await shot('room-answer')
          await page.unroute(/\/api\/approvals\?/)

          // A goal, in the same room.
          const box2 = box.first()
          now = null
          await page.reload()
          await box2.fill('/goal Build the start page from my notes.')
          await page.getByRole('button', { name: /^Send/ }).first().click()
          await expect(page.getByRole('region', { name: 'Goal', exact: true })).toBeVisible()
          await madeUpGoal(page, room.id, [atlas!, birch!], (scene) => (now = scene))
          const goalStrip = page.getByRole('region', { name: 'Goal at work' })
          await expect(goalStrip).toContainText('Round 2 of')
          if (over) {
            await expect(
              goalStrip.getByRole('button', { name: 'Round 2 of 10 2 of 4 done' }),
            ).toBeVisible()
            await shot('goal-chat')
          }
          await showResults()
          expect((await sizeOf()).height).toBe(size!.height)
          await expect(page.getByRole('region', { name: 'Done when' })).toBeVisible()
          await shot('goal-round')
          await card.getByRole('button', { name: 'All 4 steps' }).click()
          await expect(dialog.getByRole('heading', { name: 'Round 1' })).toBeVisible()
          await expect(dialog.getByRole('heading', { name: 'Who does what' })).toBeVisible()
          // Also on a phone it says what each of them does.
          await expect(dialog.getByText('Repairs the page')).toBeVisible()
          await expect(dialog).toContainText('1.2M tokens')
          await shot('goal-all')
          await page.keyboard.press('Escape')
          await page.unroute(/\/api\/goals/)

          // Home.
          now = null
          const { rooms, directs } = (await (await page.request.get('/api/rooms')).json()) as { rooms: { id: string }[]; directs: { id: string; leadAgentId: string }[] } // prettier-ignore
          expect(rooms.length).toBeGreaterThan(0)
          const own = directs.find(({ leadAgentId }) => leadAgentId === cedar)?.id
          const chats = (await (await page.request.get(`/api/agents/${cedar}/direct`)).json().catch(() => null)) as { room: { id: string }; chats: { id: string; isDefault: boolean }[] } | null // prettier-ignore
          const main = { agentId: cedar, roomId: own ?? chats?.room.id, jobId: chats?.chats.find(({ isDefault }) => isDefault)?.id } // prettier-ignore
          await page.route(
            /\/api\/home$/,
            (route) =>
            route.fulfill({ json: { asOfSeq: 0, main, candidates: [cedar], passed: [], sent: [], outside: null } }), // prettier-ignore
          )
          const scenesOfHome = homeScenes(room.id, 'job')
          let homeSize: { height: number; y: number } | null = null
          for (const [scene, answer] of Object.entries(scenesOfHome)) {
            atHome = answer
            await page.goto('/b/home')
            await expect(box).toBeVisible()
            const bar = page.getByRole('button', { name: /^Work status:/ })
            if (scene === 'home-none') {
              await expect(card).toHaveCount(0)
              await expect(bar).toHaveCount(0)
            } else if (width <= 600) {
              await expect(bar).toBeVisible()
              await expect(card).toHaveCount(0)
              expect((await bar.boundingBox())!.height).toBe(48)
            } else {
              await expect(card).toBeVisible()
              const { height, y } = await sizeOf()
              homeSize ??= { height, y }
              expect({ height, y }, scene).toEqual(homeSize)
            }
            await shot(scene)
            if (scene !== 'home-many') continue
            await (width <= 600 ? bar : card.getByRole('button', { name: '3 more' })).click()
            await expect(dialog.getByRole('link')).toHaveCount(8)
            await shot('home-all')
            await page.keyboard.press('Escape')
            await expect(dialog).toHaveCount(0)
          }
          await page.unrouteAll({ behavior: 'ignoreErrors' })
        },
        'claude-code',
        ['Atlas', 'Birch', 'Cedar'],
      )
      await page.close()
    })

/** The goal that waits in the room, as it would be in its second round. */
async function madeUpGoal(
  page: Page,
  roomId: string,
  [atlas, birch]: string[],
  show: (work: ChatWork) => void,
) {
  // prettier-ignore
  const { goal } = (await (await page.request.get(`/api/goals?roomId=${roomId}`)).json()) as { goal: Record<string, unknown> & { id: string } } // prettier-ignore
  const part = { parentId: null, own: false, chat: null }
  const made = {
    ...goal,
    ...{ state: 'running', round: 2, startedAt: at('16:00') },
    parts: [
      { ...part, id: 'a', agentId: atlas, name: 'Atlas', words: 'Repairs the page', state: 'working', waitsFor: null }, // prettier-ignore
      { ...part, id: 'b', agentId: birch, name: 'Birch', words: 'Looks at it', state: 'waits', waitsFor: 'Atlas' }, // prettier-ignore
    ],
    lines: [
      { id: '1', kind: 'command', words: 'npm test', state: 'met', by: null, round: 2, note: '42 tests passed' }, // prettier-ignore
      { id: '2', kind: 'see', words: 'The page can be read on a phone', state: 'unchecked', by: null, round: null, note: null }, // prettier-ignore
    ],
  }
  show(goalScenes([atlas!, birch!], goal.id)['goal-round']!)
  await page.route(/\/api\/goals/, (route) => {
    const url = route.request().url()
    const one = { id: goal.id, roomId, jobId: goal['jobId'], state: 'running', paused: null, agentId: atlas, name: 'Atlas', text: 'Build the start page' } // prettier-ignore
    if (url.endsWith('/started')) return route.fulfill({ json: { asOfSeq: 0, goals: [one] } })
    if (url.endsWith('/work')) {
      const work = {
        ...{ id: goal.id, long: true, turnMinutes: 30, filesLeft: 0, rounds: [], now: null },
        copy: { branch: 'goal-1', note: null, mergedInto: null },
        files: [{ path: 'src/start.tsx', added: 48, removed: 6 }, { path: 'src/start.css', added: 22, removed: 0 }], // prettier-ignore
        ...{ waitsUntil: null, chat: null, unread: 0 },
        use: { tokens: 1_240_000, price: { usd: 4.1 }, spentUsd: null, limits: [] },
      } // prettier-ignore
      return route.fulfill({ json: { asOfSeq: 0, work } })
    }
    if (url.includes('?')) return route.fulfill({ json: { asOfSeq: 0, goal: made, last: goal.id } })
    return url.includes(goal.id) ? route.fulfill({ json: { asOfSeq: 0, goal: made } }) : route.continue() // prettier-ignore
  })
  await page.reload()
}

test('of the lists that Codex writes anew the chat shows the newest, and the others with the steps', async ({
  browser,
}) => {
  test.setTimeout(120_000)
  for (const width of WIDTHS) {
    const page = await browser.newPage({
      ...{ reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL! },
      viewport: { width, height: HEIGHT[width]! },
    })
    const work = async ([, birch]: string[]) => {
      await page.goto(`/b?with=${birch}`)
      const box = page.getByRole('combobox', { name: /^(Message|Write to)/ })
      await box.fill('Write the page [fixture:checklist]')
      await box.press('Enter')
      const reply = page.getByRole('article', { name: 'Message from Birch' })
      const steps = reply.getByRole('button', { name: /done · 2 steps/ })
      await expect(steps).toBeVisible({ timeout: 30_000 })
      // Three steps, and the list for the person's trip.
      await expect(reply.getByRole('checkbox')).toHaveCount(5)
      await expect(reply.getByRole('checkbox', { checked: true })).toHaveCount(2)
      // The steps fold by themselves once the reply is over, which can be just after they were looked at.
      const earlier = reply.getByText('2 earlier lists')
      await expect(async () => {
        if ((await steps.getAttribute('aria-expanded')) === 'false') await steps.click()
        await earlier.click({ timeout: 1000 })
      }).toPass({ timeout: 20_000 })
      await expect(reply.getByText('- [x] Read the notes')).toBeVisible()
      await noSideScroll(page)
      // The card has the same list, of this very first turn too.
      if (width > 900) await expect(page.getByRole('region', { name: 'Work status' })).toContainText('2 of 3 done') // prettier-ignore
      const folder = process.env['SCORE_WORK_SHOTS']
      if (folder) await page.screenshot({ path: join(folder, `lists-${width}.png`) })
    }
    await withAgents(page, `lists${width}`, work, 'codex')
    await page.close()
  }
})
