import fc from 'fast-check'
import { expect, test } from 'vitest'
import { withKeyedLock } from '../src/keyed-lock.ts'

// PROPERTY-TESTED: random keys, delays and failures.
test('per key the work runs one at a time and in call order, even when some of it fails; other keys are not blocked by it', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.tuple(fc.constantFrom('a', 'b', 'c'), fc.integer({ min: 0, max: 3 }), fc.boolean()),
        { minLength: 1, maxLength: 15 },
      ),
      async (jobs) => {
        const active = new Map<string, number>()
        const order = new Map<string, number[]>()
        const results = await Promise.allSettled(
          jobs.map(([key, delay, fail], index) =>
            withKeyedLock(`k-${key}`, async () => {
              active.set(key, (active.get(key) ?? 0) + 1)
              expect(active.get(key)).toBe(1)
              order.set(key, [...(order.get(key) ?? []), index])
              await new Promise((resolve) => setTimeout(resolve, delay))
              active.set(key, active.get(key)! - 1)
              if (fail) throw new Error('boom')
              return index
            }),
          ),
        )
        for (const [key, ran] of order) {
          const expected = jobs.flatMap(([k], index) => (k === key ? [index] : []))
          expect(ran).toEqual(expected)
        }
        results.forEach((result, index) => {
          expect(result.status).toBe(jobs[index]![2] ? 'rejected' : 'fulfilled')
        })
      },
    ),
    { numRuns: 30 },
  )
})
