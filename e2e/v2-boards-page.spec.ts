import { expect, test, type Locator, type Page } from '@playwright/test'
import { agentOf, testCard } from '../apps/web/src/bold/boards/board-test-server.ts'
import { releasePlan, serveBoards } from './boards-app.ts'
import { pair } from './pair.ts'

// RT.U2-4: the page of boards beside the prototype, measured at its widths, and what only a real browser shows: dragging,
// two fingers, a click that lands on a card that is drawn anew.

test.use({ serviceWorkers: 'block' })

const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const field = (page: Page) => page.getByRole('textbox', { name: 'Text of the card' })

async function open(page: Page) {
  const board = releasePlan()
  await pair(page)
  const server = await serveBoards(page, [board])
  await page.goto('/b/boards')
  await expect(item(page, 'Draft notes')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const idOf = (text: string) => [...board.copy.items.values()].find((one) => one.text === text)!.id
  /** Somebody else writes on a card, and it counts. */
  const write = (id: string, text: string) => {
    const baseRev = board.copy.items.get(id)!.textRev
    const { status } = board.act({ type: 'text', id, text, baseRev }, agentOf('lead'))
    expect(status).toBe('applied')
  }
  return { board, server, idOf, write }
}

async function edges(of: Locator) {
  const { x, y, width, height } = (await of.boundingBox())!
  return { left: x, top: y, right: x + width, bottom: y + height, width, height }
}

/** Every pair of these that lies on one another. */
async function overlaps(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((all) => {
    const shown = all.filter((one) => one.getClientRects().length > 0)
    return shown.flatMap((one, at) =>
      shown.slice(at + 1).flatMap((other) => {
        if (one.contains(other) || other.contains(one)) return []
        const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()]
        const apart =
          a.right <= b.left + 0.5 ||
          b.right <= a.left + 0.5 ||
          a.bottom <= b.top + 0.5 ||
          b.bottom <= a.top + 0.5
        return apart ? [] : [`${one.textContent} | ${other.textContent}`]
      }),
    )
  })
}

const PARTS = '.board-head > *, .board-tools button, .board-percent, .board-canvas'

