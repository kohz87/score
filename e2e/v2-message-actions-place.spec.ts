import { expect, test, type Page } from '@playwright/test'
import { actsOf, makeRoom, openBoldRoomById, streamOf } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-14: the actions of a message lie in the space under it. They covered its last line, or the next message's first.
test.use({ reducedMotion: 'reduce' })

const LONG = 'The feed keeps every event it was given, in the order they came. '.repeat(6).trim()
const at = (n: number) => new Date(Date.UTC(2026, 11, 23, 8, n)).toISOString()

/** A room whose messages are made up: one line and many, the person's and an agent's, in every order of two. */
async function openMade(page: Page) {
  await pair(page)
  const room = await makeRoom(page, 'place', ['lead', 'builder'])
  const authors = ['you', 'you', 'lead', 'you', 'lead', 'lead', 'builder', 'you', 'you', 'lead']
  const items = authors.map((author, n) => ({
    id: `place-${n}`,
    roomId: room.id,
    jobId: null,
    author: author === 'you' ? { kind: 'you' } : { kind: 'agent', agentId: author },
    parts: [{ kind: 'text', text: `${n}: ${n % 2 ? LONG : 'One line.'}` }],
    createdAt: at(n),
    ...{ streaming: false, to: [], refs: [] },
    ...(n === 1 ? { editedBy: 'place-3' } : {}),
  }))
  await page.route(
    (url) => url.pathname === `/api/rooms/${room.id}/messages`,
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), items } })
    },
  )
  await openBoldRoomById(page, room.id)
  await expect(streamOf(page).locator('[data-message-id="place-9"]')).toBeVisible()
  // The shared server's own cards come and go while this measures, and move what is under the pointer.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync('#bold-room-stream [data-protected] { display: none !important }')
    document.adoptedStyleSheets.push(sheet)
  })
  return authors.length
}

/** The words the open bar of message `n` lies on: every line of text drawn in the stream, outside the bar itself. */
const covered = (page: Page, n: number) =>
  streamOf(page).evaluate((stream, n) => {
    const bar = stream.querySelector(`[data-message-id="place-${n}"] .bold-acts`)!
    const box = bar.getBoundingClientRect()
    const hits: string[] = []
    const walk = document.createTreeWalker(stream, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const parent = node.parentElement!
      if (!node.textContent!.trim() || bar.contains(node)) continue
      // Clipped to one pixel (for screen readers), or not drawn.
      if (!parent.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
      if (parent.offsetWidth <= 1) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      for (const line of range.getClientRects())
        if (
          Math.min(line.right, box.right) - Math.max(line.left, box.left) > 0.5 &&
          Math.min(line.bottom, box.bottom) - Math.max(line.top, box.top) > 0.5
        )
          hits.push(node.textContent!.slice(0, 40))
    }
    return { hits, height: box.height, width: box.width }
  }, n)

const positions = (page: Page) =>
  streamOf(page)
    .locator('.bold-message')
    .evaluateAll((all) => all.map((one) => (one as HTMLElement).offsetTop))

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 1000, height: 800 },
  { width: 390, height: 844 },
])
  for (const scheme of ['dark', 'light'] as const)
    test.describe(`${width}px ${scheme}`, () => {
      test.use({ viewport: { width, height }, colorScheme: scheme })

      test('the actions cover no text, by pointer and by keyboard, and move nothing', async ({
        page,
      }) => {
        const count = await openMade(page)
        const before = await positions(page)
        for (let n = 0; n < count; n++) {
          const message = streamOf(page).locator(`[data-message-id="place-${n}"]`)
          await message.evaluate((one) => one.scrollIntoView({ block: 'center' }))
          await message.locator('.chat-text').hover({ position: { x: 5, y: 5 } })
          await expect(actsOf(message)).toBeVisible()
          const pointer = await covered(page, n)
          expect(pointer.hits, `message ${n}, pointer`).toEqual([])
          expect(pointer.height, `message ${n}`).toBeGreaterThanOrEqual(24)
          // The way from the message to its actions doesn't close them.
          const copy = actsOf(message).getByRole('button', { name: /^Copy/ })
          await copy.hover()
          await expect(copy).toBeVisible()
          expect(await positions(page), `message ${n}`).toEqual(before)
          await page.mouse.move(0, 0)
          // The next message's own time shows while it has the pointer: the actions of this one stay open by focus.
          await message.focus()
          const focused = actsOf(message).locator(':focus')
          // An edited message has a link of its own before the actions.
          for (let tab = 0; tab < 2 && (await focused.count()) === 0; tab++)
            await page.keyboard.press('Tab')
          await expect(focused).toHaveCount(1)
          if (n + 1 < count)
            await streamOf(page)
              .locator(`[data-message-id="place-${n + 1}"] .chat-text`)
              .hover()
          expect((await covered(page, n)).hits, `message ${n}, keyboard`).toEqual([])
          await page.evaluate(() => (document.activeElement as HTMLElement).blur())
        }
      })
    })

test.describe('by touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the actions are always there, big enough for a finger, and cover no text', async ({
    page,
  }) => {
    const count = await openMade(page)
    for (let n = 0; n < count; n++) {
      const acts = actsOf(streamOf(page).locator(`[data-message-id="place-${n}"]`))
      await expect(acts).toBeVisible()
      const { hits, height } = await covered(page, n)
      expect(hits, `message ${n}`).toEqual([])
      expect(height).toBeGreaterThanOrEqual(44)
    }
  })
})
