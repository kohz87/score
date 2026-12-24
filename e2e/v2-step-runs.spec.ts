import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { makeDirectChat, makeRoom, streamOf } from './bold-chat-helpers.ts'
import { pair } from './pair.ts'

// RT.U1-37: an agent's thoughts and steps fold under one line. The chat is made up: a reply with a run of 60 steps between
// other messages, which the test lets grow and end as the server would tell of it.

const pictures = process.env.SCORE_UI_SHOTS

const step = (n: number, status = 'ok') => ({
  ...{ kind: 'tool', tool: ['read_file', 'bash', 'search_files', 'edit'][n % 4], status },
  // Every fifth is far longer than its line.
  args: `src/routes/list-${n}.ts${n % 5 === 1 ? ' pagination-cursor'.repeat(30) : ''}`,
  result: status === 'running' ? null : `line one of ${n}\nline two of ${n}`,
})
const work = (count: number) =>
  Array.from({ length: count }, (_, n) => [
    ...(n % 15 === 0
      ? [{ kind: 'thinking', text: `**Where the page ends, part ${n}**\n\nThe cursor is lost.` }]
      : []),
    step(n, n === 7 ? 'error' : 'ok'),
  ]).flat()
const words = (text: string) => ({ kind: 'text', text })
const answer = words('The list keeps its place now. All checks pass.')

type Parts = object[]

/** A chat with a few messages, the reply and `after` more; `tell` changes the reply the way the server does. */
async function openChat(
  page: Page,
  room: { id: string; url: string; jobId?: string },
  reply: { parts: Parts; streaming: boolean },
  after = 0,
) {
  const at = (n: number) => new Date(Date.UTC(2026, 11, 24, 8) + n * 60_000).toISOString()
  const message = (n: number, more: object) => ({
    ...{ id: `m${n}`, roomId: room.id, jobId: room.jobId ?? null, to: [], refs: [] },
    ...{ author: { kind: 'agent', agentId: 'builder' }, createdAt: at(n), streaming: false },
    ...more,
  })
  const said = (n: number) => message(n, { parts: [words(`Message ${n}. It has a few words.`)] })
  const items = () =>
    [
      ...Array.from({ length: 12 }, (_, n) => said(n)),
      message(12, { author: { kind: 'you' }, parts: [words('Fix the paging of the list')] }),
      message(13, { id: 'reply', ...reply, progressAt: new Date().toISOString() }),
      ...Array.from({ length: after }, (_, n) => said(14 + n)),
    ].reverse()
  await page.addInitScript(() => {
    const streams = new Set<EventSource>()
    const Native = window.EventSource
    window.EventSource = class extends Native {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init)
        streams.add(this)
      }
    }
    let seq = 2_000_000
    Object.assign(window, {
      tell(type: string, data: object) {
        seq += 1
        const event = { seq, ts: '2026-12-24T09:00:00.000Z', type, data }
        const init = { data: JSON.stringify(event), lastEventId: String(seq) }
        for (const one of streams) one.dispatchEvent(new MessageEvent(type, init))
      },
    })
  })
  await page.route(`**/api/rooms/${room.id}/messages?**`, (route) =>
    route.fulfill({
      json: { asOfSeq: 1_999_999, items: items(), nextCursor: null, jobId: room.jobId ?? null },
    }),
  )
  await page.goto(room.url)
  await expect(page.locator('#message-reply')).toBeVisible({ timeout: 30_000 })
  const tell = (type: string, data: object) =>
    page.evaluate(
      ([kind, what]) =>
        (window as unknown as { tell(kind: string, what: object): void }).tell(kind, what),
      [type, data] as const,
    )
  return {
    async write(parts: Parts) {
      reply.parts = parts
      await tell('message.updated', { roomId: room.id, messageId: 'reply', parts })
    },
    async end(parts: Parts) {
      Object.assign(reply, { parts, streaming: false })
      await tell('message.completed', { roomId: room.id, messageId: 'reply', parts })
    },
  }
}

const inRoom = async (page: Page) => {
  const { id } = await makeRoom(page, 'fold', ['lead', 'builder'])
  return { id, url: `/b?room=${id}` }
}

