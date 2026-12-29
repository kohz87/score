import { act, cleanup, renderHook } from '@testing-library/react'
import fc from 'fast-check'
import { useCallback, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { moved } from './approval-queue.ts'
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

const WAIT = 500

/** The rule before LW-s-29: whatever it held back is held back still. */
function useOldRule(ids: readonly string[]) {
  const last = useRef<readonly string[] | null>(null)
  const since = useRef<number | null>(null)
  useLayoutEffect(() => {
    const before = last.current
    if (before === null && ids.length === 0) return
    last.current = ids
    if (before === null) return
    if (moved(before, ids) || (before.length === 0 && ids.length > 0))
      since.current = performance.now()
  })
  return useCallback(({ detail }: { detail: number }) => {
    if (since.current === null) return true
    const stood = performance.now() - since.current
    return stood >= WAIT && !(detail > 1 && stood < 2 * WAIT)
  }, [])
}

/** One place on the screen: what is there and since when, and when something last left it. */
interface Place {
  id: string | undefined
  came: number
  left: number
  /** Something else stood there less than the wait before this one came. */
  follows: boolean
}

test('over any coming, going and reordering: no press on what came where something stood a moment ago, none that the old rule held back, and all on what looks ready', () => {
  fc.assert(
    fc.property(fc.array(step, { minLength: 1, maxLength: 20 }), (steps) => {
      const { result, rerender, unmount } = renderHook(
        ({ ids }) => ({ ...useSettled(ids), old: useOldRule(ids) }),
        { initialProps: { ids: [] as string[] } },
      )
      const places: Place[] = Array.from({ length: 4 }, () => ({
        ...{ id: undefined, came: -Infinity, left: -Infinity, follows: false },
      }))
      for (const { ids, wait } of steps) {
        if (ids) {
          const now = performance.now()
          places.forEach((place, at) => {
            if (place.id === ids[at]) return
            if (place.id !== undefined) place.left = now
            Object.assign(place, { id: ids[at], came: now, follows: now - place.left < WAIT })
          })
          rerender({ ids })
        } else act(() => void vi.advanceTimersByTime(wait))
        const { settled, settling, old } = result.current
        const unseen = places.some(
          ({ id, came, follows }) => id !== undefined && follows && performance.now() - came < WAIT,
        )
        for (const detail of [1, 2]) {
          if (unseen || !old({ detail })) expect(settled({ detail })).toBe(false)
        }
        if (!settling) expect(settled({ detail: 1 })).toBe(true)
      }
      act(() => void vi.advanceTimersByTime(WAIT + 50))
      expect(result.current.settling).toBe(false)
      unmount()
    }),
    { numRuns: 1000 },
  )
})

test('the last row goes and another comes into its place: it waits, however late in the wait it comes', () => {
  for (const gap of [0, 100, 499]) {
    const { result, rerender, unmount } = renderHook(({ ids }) => useSettled(ids), {
      initialProps: { ids: ['a', 'b'] },
    })
    rerender({ ids: ['a'] })
    act(() => void vi.advanceTimersByTime(gap))
    rerender({ ids: ['a', 'c'] })
    act(() => void vi.advanceTimersByTime(WAIT - 1))
    expect(result.current.settling).toBe(true)
    expect(result.current.settled({ detail: 1 })).toBe(false)
    unmount()
  }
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
