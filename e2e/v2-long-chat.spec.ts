import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat, makeRoom } from './bold-chat-helpers.ts'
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

const ROW = 'Messages are missing here. Load them.'
const chats = {
  'a room': async (page: Page) => {
    const { id } = await makeRoom(page, 'lost')
    return { id, address: `/b?room=${id}` }
  },
  'a one-to-one chat': async (page: Page) => {
    const chat = await makeDirectChat(page, 'builder', 'Lost')
    return { id: chat.roomId, address: `/b?with=builder&chat=${chat.id}` }
  },
}
const holes = (shown: number[]) => shown.filter((n, i) => i > 0 && n !== shown[i - 1]! + 1)

const soon = expect.configure({ timeout: 30_000 })

for (const [name, open] of Object.entries(chats))
  test(`U1-33: ${name} has no unmarked gap after a lost connection, and what is read doesn’t move`, async ({
    page,
  }) => {
    // Beside other browsers it takes seconds to draw a chat of 450 messages (0.4 s alone).
    test.setTimeout(120_000)
    await pair(page)
    const { id, address } = await open(page)
    const chat = await longChat(page, id, 1000)
    await page.goto(address)
    const stream = page.locator('#bold-room-stream')
    const shown = async () => (await chat.shown()).length
    await soon.poll(shown).toBe(50)
    for (const count of [100, 150]) {
      await page.getByRole('button', { name: 'Load earlier' }).click()
      await soon.poll(shown).toBe(count)
    }
    const line = page.locator(`#message-n${String(930).padStart(6, '0')}`)
    await line.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const y = async () => (await line.boundingBox())!.y
    const before = await y()

    // A few were missed: they are there, and nothing moved.
    await chat.lose(300)
    await soon.poll(async () => (await chat.shown()).at(-1)).toBe(1299)
    const now = await chat.shown()
    expect(now[0]).toBe(850)
    expect(holes(now)).toEqual([])
    expect(Math.abs((await y()) - before)).toBeLessThanOrEqual(2)

    // More than a page holds: the run goes on as far as it can, and says that newer ones wait.
    await chat.lose(3000)
    await soon(page.getByRole('button', { name: 'Show newer messages' })).toBeAttached()
    expect(holes(await chat.shown())).toEqual([])
    expect(Math.abs((await y()) - before)).toBeLessThanOrEqual(2)

    // The server no longer knows where the pages began: the newest stand alone, and a row says so in between.
    chat.forget()
    await chat.lose(120)
    const row = page.getByRole('button', { name: ROW })
    await soon(row).toBeAttached()
    await soon.poll(async () => (await chat.shown()).at(-1)).toBe(chat.total() - 1)
    const apart = await chat.shown()
    expect(holes(apart)).toEqual([chat.total() - 50])
    // It loads itself when it comes into view, under the message above it.
    const last = page.locator(
      `#message-n${String(apart[apart.indexOf(chat.total() - 50) - 1]!).padStart(6, '0')}`,
    )
    await last.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const stood = (await last.boundingBox())!.y
    await soon.poll(async () => (await chat.shown()).length).toBeGreaterThan(apart.length)
    await page.waitForTimeout(300)
    expect(Math.abs((await last.boundingBox())!.y - stood)).toBeLessThanOrEqual(2)
    await stream.evaluate((el) => void (el.scrollTop = el.scrollHeight))
    await soon.poll(async () => holes(await chat.shown())).toEqual([])
    expect((await chat.shown()).at(-1)).toBe(chat.total() - 1)
    await soon(row).toHaveCount(0)
  })
