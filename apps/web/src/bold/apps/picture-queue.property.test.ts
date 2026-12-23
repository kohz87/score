import fc from 'fast-check'
import { expect, test } from 'vitest'
import { pictureQueue } from './picture-queue.ts'

test('never more than so many load at once, each starts once, and nobody waits for ever', () => {
  const steps = fc.array(fc.option(fc.nat(30), { nil: null }), { maxLength: 80 })
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 6 }), steps, (most, acts) => {
      const queue = pictureQueue(most)
      const all: { starts: number; back: () => void; over: boolean }[] = []
      const loading = () => all.filter((one) => one.starts > 0 && !one.over).length
      const check = () => {
        const waiting = all.filter((one) => one.starts === 0 && !one.over).length
        expect(loading()).toBeLessThanOrEqual(most)
        // A free place is never left while somebody waits.
        if (waiting > 0) expect(loading()).toBe(most)
      }
      for (const act of acts) {
        if (act === null || all.length === 0) {
          const one = { starts: 0, back: () => {}, over: false }
          all.push(one)
          one.back = queue.ask(() => one.starts++)
        } else {
          // Given back twice, or by one that never started: the place counts once.
          const one = all[act % all.length]!
          one.over = true
          one.back()
        }
        check()
      }
      for (const one of all) {
        one.over = true
        one.back()
        check()
      }
      expect(Math.max(0, ...all.map((one) => one.starts))).toBeLessThanOrEqual(1)
    }),
    { numRuns: 200 },
  )
})
