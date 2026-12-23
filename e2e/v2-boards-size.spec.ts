import { expect, test, type Page } from '@playwright/test'
import { agentOf, testCard, TestBoard } from '../apps/web/src/bold/boards/board-test-server.ts'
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

// RT.U2-10: every kind of card is made larger and smaller with the mouse, a finger and the keys, on scripted boards.

test.use({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })

async function pull(
  page: Page,
  side: string,
  dx: number,
  dy: number,
  before?: () => Promise<void>,
) {
  const { x, y } = await middle(grip(page, side))
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
  await before?.()
  await page.mouse.up()
}

for (const kind of KINDS)
  test(`a ${kind} is pulled at its corners and sides with the mouse, each pull is one Undo`, async ({
    page,
  }) => {
    const { board, server } = await open(page)
    await expect(page.locator('[data-board-grip]')).toHaveCount(0)
    await item(page, NAME[kind]).click()
    await expect(page.locator('[data-board-grip]')).toHaveCount(8)
    await expect(page.locator('.board-grip-dot')).toHaveCount(4)
    const start = box(board, kind)
    for (const [side, dx, dy] of [
      ...([
        ['se', 64, 36],
        ['nw', -32, -18],
        ['ne', 48, -27],
        ['sw', -16, 9],
      ] as const),
      ...([
        ['e', 40, 5],
        ['s', 5, 40],
        ['w', -30, 5],
        ['n', 5, -20],
      ] as const),
    ]) {
      const from = box(board, kind)
      const sent = server.sent.length
      await pull(page, side, dx, dy, async () => {
        // Nothing is sent before it is let go.
        expect(server.sent).toHaveLength(sent)
      })
      await expect.poll(() => server.sent.length, side).toBe(sent + 1)
      expect(server.sent.at(-1)).toHaveLength(1)
      const now = box(board, kind)
      // The opposite side stays.
      if (side.includes('w')) expect(now.x + now.w, side).toBe(from.x + from.w)
      else expect(now.x, side).toBe(from.x)
      if (side.includes('n')) expect(now.y + now.h, side).toBe(from.y + from.h)
      else expect(now.y, side).toBe(from.y)
      if (kind === 'image') {
        near(now.h, (now.w * 9) / 16)
        expect(now.w, side).toBeGreaterThan(from.w)
      } else {
        near(now.w - from.w, side.includes('w') ? -dx : side.includes('e') ? dx : 0)
        near(now.h - from.h, side.includes('n') ? -dy : side.includes('s') ? dy : 0)
      }
      await expect(page.locator('.board-page .bold-sr-only')).toHaveText(
        `Now ${now.w} wide and ${now.h} high.`,
      )
    }
    for (let count = 0; count < 8; count++) {
      const undos = server.undos.length
      await page.keyboard.press('Control+z')
      await expect.poll(() => server.undos.length).toBe(undos + 1)
    }
    await expect.poll(() => box(board, kind)).toEqual(start)
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled()
  })

test('Shift keeps the proportions, the arrow follows, and somebody else sees the new size', async ({
  page,
}) => {
  const { board } = await open(page)
  await item(page, NAME.sticky).click()
  const line = page.locator('.board-lines line').first()
  const start = Number(await line.getAttribute('x1'))
  await page.keyboard.down('Shift')
  await pull(page, 'se', 90, 0, async () => {
    expect(Number(await line.getAttribute('x1'))).toBeGreaterThan(start + 30)
  })
  await page.keyboard.up('Shift')
  await expect.poll(() => box(board, 'sticky').w).toBeGreaterThan(200)
  const { w, h } = box(board, 'sticky')
  near(h, (w * 80) / 180)
  // Somebody else's change of the same card comes in.
  const id = of(board, 'sticky').id
  board.act({ type: 'size', id, w: 300, h: 120, x: 40, y: 50 }, agentOf('two'))
  await expect(item(page, NAME.sticky)).toHaveCSS('width', '300px')
  await expect(item(page, NAME.sticky)).toHaveCSS('left', '40px')
})

