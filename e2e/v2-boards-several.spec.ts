import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  agentOf,
  testCard,
  TestBoard,
  testImage,
} from '../apps/web/src/bold/boards/board-test-server.ts'
import { releasePlan, serveBoards } from './boards-app.ts'
import { pngOf } from './boards-windows.ts'
import { pair } from './pair.ts'

// RT.U2-9: several cards at once, with the mouse, keys and a finger, an upload that is cancelled, and how fast a board of
// 2,000 cards follows the mouse, on scripted boards.

test.use({ serviceWorkers: 'block' })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const chosen = (page: Page) => page.locator('[data-board-item][data-selected]')
const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}
async function edges(of: Locator) {
  const { x, y, width, height } = (await of.boundingBox())!
  return { left: x, top: y, right: x + width, bottom: y + height }
}
const places = (board: TestBoard) =>
  Object.fromEntries([...board.copy.items.values()].map(({ text, x, y }) => [text, [x, y]]))

async function open(page: Page, board = releasePlan()) {
  await pair(page)
  const server = await serveBoards(page, [board])
  await page.goto('/b/boards')
  await expect(page.locator('[data-board-item]').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { board, server }
}

for (const scheme of ['dark', 'light'] as const)
  for (const width of [1440, 1000, 390])
    test.describe(`${scheme} ${width}px`, () => {
      const phone = width === 390
      test.use({
        ...{ viewport: { width, height: phone ? 844 : 900 }, colorScheme: scheme },
        ...{ hasTouch: phone, isMobile: phone },
      })
      test('Choose several: taps add and leave out, the group moves as one act, Done ends it', async ({
        page,
      }) => {
        const { board, server } = await open(page)
        const before = places(board)
        const press = (of: Locator) => (phone ? of.tap() : of.click())
        await press(item(page, 'Draft notes').last())
        await press(button(page, 'Card menu'))
        await expect(page.getByRole('menuitem', { name: 'Choose several' })).toBeVisible()
        await shot(page, `several-menu-${scheme}-${width}`)
        const canvas = page.locator('.board-canvas')
        const lay = await edges(item(page, 'Draft notes').last())
        await press(page.getByRole('menuitem', { name: 'Choose several' }))
        const bar = page.getByRole('group', { name: 'Choose several' })
        await expect(bar).toContainText('1 card chosen.')
        // It comes under the canvas: no card moves.
        expect(await edges(item(page, 'Draft notes').last())).toEqual(lay)
        const [room, row, done] = [
          await edges(canvas),
          await edges(bar),
          await edges(bar.getByRole('button', { name: 'Done' })),
        ]
        expect(row.top).toBeGreaterThanOrEqual(room.bottom - 0.5)
        expect(row.bottom).toBeLessThanOrEqual((await page.viewportSize())!.height + 0.5)
        expect(done.right).toBeLessThanOrEqual(row.right)
        await press(item(page, 'Review upgrade path').last())
        await press(item(page, 'This week').first().locator('.board-text').first())
        await expect(bar).toContainText('3 cards chosen.')
        await press(item(page, 'This week').first().locator('.board-text').first())
        await expect(bar).toContainText('2 cards chosen.')
        await expect(chosen(page)).toHaveCount(2)
        await shot(page, `several-bar-${scheme}-${width}`)

        const from = await edges(item(page, 'Draft notes').last())
        const [x, y] = [from.left + 60, from.top + 40]
        if (phone) {
          const touch = await page.context().newCDPSession(page)
          const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: [number, number]) =>
            touch.send('Input.dispatchTouchEvent', {
              type,
              touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
            })
          await send('touchStart', [x, y])
          for (let step = 1; step <= 5; step++)
            await send('touchMove', [x + step * 6, y + step * 8])
          await send('touchEnd')
        } else {
          await page.mouse.move(x, y)
          await page.mouse.down()
          await page.mouse.move(x + 30, y + 40, { steps: 5 })
          await page.mouse.up()
        }
        const moved = {
          ...before,
          'Draft notes': [90, 130],
          'Review upgrade path': [90, 240],
        }
        await expect.poll(() => places(board)).toEqual(moved)
        expect(server.sent).toHaveLength(1)
        await expect(chosen(page)).toHaveCount(2)
        // Chromium makes no click of a tap that comes within milliseconds of a swift drag; no finger is that quick.
        if (phone) await page.waitForTimeout(500)
        await press(bar.getByRole('button', { name: 'Done' }))
        await expect(bar).toHaveCount(0)
        await press(button(page, 'Undo'))
        await expect.poll(() => places(board)).toEqual(before)
      })

      test('a running upload is cancelled, beside a large picture and a tiny one', async ({
        page,
      }) => {
        const { board } = await open(page)
        let go = () => {}
        const wait = new Promise<void>((resolve) => (go = resolve))
        await page.route(/\/api\/media(?:\/|$)/, async (route) => {
          await wait
          await route.abort().catch(() => {})
        })
        const chooser = page.waitForEvent('filechooser')
        if (phone) await button(page, '+ Image').tap()
        else await button(page, '+ Image').click()
        const file = (name: string, w: number, h: number) => ({
          ...{ name, mimeType: 'image/png', buffer: pngOf(w, h, [60, 150, 110]) },
        })
        await (await chooser).setFiles([file('large.png', 900, 600), file('tiny.png', 24, 24)])
        await expect(page.getByRole('progressbar')).toHaveCount(2)
        await shot(page, `cancel-${scheme}-${width}`)
        const cards = board.copy.items.size
        // Neither button lies on the other, nor on the other picture.
        const [large, tiny] = [
          await edges(button(page, 'Cancel the upload of large')),
          await edges(button(page, 'Cancel the upload of tiny')),
        ]
        expect(large.right).toBeLessThan(tiny.left)
        for (const name of ['large', 'tiny'])
          await button(page, `Cancel the upload of ${name}`).click()
        await expect(page.locator('.board-upload')).toHaveCount(0)
        go()
        await page.waitForTimeout(200)
        expect(board.copy.items.size).toBe(cards)
      })

      if (!phone)
        test('Shift and the mouse draw a frame that chooses what it covers', async ({ page }) => {
          const { board, server } = await open(page)
          const [note, week] = [
            await edges(item(page, 'Draft notes').last()),
            await edges(item(page, 'This week').first()),
          ]
          const last = await edges(item(page, 'Announce').last())
          await page.keyboard.down('Shift')
          await page.mouse.move(last.right + 30, last.bottom + 30)
          await page.mouse.down()
          await page.mouse.move(note.right + 40, note.top - 30, { steps: 6 })
          await expect(page.locator('.board-marked')).toBeVisible()
          await shot(page, `mark-${scheme}-${width}`)
          await page.mouse.up()
          await page.keyboard.up('Shift')
          await expect(page.locator('.board-marked')).toHaveCount(0)
          await expect(chosen(page)).toHaveCount(2)
          expect(await page.evaluate(() => getSelection()!.toString())).toBe('')
          expect(note.left).toBeGreaterThan(week.left)
          await page.keyboard.press('ArrowRight')
          await expect.poll(() => places(board)['Announce in #general']).toEqual([350, 230])
          expect(places(board)['Push release/2.4 (asks you)']).toEqual([350, 90])
          expect(server.sent).toHaveLength(1)
        })
    })

