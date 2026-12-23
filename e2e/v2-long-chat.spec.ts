import { expect, test } from '@playwright/test'
import { makeRoom } from './bold-chat-helpers.ts'
import { longChat } from './long-chat-helpers.ts'
import { pair } from './pair.ts'

// NT-7: a chat that stays open holds a bounded number of messages, and nobody loses their place for it.

test.use({
  reducedMotion: 'reduce',
  serviceWorkers: 'block',
  viewport: { width: 1200, height: 700 },
})

test('NT-7: at its end a chat gives its oldest messages back; scrolling up reads them again, under the same line', async ({
  page,
}) => {
  await pair(page)
  const { id } = await makeRoom(page, 'long')
  const chat = await longChat(page, id, 1000)
  await page.goto(`/b?room=${id}`)
  const stream = page.locator('#bold-room-stream')
  await expect.poll(async () => (await chat.shown()).length, { timeout: 30_000 }).toBe(50)
  for (let i = 0; i < 4; i++) await chat.arrive(50)
  await expect.poll(async () => (await chat.shown()).length).toBe(100)
  expect((await chat.shown()).at(-1)).toBe(1199)
  const distance = () => stream.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
  await expect.poll(distance).toBeLessThanOrEqual(1)

  // Up by the wheel to near the top: the page before comes by itself, and what was read stays where it was.
  await stream.hover()
  const first = (await chat.shown())[0]!
  await stream.evaluate((el) => void (el.scrollTop = 200))
  const line = page.locator(`#message-n${String(first).padStart(6, '0')}`)
  const before = (await line.boundingBox())!.y
  await expect.poll(async () => (await chat.shown())[0]).toBe(first - 50)
  await page.waitForTimeout(300)
  expect(Math.abs((await line.boundingBox())!.y - before)).toBeLessThanOrEqual(2)
  // At the very top too, where the browser holds nothing by itself.
  await stream.evaluate((el) => void (el.scrollTop = 0))
  const top = page.locator(`#message-n${String(first - 50).padStart(6, '0')}`)
  const was = (await top.boundingBox())!.y
  await expect.poll(async () => (await chat.shown())[0]).toBe(first - 100)
  await page.waitForTimeout(300)
  expect(Math.abs((await top.boundingBox())!.y - was)).toBeLessThanOrEqual(2)

  // While the reader is up, nothing leaves and nothing moves, and a full page takes no more.
  const now = (await top.boundingBox())!.y
  for (let i = 0; i < 6; i++) await chat.arrive(100)
  await expect(page.getByRole('button', { name: 'Show newer messages' })).toBeAttached()
  const held = await chat.shown()
  expect(held[0]).toBe(first - 100)
  expect(held.length).toBeLessThanOrEqual(600)
  expect(Math.abs((await top.boundingBox())!.y - now)).toBeLessThanOrEqual(2)
  await stream.evaluate((el) => void (el.scrollTop = el.scrollHeight))
  await expect.poll(async () => (await chat.shown()).at(-1)).toBe(chat.total() - 1)
  await expect.poll(async () => (await chat.shown()).length).toBeLessThanOrEqual(100)
  await expect.poll(distance).toBeLessThanOrEqual(1)
})
