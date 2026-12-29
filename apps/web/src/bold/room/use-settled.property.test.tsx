import { act, cleanup, renderHook } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { useSettled } from './use-settled.ts'

// NEW LW-s-29: a button that looks ready answers. What a card shows and whether a press on it counts have one clock.

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const drawn = fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd'), { maxLength: 4 })
const step = fc.oneof(
  drawn.map((ids) => ({ ids, wait: 0 })),
  fc.integer({ min: 1, max: 700 }).map((wait) => ({ ids: null, wait })),
)

test('a press on what looks ready counts, whatever came and went before; what took a place never counts at once', () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 14 }), (steps) => {
      const { result, rerender, unmount } = renderHook(({ ids }) => useSettled(ids), {
        initialProps: { ids: [] as string[] },
      })
      let before: string[] | null = null
      for (const { ids, wait } of steps) {
        if (ids) {
          rerender({ ids })
          const came =
            before !== null &&
            (before.length === 0
              ? ids.length > 0
              : before.some((id, at) => ids[at] !== undefined && ids[at] !== id))
          if (came) {
            expect(result.current.settling).toBe(true)
            expect(result.current.settled({ detail: 1 })).toBe(false)
          }
          if (before !== null || ids.length > 0) before = ids
        } else act(() => void vi.advanceTimersByTime(wait))
        if (!result.current.settling) expect(result.current.settled({ detail: 1 })).toBe(true)
      }
      act(() => void vi.advanceTimersByTime(550))
      expect(result.current.settling).toBe(false)
      unmount()
    }),
  )
})

test('the one request whose answer didn’t arrive shows that it waits a moment when it comes back', () => {
  const { result, rerender } = renderHook(({ ids }) => useSettled(ids), {
    initialProps: { ids: ['a'] },
  })
  expect(result.current.settling).toBe(false)
  expect(result.current.settled({ detail: 1 })).toBe(true)
  rerender({ ids: [] })
  rerender({ ids: ['a'] })
  expect(result.current.settling).toBe(true)
  expect(result.current.settled({ detail: 1 })).toBe(false)
})
