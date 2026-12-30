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
  ...{
    shapeless: 'unreadable',
    huge: 'too-large',
    countless: 'too-large',
    nested: 'too-large',
    late: 'late',
    missing: 'late',
    ends: 'gone',
  },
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
        if (HOPED[one] === 'late') await pass(LIMITS.requestMs)
        // After one that came too late, or the end, nothing more is asked.
        expect([one, await call]).toEqual([one, lost ? 'gone' : HOPED[one]])
        lost ||= HOPED[one] === 'late' || one === 'ends'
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

test('NEW DT-17: after an answer that is too late the line ends, with its reason, and whoever waits for a turn hears it at once', async () => {
  for (const plan of ['late', 'missing'] as const) {
    const driver = madeUpDriver([plan])
    const ends: string[] = []
    const line = createDriverLine(driver.socket, LIMITS, (why) => ends.push(why ?? 'broke'))
    const says = (n: number) => line.call('click', { n }, never).catch((error: unknown) => error)
    const calls = [says(1), says(2)]
    const settled = line.settled()
    await pass(LIMITS.requestMs)
    expect(await Promise.all(calls)).toMatchObject([{ why: 'late' }, { why: 'gone' }])
    await settled
    // What comes now is nobody's.
    await pass(LATE_MS)
    expect(await says(3)).toMatchObject({ why: 'gone' })
    expect(driver.asked).toHaveLength(1)
    expect(ends).toEqual([expect.stringContaining('didn’t answer in time')])
  }
})

test('NEW DT-17: a program without a window makes the driver wait 20 seconds; that is no hung desktop', async () => {
  const driver = madeUpDriver(['missing', 'missing'])
  const line = createDriverLine(driver.socket)
  const says = (tool: 'launch_app' | 'click') => line.call(tool, {}, never).then(({ text }) => text, (error: unknown) => error) // prettier-ignore
  const start = says('launch_app')
  await pass(21_000)
  driver.driver.write(
    `{"jsonrpc":"2.0","id":${driver.idOf()},"result":{"content":[{"type":"text","text":"started"}]}}\n`,
  )
  expect(await start).toBe('started')
  const click = says('click')
  await pass(12_000)
  expect(await click).toMatchObject({ why: 'late' })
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

test('NEW DT-5: an answer of millions of tiny entries is refused before it is read, and at once', async () => {
  vi.useRealTimers()
  const driver = madeUpDriver(['missing'])
  const line = createDriverLine(driver.socket)
  const call = line.call('get_desktop_state', {}, never).catch((error: unknown) => error)
  await vi.waitUntil(() => driver.asked.length === 1)
  const parse = vi.spyOn(JSON, 'parse')
  const id = driver.idOf()
  const many = '{},'.repeat(2_500_000)
  driver.driver.write(
    `{"jsonrpc":"2.0","id":${id},"result":{"content":[],"structuredContent":[${many}0]}}\n`,
  )
  expect(await call).toMatchObject({ why: 'too-large' })
  expect(parse).not.toHaveBeenCalled()
  parse.mockRestore()
  line.close()
})

test('NEW DT-5: only an answer with a picture may be long', async () => {
  vi.useRealTimers()
  const long = JSON.stringify([{ type: 'text', text: 'x'.repeat(2_000_000) }])
  for (const [tool, why] of [
    ['click', 'too-large'],
    ['get_desktop_state', undefined],
  ] as const) {
    const driver = madeUpDriver(['missing'])
    const line = createDriverLine(driver.socket)
    const call = line.call(tool, {}, never).catch((error: unknown) => error)
    await vi.waitUntil(() => driver.asked.length === 1)
    driver.driver.write(`{"jsonrpc":"2.0","id":${driver.idOf()},"result":{"content":${long}}}\n`)
    expect((await call) as { why?: string }).toHaveProperty(
      why ? 'why' : 'text',
      why ?? expect.any(String),
    )
    line.close()
  }
})

test.each([
  ['lines that nobody asked for', '{"jsonrpc":"2.0","method":"notifications/message"}\n'],
  ['lines that are none', 'x\n'],
  ['empty lines', '\n'.repeat(1000)],
  ['one line without an end', 'x'.repeat(1000)],
])('NEW DT-6: endless junk ends the line: %s', async (_what, junk) => {
  vi.useRealTimers()
  const driver = madeUpDriver(['missing'])
  const line = createDriverLine(driver.socket)
  const call = line.call('click', {}, never).catch((error: unknown) => error)
  let ended = false
  driver.socket.on('close', () => (ended = true))
  let bytes = 0
  const chunk = junk.repeat(Math.ceil(50_000 / junk.length))
  while (!ended && bytes < 40_000_000) {
    driver.driver.write(chunk)
    bytes += chunk.length
    await soon()
  }
  expect(bytes).toBeLessThan(40_000_000)
  expect(await call).toMatchObject({ why: 'gone' })
})

test('a little that nobody asked for between two answers changes nothing, however many answers there are', async () => {
  const driver = madeUpDriver(Array.from({ length: 300 }, () => 'noisy' as const))
  const line = createDriverLine(driver.socket, LIMITS)
  for (let n = 0; n < 300; n += 1)
    expect((await line.call('click', { n }, never)).text).toMatch(/^did click/)
  line.close()
})
