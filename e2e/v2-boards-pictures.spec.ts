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

// RT.U2-8: how images look beside the other cards, on their way and when they fail, and how fast 200 of them are, on scripted
// boards. What they do on the real server is in v2-boards-images.spec.ts.

test.use({ serviceWorkers: 'block' })

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}
async function edges(of: Locator) {
  const { x, y, width, height } = (await of.boundingBox())!
  return { left: x, top: y, right: x + width, bottom: y + height }
}
const mediaId = (at: number) => `00000000-0000-4000-a000-${String(at).padStart(12, '0')}`

/** The board, its pictures and a store for new ones, which fails as often as it is told to. */
async function open(page: Page, board: TestBoard, picture: (id: string) => Buffer) {
  await pair(page)
  const server = await serveBoards(page, [board])
  const store = { fails: 0, wait: Promise.resolve(), stored: 0 }
  await page.route(/\/api\/media(?:\/|$)/, async (route) => {
    if (route.request().method() === 'GET') {
      const id = new URL(route.request().url()).pathname.split('/').at(-1)!
      return route.fulfill({ contentType: 'image/png', body: picture(id) })
    }
    await store.wait
    if (store.fails > 0) {
      store.fails -= 1
      const error = { code: 'media_quota_exceeded', message: 'Full.' }
      return route.fulfill({ status: 507, json: { error } })
    }
    store.stored += 1
    return route.fulfill({
      status: 201,
      json: {
        mediaId: mediaId(9_000 + store.stored),
        name: 'x',
        size: 9,
        contentType: 'image/png',
      },
    })
  })
  await page.goto('/b/boards')
  await expect(page.locator('[data-board-item]').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { server, store }
}
function withImages(): TestBoard {
  const board = releasePlan()
  const size = { image: { mediaId: mediaId(1), w: 1_200, h: 800 }, w: 300, h: 200 }
  board.act({ type: 'add', item: testImage({ ...size, x: 580, y: 90, text: 'Floor plan' }) })
  const tall = { image: { mediaId: mediaId(2), w: 600, h: 800 }, w: 150, h: 200 }
  const text = 'A very long name that doesn’t fit under a small picture'
  board.act({ type: 'add', item: testImage({ ...tall, x: 60, y: 420, text }) }, agentOf('designer'))
  const [, note] = [...board.copy.items.keys()]
  const plan = [...board.copy.items.values()].find((one) => one.text === 'Floor plan')!.id
  board.act({ type: 'connect', id: testCard().id, from: note!, to: plan })
  return board
}
const twoPictures = (id: string) =>
  id === mediaId(2) ? pngOf(600, 800, [230, 180, 60]) : pngOf(1_200, 800, [70, 120, 200])
const file = (name: string) => ({
  ...{ name, mimeType: 'image/png', buffer: pngOf(900, 600, [60, 150, 110]) },
})
async function choose(page: Page, ...names: string[]) {
  const chooser = page.waitForEvent('filechooser')
  await button(page, '+ Image').click()
  await (await chooser).setFiles(names.map(file))
}

for (const scheme of ['dark', 'light'] as const)
  for (const width of [1440, 1000, 390])
    test.describe(`${scheme} ${width}px`, () => {
      const phone = width === 390
      test.use({
        ...{ viewport: { width, height: phone ? 844 : 900 }, colorScheme: scheme },
        ...{ hasTouch: phone },
      })
      test('images lie beside the cards in one look, chosen, on their way and failed', async ({
        page,
      }) => {
        const { store } = await open(page, withImages(), twoPictures)
        const image = item(page, 'Floor plan')
        await expect(image.locator('img')).toHaveAttribute('data-loaded', 'true')
        await shot(page, `images-${scheme}-${width}`)
        if (phone) await page.locator('.board-canvas').evaluate((area) => (area.scrollLeft = 540))
        await image.click()
        const [box, name, more, grip] = await Promise.all([
          edges(image),
          edges(image.locator('.board-image-name')),
          edges(image.locator('.board-more')),
          edges(page.locator('[data-board-grip="se"] .board-grip-dot')),
        ])
        // The line under the picture begins and ends with it, and the grip is on its corner.
        expect(name.left).toBeCloseTo(box.left, 0)
        // A finger's place of the corner lies between the ⋯ and the edge.
        expect(more.right).toBeCloseTo(box.right - (phone ? 10 : 0), 0)
        expect(name.top).toBeCloseTo(box.bottom + 6, 0)
        expect((grip.left + grip.right) / 2).toBeCloseTo(box.right, 0)
        expect((grip.top + grip.bottom) / 2).toBeCloseTo(box.bottom, 0)
        expect(grip.bottom).toBeLessThanOrEqual(more.bottom)
        await shot(page, `chosen-${scheme}-${width}`)

        const place = page.locator('.board-upload')
        let go = () => {}
        store.wait = new Promise((resolve) => (go = resolve))
        store.fails = 1
        await choose(page, 'first.png', 'second.png')
        await expect(page.getByRole('progressbar')).toHaveCount(2)
        await expect(place.locator('img').first()).toBeVisible()
        await shot(page, `uploading-${scheme}-${width}`)
        go()
        await expect(place).toHaveCount(1)
        await expect(place).toContainText('Score’s attachment storage is full')
        const problem = await edges(place)
        // Also where the row is wider than what is seen: why it failed, and what to do about it, can be read at once.
        const seen = await edges(page.locator('.board-canvas'))
        expect(problem.left).toBeGreaterThanOrEqual(seen.left)
        expect(problem.right).toBeLessThanOrEqual(seen.right)
        for (const act of ['Try again', 'Remove']) {
          const one = await edges(place.getByRole('button', { name: act }))
          expect(one.left).toBeGreaterThanOrEqual(problem.left)
          expect(one.right).toBeLessThanOrEqual(problem.right)
        }
        await shot(page, `failed-${scheme}-${width}`)
        await place.getByRole('button', { name: 'Try again' }).click()
        await expect(place).toHaveCount(0)
        await expect(item(page, 'first')).toHaveCount(1)
        await expect(item(page, 'second')).toHaveCount(1)
      })
    })

test('a name is written under the picture, and the menu of an image is wholly in sight', async ({
  page,
}) => {
  await open(page, withImages(), twoPictures)
  await item(page, 'Floor plan').click({ button: 'right' })
  const menu = page.getByRole('menu', { name: 'Card menu' })
  await expect(menu).toBeVisible()
  await shot(page, 'image-menu')
  const [box, canvas] = [await edges(menu), await edges(page.locator('.board-canvas'))]
  expect(box.bottom).toBeLessThanOrEqual(canvas.bottom)
  await page.getByRole('menuitem', { name: 'Edit name' }).click()
  await expect(page.getByRole('textbox', { name: 'Name of the image' })).toBeFocused()
  await shot(page, 'image-name')
  await page.keyboard.type('Ground floor')
  await page.keyboard.press('Tab')
  await expect(item(page, 'Ground floor')).toBeVisible()
})

test('a board of 200 images opens and moves without a stop', async ({ page }) => {
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  for (let at = 0; at < 200; at++)
    board.act({
      type: 'add',
      item: testImage({
        ...{ x: 40 + (at % 14) * 520, y: 40 + Math.floor(at / 14) * 340, text: `Picture ${at}` },
        image: { mediaId: mediaId(at), w: 1_600, h: 900 },
      }),
    })
  const picture = pngOf(1_600, 900, [70, 120, 200])
  const asked = new Set<string>()
  const before = Date.now()
  await open(page, board, (id) => {
    asked.add(id)
    return picture
  })
  await expect(item(page, 'Picture 0').first().locator('img')).toHaveAttribute(
    'data-loaded',
    'true',
  )
  const opened = Date.now() - before
  await page.waitForTimeout(500)
  // The browser fetches what is near, not all 200.
  const near = asked.size
  expect(near).toBeLessThan(150)

  /** The times between frames while something goes on. */
  const frames = async (act: () => Promise<void>) => {
    await page.evaluate(() => {
      const times: number[] = []
      Object.assign(window, { times, watching: true })
      const next = (at: number) => {
        times.push(at)
        if ((window as unknown as { watching: boolean }).watching) requestAnimationFrame(next)
      }
      requestAnimationFrame(next)
    })
    await act()
    const gaps = await page.evaluate(() => {
      const { times } = Object.assign(window, { watching: false }) as unknown as { times: number[] }
      return times.slice(1).map((at, nth) => at - times[nth]!)
    })
    gaps.sort((a, b) => a - b)
    return { middle: gaps[gaps.length >> 1]!, late: gaps[Math.floor(gaps.length * 0.95)]!, most: gaps.at(-1)! } // prettier-ignore
  }
  const area = (await page.locator('.board-canvas').boundingBox())!
  await page.mouse.move(area.x + 300, area.y + 200)
  const scrolled = await frames(async () => {
    for (let step = 0; step < 60; step++) {
      await page.mouse.wheel(60, 40)
      await page.waitForTimeout(16)
    }
  })
  await page.locator('.board-canvas').evaluate((area) => area.scrollTo(0, 0))
  const dragged = await frames(async () => {
    await page.mouse.move(area.x + 200, area.y + 150)
    await page.mouse.down()
    for (let step = 0; step < 60; step++) {
      await page.mouse.move(area.x + 200 + step * 5, area.y + 150 + step * 3)
      await page.waitForTimeout(8)
    }
    await page.mouse.up()
  })
  const round = (one: object) =>
    Object.entries(one)
      .map(([name, ms]) => `${name} ${Math.round(ms as number)}`)
      .join(', ')
  console.log(
    `200 images: open in ${opened} ms with ${near} fetched; frames in ms, scrolling: ${round(scrolled)}; dragging: ${round(dragged)}`,
  )
  // Wanted: a frame every 17 ms. The limit is wider, since the whole suite runs beside this on one machine.
  expect(scrolled.middle).toBeLessThan(50)
  expect(dragged.middle).toBeLessThan(50)
})