test('frames that lie on one another keep their order after Control C and V', async ({ page }) => {
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  const frame = (text: string, x: number, y: number) =>
    testCard({ ...{ kind: 'frame', x, y, w: 260, h: 200 }, text })
  // Later frames lie under earlier ones.
  for (const one of [frame('Upper', 80, 80), frame('Lower', 180, 160)])
    board.act({ type: 'add', item: one }, agentOf('designer'))
  await open(page, board)
  const above = () =>
    page
      .locator('[data-board-item]')
      .evaluateAll((all) =>
        all
          .toSorted(
            (a, b) => Number(getComputedStyle(a).zIndex) - Number(getComputedStyle(b).zIndex),
          )
          .map((one) => one.textContent!.match(/Upper|Lower/)![0]),
      )
  expect(await above()).toEqual(['Lower', 'Upper'])
  await page.locator('.board-canvas').focus()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Control+c')
  await page.keyboard.press('Control+v')
  await expect.poll(() => board.copy.items.size).toBe(4)
  const pasted = (await above()).filter((_, at) => at < 2)
  expect(pasted).toEqual(['Lower', 'Upper'])
  await shot(page, 'frames')
})

test('a board of 2,000 cards follows the mouse, one card and all of them', async ({ page }) => {
  test.setTimeout(120_000)
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  let before = ''
  for (let at = 0; at < 2_000; at++) {
    const card = testCard({ x: 40 + (at % 50) * 220, y: 40 + Math.floor(at / 50) * 120, text: `Card ${at}` }) // prettier-ignore
    board.act({ type: 'add', item: card })
    if (at % 2) board.act({ type: 'connect', id: testImage({}).id, from: before, to: card.id })
    before = card.id
  }
  const began = Date.now()
  const { server } = await open(page, board)
  const opened = Date.now() - began
  const area = (await page.locator('.board-canvas').boundingBox())!
  const drag = async (x: number, y: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.evaluate(() => {
      const times: number[] = []
      Object.assign(window, { times, watching: true })
      const next = (at: number) => {
        times.push(at)
        if ((window as unknown as { watching: boolean }).watching) requestAnimationFrame(next)
      }
      requestAnimationFrame(next)
    })
    for (let step = 1; step <= 40; step++) {
      await page.mouse.move(x + step * 5, y + step * 3)
      await page.waitForTimeout(8)
    }
    const gaps = await page.evaluate(() => {
      const { times } = Object.assign(window, { watching: false }) as unknown as { times: number[] }
      return times.slice(1).map((at, nth) => at - times[nth]!)
    })
    await page.mouse.up()
    gaps.sort((a, b) => a - b)
    return { middle: Math.round(gaps[gaps.length >> 1]!), most: Math.round(gaps.at(-1)!) }
  }
  const one = await drag(area.x + 100, area.y + 80)
  await expect.poll(() => server.sent.length).toBe(1)
  await page.locator('.board-canvas').focus()
  await page.keyboard.press('Control+a')
  // Where the first drag let the card go.
  const all = await drag(area.x + 300, area.y + 200)
  const dropped = Date.now()
  await expect.poll(() => server.sent.flat().length, { timeout: 60_000 }).toBe(2_001)
  const sent = Date.now() - dropped
  console.log(
    `2,000 cards: open in ${opened} ms; ms between frames, dragging one: middle ${one.middle}, most ${one.most}; all: middle ${all.middle}, most ${all.most}; all sent after ${sent} ms`,
  )
  // Wanted: a frame every 17 ms. The limit is wider, since the whole suite runs beside this on one machine.
  expect(one.middle).toBeLessThan(50)
  expect(all.middle).toBeLessThan(100)
})