const parts = (page: Page) => {
  const reply = page.locator('#message-reply')
  return {
    head: reply.locator('.chat-step-head'),
    steps: reply.locator('.chat-run-body > details'),
    hide: reply.getByRole('button', { name: 'Hide steps' }),
  }
}
const topOf = async (page: Page, selector: string) =>
  (await page.locator(selector).first().boundingBox())!.y
const toEnd = (page: Page) =>
  streamOf(page).evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)
/** Neither the chat nor the run goes past its column. */
const fits = (page: Page) =>
  streamOf(page).evaluate((el) => {
    const run = el.querySelector('.chat-run')!
    const column = run.parentElement!.getBoundingClientRect()
    return el.scrollWidth <= el.clientWidth && run.getBoundingClientRect().right <= column.right + 1
  })
/** Two frames: what follows a change (follow-end.ts, the browser's own holding on) has happened then. */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60))),
      ),
  )

for (const width of [1440, 390])
  for (const scheme of ['dark', 'light'] as const)
    test.describe(`${width}px ${scheme}`, () => {
      test.use({
        ...{ viewport: { width, height: width === 390 ? 780 : 900 }, colorScheme: scheme },
        ...{ hasTouch: width === 390, isMobile: width === 390, serviceWorkers: 'block' },
      })
      const shot = async (page: Page, name: string) => {
        if (!pictures) return
        mkdirSync(pictures, { recursive: true })
        await page.screenshot({ path: join(pictures, `${name}-${width}-${scheme}.png`) })
      }

      test('a run of 60 steps: fold, open, a step, close from the middle, reload', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await pair(page)
        const room = await inRoom(page)
        await openChat(page, room, { parts: [...work(60), answer], streaming: false }, 14)
        const { head, steps, hide } = parts(page)
        const stream = streamOf(page)

        // Folded: one line, and the answer under it.
        await expect(head).toHaveAttribute('aria-expanded', 'false')
        await expect(head).toHaveText('builder done · 60+ steps · 1 failed')
        await expect(steps.first()).toBeHidden()
        await expect(page.locator('#message-reply').getByText('All checks pass.')).toBeVisible()
        await head.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await settled(page)
        expect((await head.boundingBox())!.height).toBeGreaterThanOrEqual(width === 390 ? 44 : 40)
        await shot(page, '1-folded')

        // Open, by keyboard: the line stays where it is and the steps come out under it.
        const before = await topOf(page, '#message-reply .chat-step-head')
        await head.focus()
        await page.keyboard.press('Enter')
        await expect(steps).toHaveCount(64)
        await expect(steps.nth(1)).toBeVisible()
        await settled(page)
        expect(Math.abs((await topOf(page, '#message-reply .chat-step-head')) - before)).toBeLessThan(2) // prettier-ignore
        await expect(steps.first()).toContainText('Where the page ends, part 0')
        await steps.nth(1).locator('summary').click()
        await expect(steps.nth(1).getByLabel('Result')).toContainText('line two of 0')
        await settled(page)
        expect(await fits(page)).toBe(true)
        await steps.nth(1).evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await settled(page)
        await shot(page, '3-open-with-a-step')

        // In the middle of the steps the line is at the top of the chat, over every step, and closes them from there.
        await steps.nth(30).evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await settled(page)
        const chatTop = (await stream.boundingBox())!.y
        const stuck = (await head.boundingBox())!
        expect(stuck.y - chatTop).toBeGreaterThan(-2)
        expect(stuck.y - chatTop).toBeLessThan(2)
        const onTop = await head.evaluate((el) => {
          const box = el.getBoundingClientRect()
          return [0.1, 0.5, 0.9].every((x) =>
            el.contains(document.elementFromPoint(box.x + box.width * x, box.y + box.height / 2)),
          )
        })
        expect(onTop).toBe(true)
        await shot(page, '4-in-the-middle')
        await head.click()
        await expect(steps.first()).toBeHidden()
        await settled(page)
        expect(Math.abs((await head.boundingBox())!.y - stuck.y)).toBeLessThan(2)
        await expect(page.locator('#message-reply').getByText('All checks pass.')).toBeInViewport()
        await shot(page, '5-closed-from-the-middle')

        // From under the last step: the line comes to where that was pressed, and what is below stays.
        await head.click()
        await hide.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await settled(page)
        const below = await topOf(page, '#message-m14')
        await hide.click()
        await expect(steps.first()).toBeHidden()
        await settled(page)
        await expect(head).toBeFocused()
        await expect(head).toBeInViewport()
        expect(Math.abs((await topOf(page, '#message-m14')) - below)).toBeLessThan(2)

        // Elsewhere and back in the same window: as it was left. After a reload everything is folded.
        await head.click()
        await page.evaluate(() => history.pushState({}, '', '/b/settings'))
        await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')))
        await expect(page.locator('#message-reply')).toHaveCount(0)
        await page.goBack()
        await expect(head).toHaveAttribute('aria-expanded', 'true', { timeout: 30_000 })
        await expect(steps.nth(1)).toHaveAttribute('open', '')
        await page.reload()
        await expect(head).toHaveAttribute('aria-expanded', 'false', { timeout: 30_000 })
      })

      test('while it goes on: up to three steps stand open, more fold, the choice and the end stay', async ({
        page,
      }) => {
        test.setTimeout(120_000)
        await pair(page)
        const running = (count: number) => [...work(count - 1), step(count - 1, 'running')]
        const chat = await openChat(page, await inRoom(page), {
          parts: running(2),
          streaming: true,
        })
        const { head, steps, hide } = parts(page)
        await expect(head).toHaveAttribute('aria-expanded', 'true')
        await expect.poll(() => toEnd(page)).toBeLessThan(2)
        await chat.write(running(12))
        await expect(head).toHaveAttribute('aria-expanded', 'false')
        await expect(head).toContainText('working · 12 steps · 1 failed')
        const now = head.locator('.chat-run-now')
        await expect(now).toContainText('Edit src/routes/list-11.ts pagination-cursor')
        expect(await now.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
        expect(await fits(page)).toBe(true)
        expect((await now.boundingBox())!.height).toBeLessThan(24)
        await expect.poll(() => toEnd(page)).toBeLessThan(2)
        await shot(page, '2-working-and-folded')

        // Opened at the end of the chat, its line stays put, and nothing that comes moves it or folds it.
        const before = (await head.boundingBox())!.y
        await head.click()
        await settled(page)
        expect(Math.abs((await head.boundingBox())!.y - before)).toBeLessThan(2)
        await chat.write(running(25))
        await expect(steps).toHaveCount(27)
        await settled(page)
        expect(Math.abs((await head.boundingBox())!.y - before)).toBeLessThan(2)
        await expect(head).toHaveAttribute('aria-expanded', 'true')

        // At the end again, the end is followed; closed there, it stays the end.
        await streamOf(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
        await settled(page)
        await chat.write(running(28))
        await expect.poll(() => toEnd(page)).toBeLessThan(2)
        // A step opened there keeps its place when more comes.
        const opened = steps.filter({ hasText: 'list-26.ts' })
        await opened.locator('summary').click()
        await expect(opened.getByLabel('Result')).toBeAttached()
        await settled(page)
        const place = (await opened.boundingBox())!.y
        await chat.write(running(34))
        await expect(steps).toHaveCount(37)
        await settled(page)
        expect(Math.abs((await opened.boundingBox())!.y - place)).toBeLessThan(2)
        await streamOf(page).evaluate((el) => el.scrollTo(0, el.scrollHeight))
        await settled(page)
        await chat.end([...work(34), answer])
        await expect(head).toHaveAttribute('aria-expanded', 'true')
        await expect.poll(() => toEnd(page)).toBeLessThan(2)
        await hide.click()
        await settled(page)
        expect(await toEnd(page)).toBeLessThan(2)
        await expect(head).toBeInViewport()
      })
    })

test('a direct chat folds the same, and the browser’s own search opens the run', async ({
  page,
}) => {
  await pair(page)
  const direct = await makeDirectChat(page, 'builder', 'Paging')
  const room = { id: direct.roomId, jobId: direct.id, url: `/b?with=builder&chat=${direct.id}` }
  await openChat(page, room, { parts: [...work(8), answer], streaming: false })
  const { head, steps } = parts(page)
  await expect(head).toHaveAttribute('aria-expanded', 'false')
  await expect(steps.first()).toBeHidden()
  // What the browser does when it finds words in there: it asks to show them.
  await page.locator('.chat-run-body').dispatchEvent('beforematch')
  await expect(head).toHaveAttribute('aria-expanded', 'true')
  await expect(steps.nth(4)).toBeVisible()
})
