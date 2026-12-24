import { expect, test, type CDPSession, type Page } from '@playwright/test'
import { testImage } from '../apps/web/src/bold/boards/board-test-server.ts'
import {
  box,
  grip,
  item,
  KINDS,
  middle,
  NAME,
  near,
  of,
  oneOfEach,
  open,
  shot,
} from './boards-size.ts'

// RT.U2-10: every kind of card is made larger with a finger on a phone, and how the chosen card looks, at 1440 and 390 px.

test.use({ serviceWorkers: 'block' })

/** Fingers, each at its place. */
const finger =
  (touch: CDPSession) =>
  (type: 'touchStart' | 'touchMove' | 'touchEnd', points: [number, number][]) =>
    touch.send('Input.dispatchTouchEvent', {
      ...{ type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) },
    })

test.describe('with a finger', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const show = (page: Page, { x, y }: { x: number; y: number }) =>
    page.locator('.board-canvas').evaluate((area, to) => area.scrollTo(to.x, to.y), {
      ...{ x: Math.max(0, x - 80), y: Math.max(0, y - 120) },
    })

  for (const kind of KINDS)
    test(`a ${kind}: each corner is 44 px and pulls it; the card and the board stay`, async ({
      page,
    }) => {
      const { board, server } = await open(page)
      await show(page, of(board, kind))
      await item(page, NAME[kind]).tap()
      await expect(page.locator('[data-board-grip]')).toHaveCount(4)
      // The ⋯ stays a place of its own.
      const more = page.getByRole('button', { name: 'Card menu' })
      const dots = await middle(more)
      const under = await page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.ariaLabel,
        dots,
      )
      expect(under).toBe('Card menu')
      const send = finger(await page.context().newCDPSession(page))
      const area = page.locator('.board-canvas')
      const scroll = () => area.evaluate(({ scrollLeft: x, scrollTop: y }) => ({ x, y }))
      const seen = await scroll()
      for (const [side, dx, dy] of [
        ['se', 32, 18],
        ['nw', -24, -14],
        ['ne', 16, -9],
        ['sw', -16, 9],
      ] as const) {
        const place = (await grip(page, side).boundingBox())!
        expect(place.width).toBeGreaterThanOrEqual(43.9)
        expect(place.height).toBeGreaterThanOrEqual(43.9)
        const from = box(board, kind)
        const sent = server.sent.length
        const { x, y } = await middle(grip(page, side))
        await send('touchStart', [[x, y]])
        for (let step = 1; step <= 6; step++)
          await send('touchMove', [[x + (dx * step) / 6, y + (dy * step) / 6]])
        await send('touchEnd', [])
        await expect.poll(() => server.sent.length, side).toBe(sent + 1)
        const now = box(board, kind)
        expect(now.w, side).toBeGreaterThan(from.w)
        if (side.includes('w')) expect(now.x + now.w).toBe(from.x + from.w)
        else expect(now.x).toBe(from.x)
        if (side.includes('n')) expect(now.y + now.h).toBe(from.y + from.h)
        else expect(now.y).toBe(from.y)
        expect(await scroll()).toEqual(seen)
      }
    })

  test('under a picture as small as a stamp the menu and each corner have a place of their own', async ({
    page,
  }) => {
    const board = oneOfEach()
    const { image } = testImage()
    for (const [at, w] of [36, 64, 96, 128].entries()) {
      const size = { w, h: Math.round((w * 9) / 16), x: 100, y: 700 + at * 160 }
      board.act({ type: 'add', item: testImage({ ...size, image, text: `Stamp ${w}` }) })
    }
    await open(page, board)
    for (const [at, w] of [36, 64, 96, 128].entries()) {
      const card = item(page, `Stamp ${w}`)
      // Clear of the chat bar, and far from the one before: two quick taps near each other are a double tap, which edits.
      await card.evaluate(
        (one, top) => {
          const area = one.closest('.board-canvas')!
          area.scrollTop += one.getBoundingClientRect().y - area.getBoundingClientRect().y - top
        },
        at % 2 ? 240 : 40,
      )
      await card.tap()
      await expect(page.locator('[data-board-grip]')).toHaveCount(4)
      const more = await middle(page.getByRole('button', { name: 'Card menu' }))
      const under = (place: { x: number; y: number }) =>
        page.evaluate(({ x, y }) => {
          const one = document.elementFromPoint(x, y)
          const button = one?.closest('button')
          return (
            button?.ariaLabel ?? one?.closest<HTMLElement>('[data-board-grip]')?.dataset.boardGrip
          )
        }, place)
      // The whole 44 by 44 of the menu, 1 from its edges.
      for (const [dx, dy] of [
        [-21, 0],
        [21, 0],
        [0, -21],
        [0, 21],
      ] as const)
        expect(await under({ x: more.x - 8 + dx, y: more.y + dy }), `${w} ${dx} ${dy}`).toBe(
          'Card menu',
        )
      expect(await under(await middle(grip(page, 'se')))).toBe('se')
    }
  })

  test('a tap on a corner changes nothing, and a second finger ends the pull and moves the board', async ({
    page,
  }) => {
    const { board, server } = await open(page)
    await item(page, NAME.sticky).tap()
    const send = finger(await page.context().newCDPSession(page))
    const start = box(board, 'sticky')
    const { x, y } = await middle(grip(page, 'se'))
    await send('touchStart', [[x, y]])
    await send('touchMove', [[x + 3, y + 3]])
    await send('touchEnd', [])
    await send('touchStart', [[x, y]])
    await send('touchMove', [[x + 30, y + 30]])
    await expect(item(page, NAME.sticky)).not.toHaveCSS('width', '180px')
    await send('touchStart', [
      [x + 30, y + 30],
      [x + 30, y + 200],
    ])
    await expect(item(page, NAME.sticky)).toHaveCSS('width', '180px')
    for (let step = 1; step <= 5; step++)
      await send('touchMove', [
        [x + 30 - step * 12, y + 30],
        [x + 30 - step * 12, y + 200],
      ])
    await send('touchEnd', [])
    expect(await page.locator('.board-canvas').evaluate((area) => area.scrollLeft)).toBeGreaterThan(
      30,
    )
    expect(box(board, 'sticky')).toEqual(start)
    expect(server.sent).toHaveLength(0)
  })
})

for (const scheme of ['dark', 'light'] as const)
  for (const width of [1440, 390])
    test.describe(`${scheme} ${width}px`, () => {
      const phone = width === 390
      test.use({
        ...{ viewport: { width, height: phone ? 844 : 900 }, colorScheme: scheme },
        ...{ hasTouch: phone, isMobile: phone },
      })
      for (const kind of KINDS)
        test(`a chosen ${kind} shows its four corners, on its corners`, async ({ page }) => {
          const { board } = await open(page)
          if (phone)
            await page
              .locator('.board-canvas')
              .evaluate((area, { x, y }) => area.scrollTo(x - 60, y - 60), box(board, kind))
          const card = item(page, NAME[kind])
          await (phone ? card.tap() : card.click())
          if (kind === 'image') await expect(card.locator('img')).toHaveAttribute('data-loaded')
          const place = (await card.boundingBox())!
          for (const side of ['se', 'nw', 'ne', 'sw']) {
            const { x, y } = await middle(grip(page, side).locator('.board-grip-dot'))
            near(x, place.x + (side.includes('w') ? 0 : place.width))
            near(y, place.y + (side.includes('n') ? 0 : place.height))
          }
          await page.mouse.move(0, 0)
          await shot(page, `${kind}-${scheme}-${width}`)
        })
    })
