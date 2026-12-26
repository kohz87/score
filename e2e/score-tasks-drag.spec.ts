import { expect, test, type Locator, type Page } from '@playwright/test'
import { makeWorker } from './score-worker.ts'

// RT.U1-40: cards of tasks that Score keeps, moved with a real mouse and a real finger, against the server of Score's own
// agents. Every drag begins on the title, which is a button that covers the card.
test.use({ reducedMotion: 'reduce', actionTimeout: 10_000 })

const web = { 'x-score-client': 'web' }
const NAMES = { todo: 'To do', doing: 'Doing', needs_you: 'Needs you', done: 'Done' } as const
type Place = keyof typeof NAMES
const COLUMNS = Object.keys(NAMES) as Place[]

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { headers: web, data })
  expect(response.ok(), `${url}: ${await response.text()}`).toBe(true)
  return (await response.json()) as { id: string }
}
const act = (page: Page, id: string, action: string) =>
  post(page, `/api/tasks/${id}/actions`, { action })
const statusOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/tasks/${id}`)).json()) as { hermesStatus: string })
    .hermesStatus
const reaches = (page: Page, id: string, status: string | RegExp) =>
  expect.poll(() => statusOf(page, id), { timeout: 30_000 }).toMatch(status)

const column = (page: Page, place: Place) =>
  page.getByRole('region', { name: NAMES[place], exact: true })
const card = (page: Page, title: string) => page.getByRole('article', { name: title, exact: true })
const inColumn = (page: Page, place: Place, title: string) =>
  column(page, place).getByRole('article', { name: title, exact: true })

async function middleOf(locator: Locator) {
  const box = (await locator.boundingBox())!
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}
/** Holds the card over the column, by its title. */
async function hold(page: Page, title: string, over: Place) {
  const from = await middleOf(card(page, title).locator('.bold-tb-card-title'))
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + 6, from.y + 6)
  const to = (await column(page, over).boundingBox())!
  await page.mouse.move(to.x + to.width / 2, Math.max(to.y + 200, 260), { steps: 6 })
  await expect(page.locator('.bold-tb-lifted')).toBeVisible()
}
/** A task that stands in the column, however it came there. */
async function stands(page: Page, assignee: string, place: Place, title: string) {
  const body = place === 'doing' ? '[fake:slow]' : 'Say hello'
  const { id } = await post(page, '/api/tasks', { title, assignee, body })
  if (place === 'doing') {
    await act(page, id, 'start')
    await reaches(page, id, 'running')
  }
  if (place === 'needs_you') await act(page, id, 'block')
  if (place === 'done') await act(page, id, 'complete')
  await expect(inColumn(page, place, title)).toBeVisible()
  return id
}

test('every column to every other column, with a mouse', async ({ page }) => {
  test.setTimeout(150_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const agent = await makeWorker(page)
  await page.goto('/b/tasks')
  await page.getByRole('combobox', { name: 'Filter by agent' }).selectOption(agent)
  const lands: Record<Place, RegExp> = {
    todo: /^todo$/,
    // It may have finished by the time it is asked.
    doing: /^(ready|running|blocked)$/,
    needs_you: /^blocked$/,
    done: /^done$/,
  }
  for (const from of COLUMNS)
    for (const to of COLUMNS) {
      if (from === to) continue
      const title = `${from} to ${to} ${agent.slice(-5)}`
      const id = await stands(page, agent, from, title)
      await hold(page, title, to)
      const takes = !((from === 'done' || from === 'doing') && to === 'needs_you')
      await expect(column(page, to)).toHaveAttribute('data-drop', takes ? 'over' : 'no')
      await page.mouse.up()
      if (from === 'doing' && takes) {
        const dialog = page.getByRole('dialog', { name: 'Stop the work' })
        await expect(dialog).toContainText(`move it to ${NAMES[to]}?`)
        await dialog.getByRole('button', { name: 'Stop and move' }).click()
      }
      if (takes) await reaches(page, id, lands[to])
      else {
        await expect(card(page, title).getByRole('status')).toContainText(
          from === 'done' ? 'Reopen it first' : 'goes there by itself',
        )
        expect(await statusOf(page, id)).toMatch(from === 'done' ? /^done$/ : /^(running|blocked)$/)
      }
      // No drag ever opened the details.
      await expect(page.getByRole('dialog')).toHaveCount(0)
      // Its model says nothing of how it went.
      if (to === 'doing' || !takes) await reaches(page, id, /^(blocked|done)$/)
      await act(page, id, 'archive')
      await expect(card(page, title)).toHaveCount(0)
    }
})

test('Escape puts the card back; Keep working leaves the work alone; an unclear end asks what to change', async ({
  page,
}) => {
  test.setTimeout(90_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  const agent = await makeWorker(page)
  await page.goto('/b/tasks')
  await page.getByRole('combobox', { name: 'Filter by agent' }).selectOption(agent)
  const done = await stands(page, agent, 'done', 'Put back')
  await hold(page, 'Put back', 'todo')
  await page.keyboard.press('Escape')
  await expect(page.locator('.bold-tb-lifted')).toHaveCount(0)
  await page.mouse.up()
  await expect(inColumn(page, 'done', 'Put back')).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(await statusOf(page, done)).toBe('done')

  const busy = await stands(page, agent, 'doing', 'Goes on')
  await hold(page, 'Goes on', 'done')
  await page.mouse.up()
  await page.getByRole('button', { name: 'Keep working' }).click()
  await expect(inColumn(page, 'doing', 'Goes on')).toBeVisible()
  await reaches(page, busy, 'blocked')

  await expect(inColumn(page, 'needs_you', 'Goes on')).toBeVisible()
  await page.getByRole('button', { name: 'Ask for a change: Goes on' }).click()
  await expect(page.getByLabel(/^What should change/)).toBeFocused()
  expect(await statusOf(page, busy)).toBe('blocked')
})

test('two windows: what the other one moved first stays, and the card says why', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const agent = await makeWorker(page)
  await page.goto('/b/tasks')
  await page.getByRole('combobox', { name: 'Filter by agent' }).selectOption(agent)
  const id = await stands(page, agent, 'done', 'Moved twice')
  await hold(page, 'Moved twice', 'doing')
  const other = await context.newPage()
  await act(other, id, 'reopen')
  await expect(column(page, 'doing')).toContainText('It went to To do while you held it.')
  await page.mouse.up()
  await expect(inColumn(page, 'todo', 'Moved twice').getByRole('status')).toContainText(
    'while you held it',
  )
  expect(await statusOf(page, id)).toBe('todo')
})

/** Stands still for ten frames. */
const rests = (board: Locator) =>
  board.evaluate(
    (element) =>
      new Promise<void>((done) => {
        let last = element.scrollLeft
        let still = 0
        const look = () => {
          still = element.scrollLeft === last ? still + 1 : 0
          last = element.scrollLeft
          if (still >= 10) done()
          else requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      }),
  )

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a swipe scrolls; a card held for a moment goes along, also past the edge', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const agent = await makeWorker(page)
    await page.goto('/b/tasks')
    await page.getByRole('combobox', { name: 'Filter by agent' }).selectOption(agent)
    const id = await stands(page, agent, 'todo', 'By finger')
    const touch = await page.context().newCDPSession(page)
    const send = (type: string, at?: { x: number; y: number }) =>
      touch.send('Input.dispatchTouchEvent', {
        type: type as 'touchStart',
        touchPoints: at ? [at] : [],
      })
    const board = page.locator('.bold-tb-board')
    const left = () => board.evaluate((element) => element.scrollLeft)

    const at = await middleOf(card(page, 'By finger').locator('.bold-tb-card-title'))
    await send('touchStart', at)
    for (let n = 1; n <= 8; n += 1) await send('touchMove', { x: at.x - n * 15, y: at.y })
    await send('touchEnd')
    await expect(page.locator('.bold-tb-lifted')).toHaveCount(0)
    await expect.poll(left).toBeGreaterThan(20)
    // It runs on after the finger has gone; a finger that stops it picks nothing up.
    await rests(board)
    await board.evaluate((element) => element.scrollTo({ left: 0 }))
    await rests(board)
    expect(await left()).toBe(0)

    const from = await middleOf(card(page, 'By finger').locator('.bold-tb-card-title'))
    await send('touchStart', from)
    await expect(page.locator('.bold-tb-lifted')).toBeVisible()
    // At the right edge the board goes on by itself until Done has come.
    for (let n = 1; n <= 6; n += 1)
      await send('touchMove', { x: from.x + ((372 - from.x) * n) / 6, y: from.y + n * 10 })
    await expect(column(page, 'done')).toHaveAttribute('data-drop', 'over', { timeout: 10_000 })
    await send('touchEnd')
    await reaches(page, id, 'done')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(inColumn(page, 'done', 'By finger')).toBeVisible()
  })
})
