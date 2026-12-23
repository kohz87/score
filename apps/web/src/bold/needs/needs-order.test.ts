import fc from 'fast-check'
import { expect, test } from 'vitest'
import { keptOrder, type Waiting } from './needs-order.ts'

// RT.U1-30: newest first; and while a person is at the list, nothing they have seen changes places.
const ids = fc.uniqueArray(fc.constantFrom(...'abcdefghij'), { maxLength: 10 })
const items = ids.chain((names) =>
  fc.tuple(
    ...names.map((id) =>
      fc.record<Waiting>({
        id: fc.constant(id),
        at: fc.constantFrom('', '2026-12-23T08:00:00Z', '2026-12-23T09:00:00Z', '2026-12-24'),
        last: fc.boolean(),
      }),
    ),
  ),
) as fc.Arbitrary<Waiting[]>

test('every waiting thing stands in the list exactly once, held or not', () => {
  fc.assert(
    fc.property(ids, items, fc.boolean(), (before, now, hold) => {
      const order = keptOrder(before, now, hold)
      expect([...order].sort()).toEqual(now.map((item) => item.id).sort())
    }),
  )
})

test('not held: newest first, notices after what asks', () => {
  fc.assert(
    fc.property(ids, items, (before, now) => {
      const order = keptOrder(before, now, false).map((id) => now.find((item) => item.id === id)!)
      for (const [index, item] of order.slice(1).entries()) {
        const above = order[index]!
        expect(Number(above.last)).toBeLessThanOrEqual(Number(item.last))
        if (above.last === item.last) expect(above.at >= item.at).toBe(true)
      }
    }),
  )
})

test('held: what was seen keeps its order, and everything new comes after it', () => {
  fc.assert(
    fc.property(ids, items, (before, now) => {
      const order = keptOrder(before, now, true)
      const seen = before.filter((id) => now.some((item) => item.id === id))
      expect(order.slice(0, seen.length)).toEqual(seen)
    }),
  )
})
