import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Message } from '@score/contract'
import { sortImportedMessages } from './outside-job.ts'

// 11.4d2 (2026-10-24): copied messages keep their original times, and the import index breaks a tie in number order
// (message 10 after message 2), whatever order the pages arrived in.
const at = (n: number) => new Date(Date.UTC(2026, 9, 24, 8, 0, n)).toISOString()
const message = (index: number, second: number): Message =>
  ({ id: `msg_imp_${index}`, createdAt: at(second) }) as unknown as Message

const batch = fc
  .uniqueArray(fc.integer({ min: 0, max: 400 }), { minLength: 1, maxLength: 40 })
  .chain((indexes) =>
    fc.tuple(
      ...indexes.map((index) => fc.integer({ min: 0, max: 3 }).map((s) => message(index, s))),
    ),
  )

test('the result is ordered by time, then by the import number as a number', () => {
  fc.assert(
    fc.property(batch, (messages) => {
      const sorted = sortImportedMessages(messages)
      expect(sorted).toHaveLength(messages.length)
      for (let i = 1; i < sorted.length; i += 1) {
        const [a, b] = [sorted[i - 1]!, sorted[i]!]
        expect(a.createdAt <= b.createdAt).toBe(true)
        if (a.createdAt === b.createdAt)
          expect(Number(a.id.split('_').pop())).toBeLessThan(Number(b.id.split('_').pop()))
      }
    }),
  )
})

test('pages that arrive in any order give the same conversation', () => {
  fc.assert(
    fc.property(batch, fc.integer(), (messages, seed) => {
      const shuffled = [...messages].sort(
        (a, b) =>
          ((a.id.length * 7919 + seed) % 13) - ((b.id.length * 7919 + seed) % 13) ||
          (a.id < b.id ? 1 : -1),
      )
      expect(sortImportedMessages(shuffled).map((m) => m.id)).toEqual(
        sortImportedMessages(messages).map((m) => m.id),
      )
    }),
  )
})

test('the input list is left as it was', () => {
  fc.assert(
    fc.property(batch, (messages) => {
      const before = messages.map((m) => m.id)
      sortImportedMessages(messages)
      expect(messages.map((m) => m.id)).toEqual(before)
    }),
  )
})
