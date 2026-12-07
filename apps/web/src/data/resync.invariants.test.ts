import fc from 'fast-check'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { StreamEvent } from '@score/contract'
import { createQueryClient } from './query-client.ts'
import {
  createStreamQueryRegistry,
  defineStreamQuery,
  immediateFrameScheduler,
  type StreamQueryRegistry,
} from './resync.ts'
import type { StreamControl, StreamSource } from './stream.ts'

// EG.8: what the stream-query registry assumes about the events it folds into a cached snapshot.
// The reducer appends "<seq>," so the cached text says exactly which events were applied, and in what order.
const event = (seq: number): StreamEvent => ({
  seq,
  ts: '2026-01-01T00:00:00.000Z',
  type: 'message.delta',
  data: { messageId: 'message', roomId: 'room', append: `${seq},` },
})
const fold = (seqs: number[]) => seqs.map((seq) => `${seq},`).join('')

function fakeStream() {
  const listeners = new Set<(event: StreamEvent) => void>()
  const controls = new Set<(control: StreamControl) => void>()
  const source: StreamSource = {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onControl: (listener) => {
      controls.add(listener)
      return () => controls.delete(listener)
    },
  }
  return { source, emit: (e: StreamEvent) => listeners.forEach((listener) => listener(e)) }
}

const registries: StreamQueryRegistry[] = []
afterEach(() => registries.splice(0).forEach((registry) => registry.dispose()))

/** A settled query whose snapshot is `asOfSeq` events (1..asOfSeq) deep. */
async function settled(asOfSeq: number, held = false) {
  const stream = fakeStream()
  const registry = createStreamQueryRegistry(
    createQueryClient(),
    stream.source,
    immediateFrameScheduler,
  )
  registries.push(registry)
  const request = Promise.withResolvers<{ asOfSeq: number; data: string }>()
  const def = defineStreamQuery<string>({
    key: ['invariants', String(Math.random())],
    fetch: () =>
      held ? request.promise : Promise.resolve({ asOfSeq, data: fold(range(asOfSeq)) }),
    types: ['message.delta'],
    reduce: (data, e) => (e.type === 'message.delta' ? data + e.data.append : data),
  })
  const handle = registry.register(def)
  handle.subscribe(() => {})
  if (!held) await vi.waitFor(() => expect(handle.getSnapshot().status).toBe('success'))
  return {
    stream,
    handle,
    release: async () => {
      request.resolve({ asOfSeq, data: fold(range(asOfSeq)) })
      await vi.waitFor(() => expect(handle.getSnapshot().status).toBe('success'))
    },
  }
}
const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

describe('applying events to a settled cache', () => {
  test('applying the same event twice changes nothing (property-tested: duplicates anywhere after the first copy)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 1, max: 12 }),
        fc.array(fc.nat(), { maxLength: 15 }),
        async (base, count, repeats) => {
          const { stream, handle } = await settled(base)
          for (let seq = base + 1; seq <= base + count; seq++) {
            stream.emit(event(seq))
            // Re-deliver an already delivered event (or one the snapshot already holds).
            const again = repeats[seq % Math.max(repeats.length, 1)]
            if (again !== undefined) stream.emit(event(1 + (again % (seq + 0))))
          }
          expect(handle.getSnapshot().data).toBe(fold(range(base + count)))
          expect(handle.getSnapshot().asOfSeq).toBe(base + count)
        },
      ),
      { numRuns: 40 },
    )
  })

  test('an event at or below the snapshot seq is ignored (exhaustive: every seq 1..12 against every snapshot 0..12)', async () => {
    for (let base = 0; base <= 12; base++) {
      const { stream, handle } = await settled(base)
      for (let seq = 1; seq <= 12; seq++) stream.emit(event(seq))
      expect(handle.getSnapshot().data, `base ${base}`).toBe(fold(range(12)))
    }
  })

  test('asOfSeq only grows while events arrive in order', async () => {
    const { stream, handle } = await settled(3)
    let last = handle.getSnapshot().asOfSeq!
    for (const seq of [4, 4, 5, 3, 6, 6, 9, 10]) {
      stream.emit(event(seq))
      const now = handle.getSnapshot().asOfSeq!
      expect(now).toBeGreaterThanOrEqual(last)
      last = now
    }
  })

  test('COUNTEREXAMPLE (OPEN): a lower seq arriving after a higher one is dropped for good (5 then 4)', async () => {
    const { stream, handle } = await settled(3)
    stream.emit(event(5))
    stream.emit(event(4))
    // The registry assumes the server delivers in seq order; with 5 then 4 the cache lacks event 4.
    expect(handle.getSnapshot().data).toBe(fold([1, 2, 3, 5]))
  })
})

describe('events that arrive while the snapshot is still in flight', () => {
  test('any arrival order of the buffered events folds to the same cache (property-tested)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 6 }),
        fc.shuffledSubarray(range(14), { minLength: 0, maxLength: 14 }),
        async (base, order) => {
          const { stream, handle, release } = await settled(base, true)
          order.forEach((seq) => stream.emit(event(seq)))
          await release()
          const expected = range(14).filter((seq) => order.includes(seq) && seq > base)
          expect(handle.getSnapshot().data).toBe(fold([...range(base), ...expected]))
        },
      ),
      { numRuns: 40 },
    )
  })

  test('a resumed stream reaches the same state: snapshot at k plus replayed events 1..n equals the fold of 1..n (exhaustive k, n ≤ 8)', async () => {
    for (let n = 0; n <= 8; n++)
      for (let k = 0; k <= n; k++) {
        const { stream, handle, release } = await settled(k, true)
        range(n).forEach((seq) => stream.emit(event(seq)))
        await release()
        expect(handle.getSnapshot().data, `k=${k} n=${n}`).toBe(fold(range(n)))
        expect(handle.getSnapshot().asOfSeq).toBe(Math.max(k, n))
      }
  })

  test('an event type outside the definition never reaches the reducer', async () => {
    const { stream, handle } = await settled(2)
    stream.emit({ ...event(3), type: 'task.upserted' } as unknown as StreamEvent)
    expect(handle.getSnapshot().data).toBe(fold([1, 2]))
  })
})
