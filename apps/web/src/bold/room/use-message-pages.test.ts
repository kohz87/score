import type { Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { PageState } from './room-message-pages.tsx'
import { makeMessage } from './room-test-utils.tsx'
import { mergePages } from './use-message-pages.ts'

// The stream and the side panel read the same pages through one function, so they can't disagree on what the chat holds.
test('pages merge to each message once, the later page’s copy, oldest first, whatever the pages’ order', () => {
  const message = fc
    .record({
      id: fc.integer({ min: 0, max: 12 }),
      minute: fc.integer({ min: 0, max: 5 }),
      copy: fc.nat(),
    })
    .map(({ id, minute, copy }) =>
      makeMessage({
        id: `m-${id}`,
        createdAt: `2026-10-24T09:0${minute}:00.000Z`,
        parts: [{ kind: 'text', text: `${copy}` }],
      }),
    )
  fc.assert(
    fc.property(fc.array(fc.array(message, { maxLength: 8 }), { maxLength: 4 }), (pages) => {
      const states = pages.map(
        (items) => ({ data: { items }, status: 'success' }) as unknown as PageState,
      )
      const merged = mergePages([undefined, ...states])
      const last = new Map<string, Message>()
      for (const item of pages.flat()) last.set(item.id, item)
      expect(new Set(merged)).toEqual(new Set(last.values()))
      expect(merged).toHaveLength(last.size)
      for (let i = 1; i < merged.length; i++) {
        const [a, b] = [merged[i - 1]!, merged[i]!]
        expect(a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).toBeLessThan(0)
      }
    }),
  )
})
