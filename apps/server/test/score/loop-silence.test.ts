import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { createProvider } from '../../src/runtimes/score/providers/create.ts'
import { LIMITS } from '../../src/runtimes/score/types.ts'
import { FakeClock, finish, muse, play, say, targets } from './loop-helpers.ts'
import { keysWith, KEY, rowOf } from './providers/shared.ts'

// RT-runtime.md 3.2: 270 s for the first event of a reply (120 s of it for the answer), 90 s of silence after it. Events, not
// bytes.

const failed = (code: string) => ({ status: 'failed', code, leftOutTurns: 0 })
const { answerMs, firstEventMs, silenceMs, retryWaitsMs } = LIMITS

test('a model that says nothing is given up after 270 s, once, and then the next one is asked', async () => {
  const silent: FakeStep[] = [{ hang: true }]
  const alone = await play([silent, [say('no')]])
  expect(alone.end).toEqual(failed('timeout'))
  // Its cost isn't known: it was at work.
  expect(alone.store.ends).toEqual(['failed:timeout'])
  expect(alone.clock.time).toBe(firstEventMs)
  for (const request of alone.fake.requests) expect(request.signal.aborted).toBe(true)

  const next = await play([silent, [say('fine'), finish()]], {
    spec: { targets: targets(null, null) },
  })
  expect(next.end?.status).toBe('completed')
  expect(next.fake.requests.map((request) => request.model)).toEqual(['m1', 'm2'])
})

test('a model that thinks for three minutes without a word is waited for', async () => {
  const { end, store } = await play([[{ wait: 180_000 }, say('fine'), finish()]])
  expect([end?.status, store.shown]).toEqual(['completed', 'fine'])
  // Node's own `fetch` ends a reply after 300 s without a byte, which would look like a broken line.
  expect(firstEventMs).toBeLessThan(300_000)
})

test('a provider that never answers is asked three times, as after any other fault of the line', async () => {
  const dead: FakeStep[] = [{ wait: answerMs }, { fail: 'timeout' }]
  const { end, store, clock } = await play([dead, dead, dead])
  expect(end).toEqual(failed('timeout'))
  expect(store.ends).toEqual(Array(3).fill('failed:timeout'))
  expect(clock.time).toBe(3 * answerMs + retryWaitsMs[0] + retryWaitsMs[1])
})

test('silence after some thinking isn’t paid for again either', async () => {
  const { end, store, clock } = await play([[muse('hm '), { hang: true }], [say('no')]])
  expect(end).toEqual(failed('timeout'))
  expect(store.count('stream')).toBe(1)
  expect(clock.time).toBe(silenceMs)
})

test('after text a silence of 90 s ends the turn, and nothing is asked again', async () => {
  const { end, store, clock } = await play([[say('half a '), { hang: true }], [say('no')]])
  expect(end).toEqual(failed('timeout'))
  expect(store.shown).toBe('half a ')
  expect(store.count('stream')).toBe(1)
  expect(clock.time).toBe(silenceMs)
})

test('any reply whose events come in time is read to its end, and no other is', async () => {
  const gap = fc.oneof(
    { weight: 5, arbitrary: fc.integer({ min: 1, max: silenceMs - 1 }) },
    { weight: 1, arbitrary: fc.integer({ min: silenceMs + 1, max: 2 * silenceMs }) },
  )
  const seen = new Set<boolean>()
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 0, max: firstEventMs + 20_000 }),
      fc.array(gap, { maxLength: 8 }),
      async (first, gaps) => {
        fc.pre(first !== firstEventMs)
        const script = [
          { wait: first },
          say('a'),
          ...gaps.flatMap((ms) => [{ wait: ms }, muse('hm ')]),
          finish(),
        ]
        const inTime = first < firstEventMs && gaps.every((ms) => ms < silenceMs)
        const { end } = await play([script])
        expect(end).toEqual(
          inTime ? { status: 'completed', code: null, leftOutTurns: 0 } : failed('timeout'),
        )
        seen.add(inTime)
      },
    ),
    { numRuns: 100 },
  )
  expect(seen.size).toBe(2)
})

test('bytes that only keep the connection alive are no sign of life (every real adapter)', async () => {
  for (const kind of ['openai-compatible', 'openai', 'anthropic', 'google'] as const) {
    const clock = new FakeClock()
    let calls = 0
    const fetch: typeof globalThis.fetch = async (_, init) => {
      calls++
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          await clock.sleep(10_000, init!.signal!)
          controller.enqueue(new TextEncoder().encode(': keep-alive\n\n'))
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
    }
    const { end, store } = await play([], {
      clock,
      provider: () => createProvider(rowOf(kind), { keys: keysWith(KEY), fetch }),
    })
    expect([kind, end]).toEqual([kind, failed('timeout')])
    expect(store.ends).toEqual(['failed:timeout'])
    expect(calls).toBe(1)
    expect(clock.time).toBe(firstEventMs)
  }
})