for (const scheme of ['dark', 'light'] as const)
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1181, height: 800 },
    { width: 1180, height: 800 },
    { width: 1100, height: 800 },
    { width: 1000, height: 800 },
    { width: 960, height: 800 },
    { width: 390, height: 844 },
  ])
    test.describe(`${scheme} ${size.width}px`, () => {
      test.use({ viewport: size, colorScheme: scheme })
      test('everything is on the lines of the prototype, and nothing overlaps', async ({
        page,
      }) => {
        await open(page)
        const phone = size.width <= 600
        const [title, first, last, canvas, tools] = await Promise.all([
          edges(page.getByRole('heading', { name: 'Boards' })),
          edges(button(page, '+ Sticky')),
          edges(button(page, 'Export')),
          edges(page.locator('.board-canvas')),
          edges(page.locator('.board-tools')),
        ])
        const hint = await edges(page.locator('.board-hint'))
        const nav = phone ? 0 : 76
        // The title and the tools begin on one line; the hint and Export end on one, as far from the edge.
        expect(first.left).toBeCloseTo(title.left, 0)
        expect(size.width - last.right).toBeCloseTo(title.left - nav, 0)
        expect(phone ? hint.left : hint.right).toBeCloseTo(phone ? title.left : last.right, 0)
        // One screen: the canvas goes from edge to edge, and only it scrolls.
        expect(canvas.left).toBeCloseTo(nav, 0)
        expect(canvas.top).toBeCloseTo(tools.bottom, 0)
        expect(canvas.right).toBeCloseTo(size.width, 0)
        // The bar floats in the middle of its lower edge, between the lines of the page and no wider than the message box of Chats.
        const bar = await edges(page.getByRole('region', { name: 'Ask an agent to draw' }))
        const lines = canvas.width - 2 * (title.left - nav)
        expect(bar.width).toBeCloseTo(Math.min(720, lines), 0)
        expect(bar.left - canvas.left).toBeCloseTo(canvas.right - bar.right, 0)
        expect(canvas.bottom - bar.bottom).toBeCloseTo(phone ? 8 : 16, 0)
        expect(
          await page.evaluate(() => {
            const { scrollWidth, scrollHeight, clientWidth, clientHeight } =
              document.documentElement
            return [scrollWidth - clientWidth, scrollHeight - clientHeight]
          }),
        ).toEqual([0, 0])
        // Two rows of tools on the phone, one elsewhere.
        const rows = await page.locator('.board-tools button').evaluateAll((all) => {
          const seen = all.filter((one) => one.getClientRects().length > 0)
          return new Set(seen.map((one) => Math.round(one.getBoundingClientRect().top))).size
        })
        expect(rows).toBe(phone ? 2 : 1)
        for (const one of await page
          .locator('.board-head select, .board-tools button:visible')
          .all())
          expect((await edges(one)).height).toBe(phone ? 44 : 40)
        expect(await overlaps(page, PARTS)).toEqual([])
        // The cards are where the prototype has them.
        const card = await edges(item(page, 'Draft notes').last())
        expect(card.left - canvas.left).toBeCloseTo(60, 0)
        expect(card.top - canvas.top).toBeCloseTo(90, 0)
        expect([card.width, card.height]).toEqual([180, 80])
        const texts = '[data-board-item]:not([data-kind=frame]) > *'
        expect(await overlaps(page, texts)).toEqual([])
        if (process.env.BOARD_SHOTS)
          await page.screenshot({
            path: `${process.env.BOARD_SHOTS}/page-${scheme}-${size.width}.png`,
          })
        // What Connect says next moves no card.
        await button(page, '→ Connect').click()
        await item(page, 'Draft notes').last().click()
        await expect(button(page, 'Now click the target')).toBeVisible()
        expect((await edges(page.locator('.board-canvas'))).top).toBeCloseTo(canvas.top, 0)
        expect(await overlaps(page, PARTS)).toEqual([])
      })
    })

test('a drag is one change, and what others do to that card waits until it is let go', async ({
  page,
}) => {
  const { board, server, idOf, write } = await open(page)
  const [id, note] = [idOf('Draft notes'), item(page, 'Draft notes').last()]
  const from = await edges(note)
  await page.mouse.move(from.left + 50, from.top + 40)
  await page.mouse.down()
  // Up to 3px it is a click.
  await page.mouse.move(from.left + 52, from.top + 41)
  expect((await edges(note)).left).toBe(from.left)
  await page.mouse.move(from.left + 250, from.top + 340, { steps: 8 })
  expect((await edges(note)).left).toBeCloseTo(from.left + 200, 0)
  board.act({ type: 'move', id, x: 700, y: 20 }, agentOf('lead'))
  write(idOf('Announce in #general'), 'Tell all')
  await expect(item(page, 'Tell all')).toBeVisible()
  expect((await edges(note)).left).toBeCloseTo(from.left + 200, 0)
  expect(server.sent).toEqual([])
  await page.mouse.up()
  await expect.poll(() => board.copy.items.get(id)).toMatchObject({ x: 260, y: 390 })
  expect(server.sent).toHaveLength(1)
  expect(server.sent[0]).toHaveLength(1)
  expect((await edges(note)).left).toBeCloseTo(from.left + 200, 0)
  // The arrow followed, and a card never goes past the corner.
  await page.mouse.down()
  await page.mouse.move(0, 0, { steps: 4 })
  await page.mouse.up()
  await expect.poll(() => board.copy.items.get(id)).toMatchObject({ x: 0, y: 0 })
})

