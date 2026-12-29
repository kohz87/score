import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { sharedReading } from '../../src/http/shared-reading.ts'

// Invariant LW-u6: however many pages ask for Home and however often, it is read at most once a second, and no answer misses what had
// happened when it was asked for.

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('any pages and events: at most one reading a second, each answer as new as its question', async () => {
  const step = fc.record({
    after: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1_500 })),
    kind: fc.constantFrom('ask', 'ask', 'event', 'fails'),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 40 }), async (steps) => {
      let [head, fails] = [0, false]
      const at: number[] = []
      const get = sharedReading(
        () => {
          at.push(performance.now())
          if (fails) {
            fails = false
            throw new Error('It broke')
          }
          return { head }
        },
        () => head,
      )
      const answers: Promise<void>[] = []
      for (const { after, kind } of steps) {
        await vi.advanceTimersByTimeAsync(after)
        if (kind === 'event') head++
        else if (kind === 'fails') fails = true
        else {
          const [asked, when] = [head, performance.now()]
          answers.push(
            get().then(
              (one) => {
                expect(one.head).toBeGreaterThanOrEqual(asked)
                expect(performance.now() - when).toBeLessThanOrEqual(1_000)
              },
              // One reading that broke is told, and doesn't stand in the way of the next.
              (error: Error) => expect(error.message).toBe('It broke'),
            ),
          )
        }
      }
      await vi.advanceTimersByTimeAsync(2_000)
      await Promise.all(answers)
      at.forEach((one, i) => expect(one - (at[i - 1] ?? -Infinity)).toBeGreaterThanOrEqual(1_000))
    }),
    { numRuns: 200 },
  )
})

test('twenty pages after five events in a row: two readings', async () => {
  let [head, reads] = [0, 0]
  const get = sharedReading(() => ++reads, () => head) // prettier-ignore
  await get()
  const answers = Array.from({ length: 100 }, (_, n) => {
    if (n % 20 === 0) head++
    return get()
  })
  await vi.advanceTimersByTimeAsync(1_000)
  expect(new Set(await Promise.all(answers))).toEqual(new Set([2]))
  // Nothing happened since: the same answer, at once.
  expect(await get()).toBe(2)
})
