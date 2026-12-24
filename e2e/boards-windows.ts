import { crc32, deflateSync } from 'node:zlib'
import { expect, type Browser, type Page } from '@playwright/test'
import { BoardSchema, type Board } from '../packages/contract/src/index.ts'
import { pair } from './pair.ts'

// Boards on the real server of fake mode, each looked at from windows of their own (v2-boards.spec.ts, v2-boards-images.spec.ts).

export const web = { 'x-score-client': 'web' }

export async function newBoard(page: Page, name: string): Promise<string> {
  const made = await page.request.post('/api/boards', { headers: web, data: { name } })
  expect(made.ok(), await made.text()).toBe(true)
  return ((await made.json()) as { id: string }).id
}
/** A window of its own on this board: another browser that is paired too. */
export async function windowOn(
  browser: Browser,
  baseURL: string,
  board: string,
  through?: string,
): Promise<Page> {
  const context = await browser.newContext({
    ...{ baseURL, viewport: { width: 1440, height: 900 } },
    ...(through ? { proxy: { server: through } } : {}),
  })
  const page = await context.newPage()
  await pair(page, 'score-agent')
  await page.goto(`/b/boards/${board}`)
  await expect(page.getByRole('group', { name: 'Tools' })).toBeVisible()
  await expect(page.locator('.board-canvas')).toBeVisible()
  return page
}
/** The bar of this window asks this agent. */
export async function askFor(page: Page, name: string) {
  await page.getByRole('button', { name: /^(Agent: .*Change|Choose an agent)$/ }).click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(page.getByRole('button', { name: `Ask ${name}`, exact: true })).toBeVisible()
}
export async function onServer(page: Page, id: string): Promise<Board> {
  return BoardSchema.parse(await (await page.request.get(`/api/boards/${id}`)).json())
}

/** A real PNG in one colour, with a second one in its lower right quarter. */
export function pngOf(w: number, h: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [long, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    long.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([long, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(w, 0)
  head.writeUInt32BE(h, 4)
  // 8 bits, red, green and blue.
  head.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc(h * (1 + w * 3))
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const other = x > w / 2 && y > h / 2
      rows.set(other ? [255 - r, 255 - g, 255 - b] : [r, g, b], y * (1 + w * 3) + 1 + x * 3)
    }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
