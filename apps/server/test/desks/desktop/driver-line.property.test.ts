import fc from 'fast-check'
import { setImmediate as soon } from 'node:timers/promises'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createDriverLine } from '../../../src/desks/desktop/driver-line.ts'
import { DesktopError } from '../../../src/desks/desktop/types.ts'
import { LATE_MS, LIMITS, madeUpDriver, type Answers } from './made-up-driver.ts'

const never = new AbortController().signal

// Time passes only where a test says so.
beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
afterEach(() => void vi.useRealTimers())
/** What was written arrives and is answered; then this much time passes. */
async function pass(ms: number) {
  for (let n = 0; n < 20; n += 1) await soon()
  vi.advanceTimersByTime(ms)
  for (let n = 0; n < 20; n += 1) await soon()
}
const HOPED: Record<Answers, string> = {
  ...{ good: 'did', noisy: 'did', broken: 'did', refuses: 'refused', error: 'refused' },
  ...{ shapeless: 'unreadable', huge: 'too-large', late: 'late', missing: 'late', ends: 'gone' },
}

test('LD-1: whatever the driver says, each call gets its own answer or a plain “no”, and one is asked at a time', async () => {
  const plan = fc.constantFrom(...(Object.keys(HOPED) as Answers[]))
  await fc.assert(
    fc.asyncProperty(fc.array(plan, { minLength: 1, maxLength: 6 }), async (plans) => {
      const driver = madeUpDriver([...plans])
      const line = createDriverLine(driver.socket, LIMITS)
      let lost = false
      for (const [n, one] of plans.entries()) {
        const call = line.call('click', { n }, never).then(
          ({ text }) => text.split(' ')[0]!,
          (error: unknown) => (error instanceof DesktopError ? error.why : String(error)),
        )
        if (lost || HOPED[one] === 'late') await pass(LIMITS.requestMs)
        const said = await call
        // After one that never came nothing more is asked, and after the end nothing can be.
        if (lost) expect(['late', 'gone']).toContain(said)
        else expect([one, said]).toEqual([one, HOPED[one]])
        lost ||= one === 'missing' || one === 'ends'
        if (one === 'late') await pass(LATE_MS)
      }
      expect(driver.mostAtOnce()).toBeLessThanOrEqual(1)
      expect(driver.asked.map(({ args }) => args.n)).toEqual(driver.asked.map((_asked, n) => n))
      line.close()
      await expect(line.call('click', {}, never)).rejects.toMatchObject({ why: 'gone' })
    }),
    { numRuns: 60 },
  )
}, 60_000)

test('calls made together are asked one after the other', async () => {
  const driver = madeUpDriver()
  const line = createDriverLine(driver.socket, LIMITS)
  await Promise.all([1, 2, 3].map((n) => line.call('click', { n }, never)))
  expect(driver.asked.map(({ args }) => args.n)).toEqual([1, 2, 3])
  expect(driver.mostAtOnce()).toBe(1)
  line.close()
})

test('a late answer is never taken for the next one’s, and until it has come nothing else is asked', async () => {
  const driver = madeUpDriver(['late'])
  const line = createDriverLine(driver.socket, LIMITS)
  for (const n of [1, 2]) {
    const call = line.call('click', { n }, never).catch((error: unknown) => error)
    await pass(LIMITS.requestMs)
    expect(await call).toMatchObject({ why: 'late' })
  }
  expect(driver.asked).toHaveLength(1)
  await pass(LATE_MS)
  expect((await line.call('click', { n: 3 }, never)).text).toMatch(/^did click/)
  expect(driver.asked.map(({ args }) => args.n)).toEqual([1, 3])
  line.close()
})

test('stopped while it waits, it is never sent; stopped after that, its end is still waited for', async () => {
  const driver = madeUpDriver()
  driver.state.typingMs = 20
  const line = createDriverLine(driver.socket, LIMITS)
  const stop = new AbortController()
  const first = line.call('type_text', { text: 'a' }, stop.signal)
  const waits = line.call('click', {}, stop.signal).catch((error: unknown) => error)
  await pass(5)
  stop.abort()
  expect(await waits).toMatchObject({ why: 'stopped' })
  await pass(20)
  expect((await first).text).toMatch(/^did type_text/)
  expect(driver.asked.map(({ tool }) => tool)).toEqual(['type_text'])
  line.close()
})
