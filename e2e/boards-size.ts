import { expect, type Locator, type Page } from '@playwright/test'
import {
  agentOf,
  testCard,
  TestBoard,
  testImage,
} from '../apps/web/src/bold/boards/board-test-server.ts'
import { serveBoards } from './boards-app.ts'
import { pngOf } from './boards-windows.ts'
import { pair } from './pair.ts'

// For the tests of sizes on boards (RT.U2-10): a scripted board with one card of each kind, and its corners.

export const KINDS = ['sticky', 'box', 'frame', 'image'] as const
export type Kind = (typeof KINDS)[number]
export const NAME: Record<Kind, string> = {
  ...{ sticky: 'Draft notes', box: 'Push release', frame: 'This week', image: 'Floor plan' },
}
export const item = (page: Page, text: string) =>
  page.locator('[data-board-item]').filter({ hasText: text })
export const grip = (page: Page, side: string) => page.locator(`[data-board-grip="${side}"]`)
export const shot = async (page: Page, name: string) => {
  if (process.env.BOARD_SHOTS)
    await page.screenshot({ path: `${process.env.BOARD_SHOTS}/${name}.png` })
}
export const near = (seen: number, wanted: number) =>
  expect(Math.abs(seen - wanted)).toBeLessThan(1.1)

/** One card of each kind, far enough apart for a phone to see one alone. */
export function oneOfEach(): TestBoard {
  const board = new TestBoard('release-plan', 'Release 2.4 plan')
  const by = agentOf('designer')
  const at = (kind: Kind, x: number, y: number, w: number, h: number) =>
    ({ kind, x, y, w, h, text: NAME[kind] }) as const
  board.act({ type: 'add', item: testCard(at('sticky', 160, 120, 180, 80)) }, by)
  const box = testCard({ ...at('box', 560, 120, 180, 80), colour: '#7c6cf2' })
  board.act({ type: 'add', item: box }, by)
  board.act({ type: 'add', item: testCard(at('frame', 160, 380, 220, 160)) }, by)
  const { image } = testImage()
  board.act({ type: 'add', item: testImage({ ...at('image', 560, 380, 240, 135), image }) }, by)
  const [from, to] = [of(board, 'sticky').id, of(board, 'box').id]
  board.act({ type: 'connect', id: testCard().id, from, to })
  return board
}
export const of = (board: TestBoard, kind: Kind) =>
  [...board.copy.items.values()].find((one) => one.kind === kind)!
export const box = (board: TestBoard, kind: Kind) => {
  const { x, y, w, h } = of(board, kind)
  return { x, y, w, h }
}

export async function open(page: Page, board = oneOfEach()) {
  await pair(page)
  await page.route(/\/api\/media\//, (route) =>
    route.fulfill({ contentType: 'image/png', body: pngOf(1_600, 900, [70, 120, 200]) }),
  )
  const server = await serveBoards(page, [board])
  await page.goto('/b/boards')
  await expect(page.locator('[data-board-item]').first()).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { board, server }
}
export const middle = async (of: Locator) => {
  const { x, y, width, height } = (await of.boundingBox())!
  return { x: x + width / 2, y: y + height / 2 }
}
