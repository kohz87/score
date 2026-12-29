import { expect, test, type Page } from '@playwright/test'
import { mockBoldRoom, type BoldRoomReply, type RoomRequest } from './bold-room-fixtures.ts'
import { approval, at, job } from './bold-needs-you-helpers.ts'
import { room as team } from './bold-room-fixture-data.ts'
import { pair } from './pair.ts'

// RT.U1-6, RT.U1-30: the bell's panel shows the room's own cards from every chat, its count is the badge, and answering
// clears both.

const crew = { ...team, id: 'crew', name: 'Review crew', everyone: false }
const direct = {
  ...team,
  id: 'dm-builder',
  name: 'builder',
  kind: 'direct',
  role: 'direct',
  leadAgentId: 'builder',
  members: ['builder'],
}
const ok = (items: unknown[]): BoldRoomReply => ({
  body: { asOfSeq: 12, items, nextCursor: null },
})

/** Two approvals in two rooms and a question in a direct chat; nothing else waits. */
function waiting() {
  let allowed = false
  let answered = false
  const question = {
    id: 'question-branch',
    agentId: 'builder',
    runId: 'run-1',
    roomId: 'dm-builder',
    jobId: null,
    question: 'Which branch?',
    options: ['main', 'develop'],
    multiSelect: false,
    status: 'pending',
    answer: null,
    answeredBy: null,
    delivery: 'none',
    createdAt: at(6),
    expiresAt: null,
    answeredAt: null,
  }
  const reply = () => ({ ...question, status: 'answered', answer: 'main', answeredBy: 'you' })
  return (request: RoomRequest): BoldRoomReply | undefined => {
    const { method, path } = request
    if (method === 'POST' && path === '/api/approvals/approval-package/decision') {
      allowed = true
      return { body: decided() }
    }
    if (method === 'POST' && path === '/api/questions/question-branch/answer') {
      answered = true
      return { body: { ...reply(), answeredAt: at(12) } }
    }
    if (method !== 'GET') return undefined
    if (path === '/api/approvals')
      return ok([
        allowed ? decided() : approval('approval-package', 'May I install a package?'),
        {
          ...approval('approval-crew', 'May I run the tests?'),
          refs: [{ kind: 'room', roomId: 'crew' }],
        },
      ])
    if (path === '/api/questions')
      return ok([answered ? { ...reply(), answeredAt: at(12) } : question])
    if (path === '/api/team-rooms') return ok([team, crew])
    if (path === '/api/rooms')
      return { body: { asOfSeq: 12, rooms: [], directs: [direct], projects: [] } }
    if (/^\/api\/jobs\/[^/]+\/exchanges$/.test(path)) return ok([])
    if (path === '/api/tasks')
      return {
        body: {
          asOfSeq: 12,
          columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
        },
      }
    if (path === '/api/orchestrations' || path === '/api/workflow-runs') return ok([])
    if (path === '/api/orchestrations/fence')
      return {
        body: {
          fenced: false,
          reason: null,
          untrustedHistory: false,
          revision: 1,
          since: null,
          items: [],
          journal: { ok: true, entries: 0, bytes: 0, sizeAlarm: false },
        },
      }
    return undefined
  }
  function decided() {
    return {
      ...approval('approval-package', 'May I install a package?'),
      phase: 'decided',
      status: 'approved',
      actionable: false,
      decision: { choice: 'once', by: 'you', at: at(12) },
      delivery: 'applied',
    }
  }
}

const sizes = [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
] as const

/** The panel's edge towards the page. */
const RULE = (width: number) => (width > 600 ? 1 : 0)

async function openNeeds(page: Page) {
  await mockBoldRoom(page, {
    handle: waiting(),
    exchanges: [],
    jobsOfRooms: {
      crew: [job('job-crew', 'Review crew', { roomId: 'crew', isDefault: true })],
      'dm-builder': [],
    },
  })
  await pair(page)
  await page.goto('/b/needs-you')
  await expect(page.getByRole('dialog', { name: 'Needs you' })).toBeVisible()
}

const PANEL = '.bold-needs-panel'
const cards = (page: Page) => page.locator(`${PANEL} [data-pin-key]`)
const badge = (page: Page) => page.locator('.bold-nav-count, .bold-tab-count')

