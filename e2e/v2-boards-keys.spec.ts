import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { agentOf, testCard } from '../apps/web/src/bold/boards/board-test-server.ts'
import { releasePlan, serveBoards } from './boards-app.ts'
import { pair } from './pair.ts'

// RT.U2-5: keys, connections under the mouse, undo and the files, where only a real browser can tell.

test.use({ serviceWorkers: 'block' })

const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const canvasOf = (page: Page) => page.getByRole('application', { name: 'Board' })
const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}

async function open(page: Page, board = releasePlan()) {
  await pair(page)
  const server = await serveBoards(page, [board])
  await page.goto('/b/boards')
  await expect(page.locator('[data-board-item]').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { board, server }
}

test('a click beside an arrow chooses it, and it can be deleted and taken back', async ({
  page,
}) => {
  const { board } = await open(page)
  const chosen = page.locator('.board-lines line[data-selected]')
  // From the lower edge of "Draft notes" (60 | 170) to the upper one of the card under it (200).
  const area = (await canvasOf(page).boundingBox())!
  await page.mouse.click(area.x + 150 + 6, area.y + 185)
  await expect(chosen).toHaveCount(1)
  await shot(page, 'connection')
  await page.mouse.click(area.x + 150 + 12, area.y + 185)
  await expect(chosen).toHaveCount(0)
  await page.mouse.click(area.x + 150 - 6, area.y + 185)
  await button(page, 'Delete').click()
  await expect.poll(() => board.copy.links.size).toBe(2)
  await expect(canvasOf(page)).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect.poll(() => board.copy.links.size).toBe(3)
})

test('keys held down are one change after they rest, and the canvas follows the card', async ({
  page,
}) => {
  const board = releasePlan()
  const far = testCard({ x: 2_400, y: 1_900, text: 'Far away' })
  board.act({ type: 'add', item: far }, agentOf('lead'))
  const { server } = await open(page, board)
  await canvasOf(page).focus()
  await page.keyboard.press('Shift+Tab')
  // Backwards the connections come first.
  for (let count = 0; count < 3; count++) await page.keyboard.press('Shift+Tab')
  await expect(item(page, 'Far away')).toHaveAttribute('data-selected', 'true')
  await expect(item(page, 'Far away')).toBeInViewport({ ratio: 1 })
  await shot(page, 'far')
  for (let count = 0; count < 40; count++) await page.keyboard.down('ArrowRight')
  await page.keyboard.up('ArrowRight')
  await expect(item(page, 'Far away')).toBeInViewport({ ratio: 1 })
  expect(server.sent).toEqual([])
  await expect.poll(() => board.copy.items.get(far.id)!.x).toBe(2_800)
  expect(server.sent).toHaveLength(1)
})

test('a frame in a frame can be clicked, and the cards in it too', async ({ page }) => {
  const { board } = await open(page)
  const around = testCard({ kind: 'frame', x: 20, y: 380, w: 900, h: 900, text: 'Around' })
  board.act({ type: 'add', item: around }, agentOf('lead'))
  const inner = testCard({ kind: 'frame', x: 60, y: 400, w: 300, h: 160, text: 'Inside' })
  board.act({ type: 'add', item: inner }, agentOf('lead'))
  await item(page, 'Inside').click()
  await expect(item(page, 'Inside')).toHaveAttribute('data-selected', 'true')
  await item(page, 'Draft notes').last().click()
  await expect(item(page, 'Draft notes')).toHaveAttribute('data-selected', 'true')
})

test('what an agent drew is taken back with one button', async ({ page }) => {
  const { board, server } = await open(page)
  for (const x of [600, 820])
    board.act({ type: 'add', item: testCard({ x, y: 60 }) }, agentOf('designer'), 'run-1')
  await expect(page.locator('[data-board-item]')).toHaveCount(7)
  await expect(button(page, 'Undo what designer drew')).toBeVisible()
  await shot(page, 'undo-run')
  await button(page, 'Undo what designer drew').click()
  await expect(page.locator('[data-board-item]')).toHaveCount(5)
  await expect(page.getByRole('button', { name: /^Undo what/ })).toHaveCount(0)
  expect(server.undos).toMatchObject([{ runId: 'run-1' }])
})

for (const scheme of ['dark', 'light'] as const)
  for (const [width, height] of [
    [1180, 800],
    [1000, 800],
    [800, 700],
    [620, 700],
    [390, 844],
    [320, 640],
  ] as const)
    test.describe(`${scheme} ${width}px`, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme })
      test('without the panel, what agents drew is taken back beside Undo, and no card moves', async ({
        page,
      }) => {
        const { board, server } = await open(page)
        const card = item(page, 'Announce')
        const before = [await card.boundingBox(), await canvasOf(page).boundingBox()]
        const long = 'designer-with-a-very-long-name-that-fits-nowhere-at-all'
        for (const [by, y] of [
          ['designer', 420],
          [long, 520],
        ] as const)
          board.act({ type: 'add', item: testCard({ x: 60, y }) }, agentOf(by), `run-${by}`)
        const runs = page.getByRole('button', { name: /^Undo what/ })
        await expect(runs).toHaveCount(2)
        await shot(page, `undo-run-${scheme}-${width}`)
        expect([await card.boundingBox(), await canvasOf(page).boundingBox()]).toEqual(before)
        const [undo, tools] = await Promise.all([
          button(page, 'Undo').boundingBox(),
          page.locator('.board-tools').boundingBox(),
        ])
        for (const one of await runs.all()) {
          const box = (await one.boundingBox())!
          expect(box.x + box.width).toBeLessThanOrEqual(width - 8)
          // Right under Undo; in a narrow window, where the tools begin.
          if (width > 700) expect(box.x + box.width).toBeCloseTo(undo!.x + undo!.width, 0)
          else expect(box.x).toBeCloseTo((await button(page, '+ Sticky').boundingBox())!.x, 0)
          expect(box.y).toBeGreaterThanOrEqual(tools!.y + tools!.height)
        }
        await button(page, 'Undo what designer drew').click()
        await expect(runs).toHaveCount(1)
        await expect(page.locator('[data-board-item]')).toHaveCount(6)
        await expect(canvasOf(page)).toBeFocused()
        expect(server.undos).toMatchObject([{ runId: 'run-designer' }])
      })
      test('the list of keys opens and closes, and the focus goes back', async ({ page }) => {
        await open(page)
        const list = page.getByRole('dialog', { name: 'Keys' })
        await canvasOf(page).focus()
        await page.keyboard.press('Shift+?')
        await expect(list).toBeVisible()
        await shot(page, `keys-${scheme}-${width}`)
        // Nothing of it is wider than its place.
        const wide = await list.evaluate((dialog) =>
          [dialog, ...dialog.querySelectorAll('.board-keys, .board-keys *, .bold-move-body')]
            .filter((one) => one.scrollWidth > one.clientWidth + 1 && one.clientWidth > 0)
            .map((one) => one.outerHTML.slice(0, 80)),
        )
        expect(wide).toEqual([])
        await page.keyboard.press('Escape')
        await expect(list).toHaveCount(0)
        await expect(canvasOf(page)).toBeFocused()
        // A phone has no room for the button, nor keys.
        await expect(button(page, 'Keys')).toHaveCount(width > 600 ? 1 : 0)
        if (width <= 600) return
        await button(page, 'Keys').click()
        await expect(list).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(list).toHaveCount(0)
        await expect(button(page, 'Keys')).toBeFocused()
      })
    })

