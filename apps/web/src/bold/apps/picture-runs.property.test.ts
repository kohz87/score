import fc from 'fast-check'
import { expect, test } from 'vitest'
import { pictureRuns } from './picture-runs.ts'

test('U3-9f: every hang empties the round and takes scripts from somebody, so it ends; one that starts is blamed alone', () => {
  const act = fc.record({
    do: fc.constantFrom('starts', 'started', 'hangs', 'late', 'stop', 'stopAll'),
    key: fc.constantFrom('a', 'b', 'c', 'd'),
  })
  fc.assert(
    fc.property(fc.array(act, { maxLength: 40 }), (acts) => {
      const runs = pictureRuns()
      let told = 0
      const end = runs.subscribe(() => told++)
      let starting: string | null = null
      for (const { do: what, key } of acts) {
        const before = runs.get()
        const heard = told
        if (what === 'starts' && !before.allStill && !before.still.has(key)) {
          runs.starts(key)
          starting = key
        } else if (what === 'started') {
          runs.started(key)
          if (starting === key) starting = null
        } else if (what === 'hangs') {
          runs.hangs(before.round)
          const now = runs.get()
          if (before.allStill) expect(now).toBe(before)
          else {
            expect(now.round).toBe(before.round + 1)
            expect([...now.still]).toEqual([...before.still, ...(starting ? [starting] : [])])
            expect(now.allStill).toBe(starting === null)
            starting = null
          }
        } else if (what === 'late') {
          // Of a round that is over already: every frame of it told the same.
          runs.hangs(before.round - 1)
          expect(runs.get()).toBe(before)
        } else if (what === 'stop') {
          runs.stop(key)
          expect(runs.get().still.has(key)).toBe(true)
          expect(runs.get().round).toBe(before.round)
        } else if (what === 'stopAll') runs.stopAll()
        // Whoever stands still never runs again, and each change is told.
        for (const one of before.still) expect(runs.get().still.has(one)).toBe(true)
        if (before.allStill) expect(runs.get().allStill).toBe(true)
        expect(told - heard).toBe(runs.get() === before ? 0 : 1)
      }
      end()
    }),
    { numRuns: 300 },
  )
})
