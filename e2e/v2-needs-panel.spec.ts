import { expect, test, type Page } from '@playwright/test'
import { mockBoldRoom, type BoldRoomReply, type RoomRequest } from './bold-room-fixtures.ts'
import { approval, at } from './bold-needs-you-helpers.ts'
import { room as team } from './bold-room-fixture-data.ts'

// RT.U1-30: the bell opens what needs you over the page a person is on.

const room = (id: string, name: string) => ({ ...team, id, name, everyone: false })
const rooms = [room('crew', 'Review crew'), room('docs', 'Docs crew')]
const ask = (id: string, title: string, roomId: string, minute: number) => ({
  ...approval(id, title),
  refs: [{ kind: 'room', roomId }],
  createdAt: at(minute),
})
const question = (id: string, roomId: string, minute: number) => ({
  ...{ id, agentId: 'builder', runId: `run-${id}`, roomId, jobId: null, question: `Which ${id}?` },
  ...{ options: ['main', 'develop'], multiSelect: false, status: 'pending', answer: null },
  ...{ answeredBy: null, delivery: 'none', expiresAt: null, answeredAt: null },
  createdAt: at(minute),
})

/** Asks in three chats; `more()` lets a second kind of ask come into the first one. */
async function waiting(page: Page) {
  let questions = [question('colour', 'team-room', 2)]
  const list = (items: unknown[]): BoldRoomReply => ({
    body: { asOfSeq: 12, items, nextCursor: null },
  })
  await mockBoldRoom(page, {
    exchanges: [],
    jobsOfRooms: { crew: [], docs: [] },
    handle: ({ method, path }: RoomRequest) => {
      if (method !== 'GET') return undefined
      if (path === '/api/approvals')
        return list([
          ask('approval-crew', 'May I run the tests?', 'crew', 30),
          ask('approval-docs', 'May I publish the notes?', 'docs', 20),
        ])
      if (path === '/api/questions') return list(questions)
      if (path === '/api/tasks')
        return {
          body: {
            asOfSeq: 12,
            columns: { planned: [], working: [], in_review: [], needs_you: [], done: [] },
          },
        }
      if (path === '/api/team-rooms') return list([team, ...rooms])
      if (/^\/api\/(orchestrations|workflow-runs)$/.test(path)) return list([])
      return undefined
    },
  })
  // Every time the stream comes back it is of another epoch, so the page reads everything anew.
  let epoch = 0
  const system = await (await page.request.get('/api/system')).json()
  await page.route('**/api/stream*', async (route) => {
    const hello = {
      type: 'stream.hello',
      data: { epoch: `epoch-${epoch++}`, headSeq: 12, mode: 'fake', system },
    }
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `event: stream.hello\ndata: ${JSON.stringify(hello)}\n\n`,
    })
  })
  return { more: () => (questions = [...questions, question('branch', 'crew', 40)]) }
}

const panel = (page: Page) => page.locator('.bold-needs-panel')
const bell = (page: Page) =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Needs you/ })
const names = (page: Page) => panel(page).locator('.bold-needs-head b')

test('the page behind stays as it was, and Escape, a press on it and the bell close the panel', async ({
  page,
}) => {
  await waiting(page)
  await page.goto('/b/agents')
  await expect(bell(page)).toHaveAccessibleName('Needs you, 3 waiting')
  const heading = page.getByRole('heading', { name: 'Agents', level: 1 })
  // The page is whole once this is there: it stands beside the heading and comes after it.
  await expect(page.getByRole('button', { name: 'More actions' }).first()).toBeVisible()
  const before = await heading.boundingBox()
  await bell(page).click()
  await expect(names(page)).toHaveText(['Review crew', 'Docs crew', 'Team room'])
  expect(await heading.boundingBox()).toEqual(before)
  await expect(page).toHaveURL(/\/b\/agents$/)

  await page.keyboard.press('Escape')
  await expect(panel(page)).toHaveCount(0)
  await expect(bell(page)).toBeFocused()
  await bell(page).click()
  await page.mouse.click(1000, 780)
  await expect(panel(page)).toHaveCount(0)
  await expect(bell(page)).toBeFocused()
  await bell(page).click()
  await bell(page).click()
  await expect(panel(page)).toHaveCount(0)

  // "Open chat" leads to the chat and makes way for it.
  await bell(page).click()
  await panel(page).getByRole('link', { name: 'Open chat' }).nth(1).click()
  await expect(page).toHaveURL(/room=docs/)
  await expect(panel(page)).toHaveCount(0)
})

for (const at_ of ['the pointer', 'the focus'] as const)
  test(`a new ask appears without moving what is under ${at_}`, async ({ page }) => {
    const asks = await waiting(page)
    await page.goto('/b/agents')
    await bell(page).click()
    await expect(names(page)).toHaveText(['Review crew', 'Docs crew', 'Team room'])
    const allow = panel(page)
      .locator('[data-pin-key="approval:approval-docs"]')
      .getByRole('button', { name: 'Allow', exact: true })
    if (at_ === 'the pointer') await allow.hover()
    else await allow.focus()
    const before = (await allow.boundingBox())!
    // It comes into the group above, which grows by a whole card.
    asks.more()
    const fresh = panel(page).locator('[data-pin-key="question:branch"]')
    await expect(fresh).toHaveCount(1, { timeout: 20_000 })
    await expect(names(page)).toHaveText(['Review crew', 'Docs crew', 'Team room'])
    await page.waitForTimeout(200)
    const after = (await allow.boundingBox())!
    expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(1)
    expect(
      await fresh.evaluate((element) => element.getBoundingClientRect().height),
    ).toBeGreaterThan(60)
    // And it is there to be seen: the list scrolls up to it.
    await fresh.scrollIntoViewIfNeeded()
    await expect(fresh).toBeInViewport()
  })

test('on a low window the bell stands still while the rail scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 360 })
  await waiting(page)
  await page.goto('/b/agents')
  await page.locator('.bold-rail-scroll').evaluate((element) => (element.scrollTop = 999))
  await bell(page).click({ trial: true })
  const box = (await bell(page).boundingBox())!
  expect(box.y).toBeLessThan(80)
})
