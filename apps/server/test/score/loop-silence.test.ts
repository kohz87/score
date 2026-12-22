import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { createProvider } from '../../src/runtimes/score/providers/create.ts'
import { LIMITS } from '../../src/runtimes/score/types.ts'
import { FakeClock, finish, muse, play, say, targets } from './loop-helpers.ts'
import { keysWith, KEY, rowOf } from './providers/shared.ts'

// RT-runtime.md 3.2: 120 s for the first event of a reply, 90 s of silence after it. Events, not bytes.

const failed = (code: string) => ({ status: 'failed', code, leftOutTurns: 0 })
const { firstEventMs, silenceMs, retryWaitsMs } = LIMITS
/** Three silent calls and the waits between them. */
const THREE_SILENT = 3 * firstEventMs + retryWaitsMs[0] + retryWaitsMs[1]

test('a provider that says nothing is given up after 120 s, three times, and then the next model is asked', async () => {
  const silent: FakeStep[] = [{ hang: true }]
  const alone = await play([silent, silent, silent])
  expect(alone.end).toEqual(failed('timeout'))
  // Its cost isn't known: nobody can tell whether a reply had begun.
  expect(alone.store.ends).toEqual(Array(3).fill('failed:timeout'))
  expect(alone.clock.time).toBe(THREE_SILENT)
  for (const request of alone.fake.requests) expect(request.signal.aborted).toBe(true)

  const next = await play([silent, silent, silent, [say('fine'), finish()]], {
    spec: { targets: targets(null, null) },
  })
  expect(next.end?.status).toBe('completed')
  expect(next.fake.requests.map((request) => request.model)).toEqual(['m1', 'm1', 'm1', 'm2'])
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
    { weight: 1, arbitrary: fc.integer({ min: silenceMs + 1, max: 2 * firstEventMs }) },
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
        // The same silence again at each try, unless text was shown.
        const { end } = await play([script, script, script])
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
    expect(store.ends).toEqual(Array(3).fill('failed:timeout'))
    expect(calls).toBe(3)
    expect(clock.time).toBe(THREE_SILENT)
  }
})