test('half as large, a card still follows the mouse', async ({ page }) => {
  const { board, idOf } = await open(page)
  for (let at = 0; at < 5; at++) await button(page, 'Zoom out').click()
  await expect(page.getByText('50%')).toBeVisible()
  await expect(button(page, 'Zoom out')).toBeDisabled()
  const note = item(page, 'Announce').last()
  const from = await edges(note)
  await page.mouse.move(from.left + 20, from.top + 10)
  await page.mouse.down()
  await page.mouse.move(from.left + 120, from.top + 60, { steps: 4 })
  expect((await edges(note)).left).toBeCloseTo(from.left + 100, 0)
  await page.mouse.up()
  const id = idOf('Announce in #general')
  await expect.poll(() => board.copy.items.get(id)).toMatchObject({ x: 540, y: 330 })
})

test('a click isn’t lost when the card is drawn anew under it', async ({ page }) => {
  const { idOf, write } = await open(page)
  const note = item(page, 'Announce').last()
  await note.click()
  const more = await edges(button(page, 'Card menu'))
  await page.mouse.move(more.left + 14, more.top + 8)
  await page.mouse.down()
  const id = idOf('Announce in #general')
  write(id, 'Tell everybody')
  await expect(item(page, 'Tell everybody')).toBeVisible()
  await page.mouse.up()
  const menu = page.getByRole('menu', { name: 'Card menu' })
  await expect(menu).toBeVisible()
  // The button is beside the author and on no text, and the menu is wholly in sight.
  expect(
    await overlaps(page, '[data-selected] .board-text, [data-selected] .board-foot > *'),
  ).toEqual([])
  const [box, canvas] = [await edges(menu), await edges(page.locator('.board-canvas'))]
  expect(box.left).toBeGreaterThanOrEqual(canvas.left)
  expect(box.bottom).toBeLessThanOrEqual(canvas.bottom)
  await expect(page.getByRole('menuitem', { name: 'Edit text' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(button(page, 'Card menu')).toBeFocused()
})

test('a double click edits; the question of a conflict is all in sight', async ({ page }) => {
  const { board, idOf, write } = await open(page)
  const id = idOf('Review upgrade path')
  await item(page, 'Review upgrade path').last().dblclick()
  await expect(field(page)).toBeFocused()
  await page.keyboard.type('Mine')
  write(id, 'Theirs')
  await expect(field(page)).toHaveValue('Mine')
  await page.locator('.board-canvas').click({ position: { x: 900, y: 150 } })
  const ask = page.getByRole('group', { name: 'lead changed this meanwhile' })
  await expect(ask).toBeVisible()
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/conflict.png` })
  const buttons = await Promise.all(
    ['Keep mine', 'Keep theirs'].map((name) => edges(ask.getByRole('button', { name }))),
  )
  expect(buttons[0]!.top).toBe(buttons[1]!.top)
  await ask.getByRole('button', { name: 'Keep mine' }).click()
  await expect.poll(() => board.copy.items.get(id)?.text).toBe('Mine')
  await expect(ask).toHaveCount(0)
})

test('without a connection it goes on, and catches up when it is back', async ({ page }) => {
  const { board, server } = await open(page)
  const before = await edges(item(page, 'Draft notes').last())
  server.cut = true
  await button(page, '+ Sticky').click()
  await button(page, '+ Box').click()
  await expect(
    page.getByText('Not connected. Your last 2 changes are sent when it is back.'),
  ).toBeVisible()
  expect(await edges(item(page, 'Draft notes').last())).toEqual(before)
  if (process.env.BOARD_SHOTS) await page.screenshot({ path: `${process.env.BOARD_SHOTS}/cut.png` })
  // An event that is never told: the gap in the numbers shows it.
  board.act({ type: 'add', item: testCard({ x: 700, text: 'Meanwhile' }) })
  server.cut = false
  await expect(item(page, 'Meanwhile')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/Not connected/)).toHaveCount(0)
  expect(board.copy.items.size).toBe(8)
})

test('a new board from the select opens, empty; the dialog is in the middle', async ({ page }) => {
  await open(page)
  const select = page.getByRole('combobox', { name: 'Board' })
  await select.selectOption({ label: 'New board…' })
  const dialog = page.getByRole('dialog', { name: 'New board' })
  await expect(dialog.getByRole('textbox', { name: 'Name' })).toBeFocused()
  if (process.env.BOARD_SHOTS) await page.screenshot({ path: `${process.env.BOARD_SHOTS}/new.png` })
  await page.keyboard.type('Ideas')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/b\/boards\/board-2$/)
  await expect(page.getByText(/^Nothing here yet\./)).toBeVisible()
  await button(page, '+ Sticky').click()
  await expect(item(page, 'New card')).toBeInViewport({ ratio: 1 })
})

test.describe('with fingers', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test('one finger moves the card, two move the canvas', async ({ page }) => {
    const { board, server, idOf } = await open(page)
    const id = idOf('Draft notes')
    const touch = await page.context().newCDPSession(page)
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
      touch.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y], at) => ({ x, y, id: at })),
      })
    const from = await edges(item(page, 'Draft notes').last())
    const [x, y] = [from.left + 60, from.top + 40]
    await send('touchStart', [[x, y]])
    for (let at = 1; at <= 5; at++) await send('touchMove', [[x + at * 10, y + at * 6]])
    await send('touchEnd', [])
    await expect.poll(() => board.copy.items.get(id)).toMatchObject({ x: 110, y: 120 })
    expect(server.sent).toHaveLength(1)
    // Both fingers on cards: the canvas goes, no card does.
    const canvas = page.locator('.board-canvas')
    const at = () => canvas.evaluate((area) => area.scrollLeft)
    expect(await at()).toBe(0)
    const [x2, y2] = [x + 50, y + 30]
    await send('touchStart', [[x2, y2]])
    await send('touchStart', [
      [x2, y2],
      [x2, y2 + 90],
    ])
    for (let step = 1; step <= 5; step++)
      await send('touchMove', [
        [x2 - step * 16, y2],
        [x2 - step * 16, y2 + 90],
      ])
    await send('touchEnd', [])
    expect(await at()).toBeCloseTo(80, -1)
    await page.waitForTimeout(300)
    expect(server.sent).toHaveLength(1)
    expect(board.copy.items.get(id)).toMatchObject({ x: 110, y: 120 })

    // RT.U1-30: apart and to the side at once. The place of the board between the fingers stays between them.
    const between = (mx: number, my: number) =>
      canvas.evaluate(
        (area, [px, py]) => {
          const corner = area.getBoundingClientRect()
          const zoom = Number(
            area.querySelector<HTMLElement>('.board-inner')!.style.getPropertyValue('--board-zoom'),
          )
          return {
            x: (px! - corner.left + area.scrollLeft) / zoom,
            y: (py! - corner.top + area.scrollTop) / zoom,
          }
        },
        [mx, my],
      )
    const [mx, my] = [200, 520]
    const spread = (apart: number, right: number): [number, number][] => [
      [mx + right - apart, my],
      [mx + right + apart, my],
    ]
    const middle = await between(mx, my)
    await send('touchStart', [spread(40, 0)[0]!])
    await send('touchStart', spread(40, 0))
    for (let step = 1; step <= 5; step++) await send('touchMove', spread(40 + step * 4, -step * 6))
    await expect(page.getByText('150%')).toBeVisible()
    const after = await between(mx - 30, my)
    expect(Math.abs(after.x - middle.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(after.y - middle.y)).toBeLessThanOrEqual(1)
    // Together again: as small as it was, and no smaller than half, however close they come.
    for (let step = 1; step <= 5; step++) await send('touchMove', spread(60 - step * 11, -30))
    await expect(page.getByText('50%')).toBeVisible()
    await send('touchEnd', [])
    expect(server.sent).toHaveLength(1)
  })
})
