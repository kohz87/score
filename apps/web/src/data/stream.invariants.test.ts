import fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import { createStreamClient } from './stream.ts'
import { clients, delta, hello, MockEventSource, setup, system } from './stream-helpers.ts'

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

// DT-26: a browser keeps left pages for the way back, and with them their connections.
test('a page that was left holds no connection; back again it has exactly one and misses no event (property-tested)', () => {
  const step = fc.constantFrom('leaves', 'comes back', 'an event', 'hello', 'the line breaks', 'time passes') // prettier-ignore
  fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
      vi.useFakeTimers()
      MockEventSource.instances = []
      const { client } = setup()
      const got: number[] = []
      client.subscribe((event) => got.push(event.seq))
      const open = () => MockEventSource.instances.filter((one) => !one.closed)
      let away = false
      let head = 0
      /** Up to where each connection was sent: from its cursor on, or from the head at its hello. */
      const sent = new Map<MockEventSource, number>()
      let begun: number | null = null
      /** As the server does: hello, then all after the cursor. */
      const serve = (isNew = false) => {
        const [one] = open()
        if (!one || (!isNew && !sent.has(one))) return
        if (!sent.has(one)) {
          const since = new URL(one.url, 'http://score').searchParams.get('since')
          one.frame({ type: 'stream.hello', data: { epoch: 'one', headSeq: head, mode: 'fake', system } }, 'stream.hello') // prettier-ignore
          begun ??= head
          sent.set(one, since === null ? head : Number(since))
        }
        for (let seq = sent.get(one)! + 1; seq <= head; seq += 1) delta(one, seq)
        sent.set(one, head)
      }
      for (const now of steps) {
        if (now === 'leaves') {
          window.dispatchEvent(new Event('pagehide'))
          away = true
        } else if (now === 'comes back') {
          window.dispatchEvent(new Event('pageshow'))
          away = false
        } else if (now === 'an event') {
          head += 1
          serve()
        } else if (now === 'hello') serve(true)
        else if (now === 'the line breaks') open()[0]?.error()
        else vi.advanceTimersByTime(20_000)
        expect(open().length).toBeLessThanOrEqual(away ? 0 : 1)
      }
      window.dispatchEvent(new Event('pageshow'))
      vi.advanceTimersByTime(20_000)
      expect(open()).toHaveLength(1)
      serve(true)
      expect(got).toEqual(Array.from({ length: head - begun! }, (_, n) => begun! + n + 1))
      clients.splice(0).forEach((one) => one.close())
      window.dispatchEvent(new Event('pageshow'))
      expect(open()).toEqual([])
      vi.useRealTimers()
    }),
    { numRuns: 200 },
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