test('several chosen cards have no corners, nor has one while a connection is made', async ({
  page,
}) => {
  await open(page)
  await item(page, NAME.sticky).click()
  await expect(page.locator('[data-board-grip]')).toHaveCount(8)
  await page.keyboard.press('c')
  await expect(page.locator('[data-board-grip]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await item(page, NAME.box).click({ modifiers: ['Shift'] })
  await expect(page.locator('[data-board-item][data-selected]')).toHaveCount(2)
  await expect(page.locator('[data-board-grip]')).toHaveCount(0)
})

test('the corners are as large at every zoom, and pulling goes with the mouse', async ({
  page,
}) => {
  const { board } = await open(page)
  await item(page, NAME.sticky).click()
  for (const [press, times, zoom] of [
    ['-', 5, 0.5],
    ['+', 11, 1.6],
  ] as const) {
    for (let count = 0; count < times; count++) await page.keyboard.press(press)
    const dot = (await grip(page, 'se').locator('.board-grip-dot').boundingBox())!
    expect(dot.width).toBeCloseTo(12, 0)
    expect((await grip(page, 'se').boundingBox())!.width).toBeCloseTo(18, 0)
    const card = (await item(page, NAME.sticky).boundingBox())!
    expect(dot.x + dot.width / 2).toBeCloseTo(card.x + card.width, 0)
    const from = box(board, 'sticky')
    await pull(page, 'e', 40, 0)
    await expect.poll(() => box(board, 'sticky').w).not.toBe(from.w)
    near(box(board, 'sticky').w - from.w, 40 / zoom)
    await shot(page, `zoom-${zoom * 100}`)
  }
})

test('the keys change width and height of every kind, and the new size is said', async ({
  page,
}) => {
  const { board, server } = await open(page)
  const said = page.locator('.board-page .bold-sr-only')
  for (const kind of KINDS) {
    await item(page, NAME[kind]).click()
    const from = box(board, kind)
    const sent = server.sent.length
    for (const key of ['.', '.', 'Shift+T', 't', 't']) await page.keyboard.press(key)
    await expect.poll(() => server.sent.length).toBe(sent + 1)
    const now = box(board, kind)
    if (kind === 'image') expect(now.w).toBeGreaterThan(from.w + 40)
    else expect(now).toEqual({ ...from, w: from.w + 40, h: from.h + 20 })
    await expect(said).toHaveText(`Now ${now.w} wide and ${now.h} high.`)
    await page.keyboard.press('Control+z')
    await expect.poll(() => box(board, kind)).toEqual(from)
  }
})

const LONG =
  'Ask the reviewer to read the upgrade path once more before Friday, and write down each step that a person has to do by hand.'

test('no card cuts its words: long, typed, pulled narrow, and in the exported file', async ({
  page,
}) => {
  const board = oneOfEach()
  const texts = [
    LONG,
    'Zwölf Boxkämpfer jagen Viktor quer über den großen Sylter Deich — well-known/long-paths/and-more?x=1',
    '東京は夜の七時です。明日の会議の前に、この資料をもう一度読んでください。よろしくお願いします。',
    'مرحبا بالعالم، هذا نص طويل يحتاج إلى أكثر من سطر واحد في هذه البطاقة الصغيرة',
    'https://example.com/a/very/long/address/without/any/space/in/it/at/all.html',
    'one\n\n\nfive\nsix 👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦👩‍👩‍👧‍👦',
  ]
  texts.forEach((text, at) => {
    const kind = (['sticky', 'box', 'frame'] as const)[at % 3]!
    for (const [nth, w] of [90, 171, 303].entries()) {
      const place = { x: 760 + nth * 330, y: 60 + at * 520, w, h: 60 }
      board.act({ type: 'add', item: testCard({ ...place, kind, text }) }, agentOf('designer'))
    }
  })
  await open(page, board)
  const cut = () =>
    page
      .locator('.board-text')
      .evaluateAll((all) =>
        all
          .filter((one) => one.scrollHeight > one.clientHeight || one.scrollWidth > one.clientWidth)
          .map((one) => [one.textContent, one.scrollHeight, one.clientHeight, one.clientWidth]),
      )
  expect(await cut()).toEqual([])
  // Nor is a card much higher than its text: at most a line and the parts of a pixel.
  const spare = await page.locator('[data-board-item]').evaluateAll((all) =>
    all.flatMap((one) => {
      const text = one.querySelector('.board-text')
      // The cards with a height of their own are the four that every test has.
      if (!text || one.clientHeight < 100 || one.textContent!.startsWith('This week')) return []
      const range = document.createRange()
      range.selectNodeContents(text)
      return [text.clientHeight - range.getBoundingClientRect().height]
    }),
  )
  expect(spare.filter((one) => one > 45)).toEqual([])

  // Typed.
  const note = item(page, NAME.sticky)
  await note.dblclick()
  const field = page.getByRole('textbox', { name: 'Text of the card' })
  await field.fill(`${LONG}\n`)
  expect(await cut()).toEqual([])
  await shot(page, 'typing')
  await page.keyboard.press('Tab')
  const long = item(page, 'Ask the reviewer').first()
  // Pulled narrow: the words wrap anew and the card grows.
  const high = (await long.boundingBox())!.height
  await pull(page, 'e', -90, 0, async () => {
    expect((await long.boundingBox())!.height).toBeGreaterThan(high + 20)
    expect(await cut()).toEqual([])
  })
  // Pulled flat it stops at its text, and the lower side stays.
  await expect.poll(() => box(board, 'sticky').w).toBe(90)
  const { x: left } = box(board, 'sticky')
  const from = (await long.boundingBox())!
  await pull(page, 'n', 0, 300)
  const flat = (await long.boundingBox())!
  expect(flat.y + flat.height).toBeCloseTo(from.y + from.height, 0)
  expect(await cut()).toEqual([])

  await page.getByRole('button', { name: 'Export' }).click()
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download SVG' }).click()
  const parts: Buffer[] = []
  for await (const part of await (await file).createReadStream()) parts.push(part as Buffer)
  const svg = Buffer.concat(parts).toString()
  // As wide as on the page; as high, or higher where the letters of the file need more lines.
  const [, tall] = new RegExp(`<rect x="${left}" y="\\d+" width="90" height="(\\d+)"`).exec(svg)!
  expect(Number(tall)).toBeGreaterThanOrEqual(Math.round(flat.height))
  // What the file leaves out is marked so.
  expect(svg).not.toContain('display="none"')
})

test('2,000 cards with a line or two of text are measured in no time', async ({ page }) => {
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  for (let at = 0; at < 2_000; at++) {
    const text = `Card ${at}: ${at % 5 ? 'read the notes of last week' : LONG}`
    board.act({
      ...{ type: 'add' },
      item: testCard({ x: 40 + (at % 50) * 220, y: 40 + Math.floor(at / 50) * 220, text }),
    })
  }
  await open(page, board)
  await item(page, 'Card 1:').click()
  const { x, y } = await middle(grip(page, 'se'))
  await page.mouse.move(x, y)
  await page.mouse.down()
  const took = await page.evaluate(
    async ([x, y]) => {
      const times: number[] = []
      for (let step = 1; step <= 40; step++) {
        const before = performance.now()
        const at = { clientX: x! + step * 2, clientY: y! + step, pointerId: 1, isPrimary: true }
        window.dispatchEvent(new PointerEvent('pointermove', at))
        await new Promise((resolve) => requestAnimationFrame(resolve))
        times.push(performance.now() - before)
      }
      return times.sort((a, b) => a - b)
    },
    [x, y],
  )
  await page.mouse.up()
  console.log(`2,000 cards: one step of a pull, middle ${Math.round(took[20]!)} ms, most ${Math.round(took[39]!)} ms`) // prettier-ignore
  expect(took[20]).toBeLessThan(100)
})
