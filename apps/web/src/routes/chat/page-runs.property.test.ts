import fc from 'fast-check'
import { beforeEach, expect, test } from 'vitest'
import { pageRuns } from './page-runs.ts'

const MARK = 'score.page-starting'
beforeEach(() => localStorage.clear())

test('when a page hangs, the one that was starting is stopped, or all that ran when none was; no other is', () => {
  const key = fc.constantFrom('a', 'b', 'c', 'd')
  const step = fc.record({ what: fc.constantFrom('starts', 'started', 'gone', 'stop', 'hangs', 'late', 'again'), key }) // prettier-ignore
  fc.assert(
    fc.property(fc.array(step, { minLength: 10, maxLength: 40 }), (steps) => {
      localStorage.clear()
      const runs = pageRuns()
      let [starting, round] = [null as string | null, 0]
      const live = new Set<string>()
      const still = new Set<string>()
      for (const { what, key } of steps) {
        if (what === 'starts') {
          if (starting !== null || still.has(key)) continue
          runs.starts(key)
          starting = key
          live.add(key)
        } else if (what === 'started' || what === 'gone') {
          runs[what](key)
          if (starting === key) starting = null
          if (what === 'gone') live.delete(key)
        } else if (what === 'hangs') {
          runs.hangs(round)
          for (const one of starting === null ? live : [starting]) still.add(one)
          round++
        }
        // Of a round that is over nobody is told twice.
        else if (what === 'late') runs.hangs(round - 1)
        else {
          runs[what](key)
          if (what === 'stop') still.add(key)
          else still.delete(key)
        }
        expect([runs.get().round, [...runs.get().still].sort()]).toEqual([round, [...still].sort()])
        // In a tab that hangs now, this is what the next one finds.
        expect(localStorage.getItem(MARK)).toBe(starting)
      }
    }),
    { numRuns: 1000 },
  )
})

test('the page that was starting when a tab was lost stays away in the next one, once; leaving isn’t losing', () => {
  pageRuns().starts('a')
  const next = pageRuns()
  expect([...next.get().still]).toEqual(['a'])
  next.again('a')
  expect([...pageRuns().get().still]).toEqual([])
  next.starts('b')
  window.dispatchEvent(new Event('pagehide'))
  expect([...pageRuns().get().still]).toEqual([])
})
