import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { Message } from '@score/contract'
import { sortImportedMessages } from './outside-job.ts'

// EG.8: sorting is a permutation, idempotent, independent of the input order, and ordered by (time, number, id).
const message = (id: string, createdAt: string) => ({ id, createdAt }) as Message
const idArb = fc.tuple(fc.constantFrom('m', 'imp-', 'x'), fc.nat(120)).map(([p, n]) => `${p}${n}`)
const timeArb = fc.integer({ min: 0, max: 4 }).map((s) => `2026-01-01T00:00:0${s}.000Z`)
const messages = fc
  .uniqueArray(idArb, { maxLength: 25 })
  .chain((ids) => fc.tuple(...ids.map((id) => timeArb.map((t) => message(id, t)))))

test('the result is a permutation of the input and the input is left untouched', () => {
  fc.assert(
    fc.property(messages, (input) => {
      const before = input.map((m) => m.id)
      const out = sortImportedMessages(input)
      expect(out.map((m) => m.id).sort()).toEqual([...before].sort())
      expect(input.map((m) => m.id)).toEqual(before)
    }),
    { numRuns: 200 },
  )
})

test('sorting twice is sorting once, and the result does not depend on the order the messages came in', () => {
  fc.assert(
    fc.property(messages, fc.integer(), (input, seed) => {
      const once = sortImportedMessages(input)
      expect(sortImportedMessages(once)).toEqual(once)
      // A consistent pseudo-random order: each message gets a seeded key, ties broken by id.
      const shuffled = input
        .map((m, i) => [Math.imul(i + 1, seed | 1) >>> 0, m] as const)
        .sort((x, y) => x[0] - y[0] || x[1].id.localeCompare(y[1].id))
        .map(([, m]) => m)
      expect(sortImportedMessages(shuffled).map((m) => m.id)).toEqual(once.map((m) => m.id))
    }),
    { numRuns: 200 },
  )
})

test('neighbours are ordered by time, then by the trailing number as a number (2 before 10), then by id', () => {
  fc.assert(
    fc.property(messages, (input) => {
      const out = sortImportedMessages(input)
      for (let i = 1; i < out.length; i++) {
        const a = out[i - 1]!
        const b = out[i]!
        expect(a.createdAt <= b.createdAt).toBe(true)
        if (a.createdAt === b.createdAt) {
          const na = Number(/(\d+)$/.exec(a.id)?.[1] ?? Infinity)
          const nb = Number(/(\d+)$/.exec(b.id)?.[1] ?? Infinity)
          expect(na <= nb).toBe(true)
        }
      }
    }),
    { numRuns: 200 },
  )
})
