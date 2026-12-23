import type { Message, StreamEvent } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { PAGE_HOLD, trimPage } from './page-bound.ts'
import { reduceMessages, type MessagePageData } from './queries.ts'

const message = (n: number, kind: 'you' | 'agent' = 'agent') =>
  ({
    // Ids that don't follow the time, and several messages of one moment.
    id: `m${(n * 7919) % 100_003}`,
    roomId: 'r',
    author: kind === 'you' ? { kind } : { kind, agentId: 'builder' },
    parts: [{ kind: 'text', text: `${n}` }],
    createdAt: new Date(Date.UTC(2026, 0, 1) + Math.floor(n / 3) * 1000).toISOString(),
  }) as unknown as Message
const created = (data: Message, seq: number) =>
  ({ seq, type: 'message.created', data }) as unknown as StreamEvent
const older = (a: Message, b: Message) =>
  a.createdAt === b.createdAt ? a.id < b.id : a.createdAt < b.createdAt

// NT-7. What the page lost can always be read again: it is before the page's cursor, or the page says newer ones wait.
test('the newest page stays bounded, and every message is in it, before its cursor, or behind “later”', () => {
  const step = fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 1, max: 400 }) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 200 }).map((keep) => ({ keep })) },
    { weight: 1, arbitrary: fc.constant('send' as const) },
  )
  fc.assert(
    fc.property(fc.array(step, { maxLength: 12 }), (steps) => {
      const server: Message[] = []
      let page: MessagePageData = { items: [], nextCursor: null, typing: {} }
      for (const one of steps) {
        if (typeof one === 'object') page = trimPage(page, one.keep)
        else if (one === 'send') {
          const mine = message(server.length, 'you')
          page = { ...page, items: [{ ...mine, id: 'pending-1' }, ...page.items] }
          const waited = page.later !== undefined
          server.push(mine)
          page = reduceMessages(page, created(mine, server.length), 'r', true)
          expect(page.items[0]).toBe(mine)
          expect(page.items.some((item) => item.id === 'pending-1')).toBe(false)
          if (waited) expect(page.sentLater).toBe(true)
        } else
          for (let i = 0; i < one; i++) {
            const next = message(server.length)
            server.push(next)
            page = reduceMessages(page, created(next, server.length), 'r', true)
          }
        // Only what the person sends may still come on top of a full page.
        expect(page.items.length).toBeLessThanOrEqual(PAGE_HOLD + steps.length)
        const held = new Set(page.items.map((item) => item.id))
        const at = server.find((item) => `id:${item.id}` === page.nextCursor)
        const newestHeld = page.items.filter((item) => item.author.kind === 'agent')[0]
        for (const item of server) {
          if (held.has(item.id) || (at && older(item, at))) continue
          expect(page.later).toBeDefined()
          if (newestHeld) expect(older(newestHeld, item)).toBe(true)
        }
      }
    }),
    { numRuns: 60 },
  )
})

test('a message still being sent is never dropped and never becomes the place to read on from', () => {
  const sending = { ...message(0, 'you'), id: 'pending-1' }
  const page = { items: [message(3), message(2), sending], nextCursor: null, typing: {} }
  const cut = trimPage(page, 1)
  expect(cut.items.map((item) => item.id)).toEqual([message(3).id, 'pending-1'])
  expect(cut.nextCursor).toBe(`id:${message(3).id}`)
})
