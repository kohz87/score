import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createStreamClient } from './stream.ts'
import { clients, delta, hello, MockEventSource, setup } from './stream-helpers.ts'

// EG.8: the replay cursor and the reconnect timing of the stream client.
test('the resume cursor is the highest seq ever received, whatever order or repeats the frames came in (property-tested)', () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: 1, max: 500 }), { minLength: 1, maxLength: 30 }),
      (seqs) => {
        vi.useFakeTimers()
        MockEventSource.instances = []
        const { source } = setup()
        hello(source, 'epoch-a')
        for (const seq of seqs) delta(source, seq)
        source.error()
        vi.advanceTimersByTime(1000)
        expect(MockEventSource.instances.at(-1)!.url).toBe(
          `/api/stream?since=${Math.max(...seqs)}&epoch=epoch-a`,
        )
        clients.splice(0).forEach((client) => client.close())
        vi.useRealTimers()
      },
    ),
    { numRuns: 40 },
  )
})

test('a frame whose durable id differs from its seq is never delivered (exhaustive over ids 0..20 for seq 10)', () => {
  const { client, source } = setup()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const seen: number[] = []
  client.subscribe((event) => seen.push(event.seq))
  hello(source)
  for (let id = 0; id <= 20; id++)
    source.frame(
      {
        seq: 10,
        ts: '2026-01-01T00:00:00.000Z',
        type: 'message.delta',
        data: { messageId: 'm', roomId: 'r', append: 'x' },
      },
      'message.delta',
      String(id),
    )
  expect(seen).toEqual([10])
})

test('every subscriber gets each frame exactly once and none after unsubscribing', () => {
  const { client, source } = setup()
  const a: number[] = []
  const b: number[] = []
  client.subscribe((event) => a.push(event.seq))
  const stop = client.subscribe((event) => b.push(event.seq))
  hello(source)
  delta(source, 1)
  stop()
  delta(source, 2)
  expect(a).toEqual([1, 2])
  expect(b).toEqual([1])
})

test('the reconnect delay stays between 0.8x and 1.2x of a doubling backoff capped at 10 s, for any jitter source (property-tested)', () => {
  fc.assert(
    fc.property(
      fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 12, maxLength: 12 }),
      (jitters) => {
        const delays: number[] = []
        let step = 0
        const client = createStreamClient({
          EventSourceImpl: MockEventSource,
          random: () => jitters[step++ % jitters.length]!,
          setTimeout: ((_run: () => void, delay: number) => delays.push(delay)) as never,
        })
        for (let i = 0; i < 12; i++) MockEventSource.instances.at(-1)!.error()
        client.close()
        delays.forEach((delay, index) => {
          const base = Math.min(500 * 2 ** index, 10_000)
          expect(delay).toBeGreaterThanOrEqual(base * 0.8 - 1e-9)
          expect(delay).toBeLessThanOrEqual(base * 1.2 + 1e-9)
        })
      },
    ),
    { numRuns: 40 },
  )
})