test('the files: an SVG that is drawn as the board is, and a PNG of twice its size', async ({
  page,
}) => {
  await open(page)
  await button(page, 'Export').click()
  const dialog = page.getByRole('dialog', { name: 'Export board' })
  await shot(page, 'export')
  await expect(dialog.getByLabel('Mermaid')).toHaveValue(/^flowchart LR\n(?: {2}n\d.*\n?){7}$/)
  const save = async (name: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, name).click()])
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
  }
  const svg = await save('Download SVG')
  expect(svg.name).toBe('Release 2.4 plan.svg')
  const [, w, h] = /width="(\d+)" height="(\d+)"/.exec(svg.bytes.toString())!.map(Number)
  const png = await save('Download PNG')
  expect(png.name).toBe('Release 2.4 plan.png')
  await expect(dialog.getByText('The PNG is in your downloads.')).toBeVisible()
  // Width and height stand in the head of the file.
  expect([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)]).toEqual([w! * 2, h! * 2])
  if (process.env.BOARD_SHOTS) {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(`${process.env.BOARD_SHOTS}/exported.png`, png.bytes)
  }
  // Not an empty picture: the colours of the cards are in it.
  const colours = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const pen = Object.assign(document.createElement('canvas'), {
      ...{ width: image.width, height: image.height },
    }).getContext('2d')!
    pen.drawImage(image, 0, 0)
    // Inside the first card, and in the corner.
    return [
      [130, 280],
      [4, 4],
    ].map(([x, y]) => [...pen.getImageData(x!, y!, 1, 1).data])
  }, png.bytes.toString('base64'))
  expect(colours).toEqual([
    [255, 214, 102, 255],
    [255, 255, 255, 255],
  ])
})

test('a very large board gives a smaller picture, and says so', async ({ page }) => {
  const board = releasePlan()
  board.act({ type: 'add', item: testCard({ x: 19_000, y: 9_000 }) }, agentOf('lead'))
  await open(page, board)
  await button(page, 'Export').click()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    button(page, 'Download PNG').click(),
  ])
  const bytes = await readFile(await file.path())
  expect(bytes.readUInt32BE(16)).toBe(8_000)
  await expect(page.getByText(/so the picture is made smaller/)).toBeVisible()
})