/** What a card looks like, without what only its place decides: the job name, its order, its width. */
const look = async (page: Page, key: string, place = '.main') => {
  const card = page.locator(`${place} [data-pin-key="${key}"]`)
  // The agent's mark comes with the team, which may be read after the card.
  await expect(card.locator('.bold-request-head .agent-glyph')).toBeVisible()
  return card.evaluate((card) => {
    const copy = card.cloneNode(true) as HTMLElement
    copy.querySelector('.bold-request-job')?.remove()
    for (const name of ['data-pin-rank', 'style']) copy.removeAttribute(name)
    for (const node of copy.querySelectorAll('[id], [aria-controls]')) {
      node.removeAttribute('id')
      node.removeAttribute('aria-controls')
    }
    const style = (element: Element) => {
      const computed = getComputedStyle(element)
      return [
        'color',
        'background-color',
        'border-top',
        'border-radius',
        'padding',
        'gap',
        'font-family',
        'font-size',
        'font-weight',
      ].map((name) => computed.getPropertyValue(name))
    }
    return {
      markup: copy.outerHTML,
      card: style(card),
      parts: [...card.querySelectorAll('button, code, .bold-request-head')].map(style),
    }
  })
}

for (const scheme of ['dark', 'light'] as const) {
  for (const size of sizes) {
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme, reducedMotion: 'reduce' })

      test('every waiting item shows once, and the badge says the same', async ({
        page,
      }, testInfo) => {
        await openNeeds(page)
        await expect(cards(page)).toHaveCount(3)
        await expect(badge(page)).toHaveText('3')
        await expect(page.locator('.bold-needs-head b')).toHaveText([
          'Team room',
          'Review crew',
          'builder',
        ]) // newest first: two of the same minute, then one a minute older
        // Beside the rail at 420px; on a phone the whole width, down to the bar with the bell.
        const panel = (await page.locator(PANEL).boundingBox())!
        if (size.width > 600) {
          expect(panel).toEqual({ x: 76, y: 0, width: 420, height: size.height })
        } else {
          const bar = (await page.locator('.bold-tabbar').boundingBox())!
          expect(panel).toEqual({ x: 0, y: 0, width: size.width, height: bar.y })
        }
        // Every card has the same column, and nothing in it runs out sideways.
        for (const card of await cards(page).all()) {
          const box = (await card.boundingBox())!
          expect(box.x - panel.x).toBe(panel.x + panel.width - box.x - box.width - RULE(size.width))
        }
        expect(
          await page
            .locator('.bold-needs-scroll')
            .evaluate((element) => element.scrollWidth - element.clientWidth),
        ).toBe(0)
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        ).toBeLessThanOrEqual(0)
        await page.screenshot({ path: testInfo.outputPath(`needs-${scheme}-${size.width}.png`) })
      })

      test('the card is the room’s card, and answering by keyboard clears it there too', async ({
        page,
      }) => {
        await openNeeds(page)
        const key = 'approval:approval-package'
        await expect(page.locator(`${PANEL} [data-pin-key="${key}"]`)).toBeVisible()
        const onPage = await look(page, key, PANEL)
        await page.goto('/b?open=1')
        await expect(page.locator(`[data-pin-key="${key}"]`)).toBeVisible()
        expect(await look(page, key)).toEqual(onPage)

        await page.goto('/b/needs-you')
        const card = page.locator(`${PANEL} [data-pin-key="${key}"]`)
        const asked = page.locator(`${PANEL} [data-pin-key="question:question-branch"]`)
        await asked.getByRole('button', { name: 'main' }).focus()
        await page.keyboard.press('Enter')
        await expect(asked).toHaveCount(0)
        await expect(badge(page)).toHaveText('2')
        await expect(cards(page)).toHaveCount(2)
        // Focus goes on to another card, never to the page body.
        await expect(page.locator(`${PANEL} [data-pin-key]:focus`)).toHaveCount(1)

        await card.getByRole('button', { name: 'Allow', exact: true }).focus()
        // It came where the question was: for a moment it takes no key either.
        await expect(card).not.toHaveAttribute('data-settling')
        await page.keyboard.press('Enter')
        await expect(card).toHaveCount(0)
        await page.goto('/b?open=1')
        await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
        await expect(badge(page)).toHaveText('1')
        await expect(page.locator(`[data-pin-key="${key}"]`)).toHaveCount(0)
        await page.goto('/b/needs-you')
        await expect(cards(page)).toHaveCount(1)
      })
    })
  }
}
