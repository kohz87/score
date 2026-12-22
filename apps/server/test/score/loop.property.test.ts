import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { LIMITS, MODEL_ERROR_CODES } from '../../src/runtimes/score/types.ts'
import {
  finish,
  MemoryStore,
  muse,
  play,
  say,
  StoreBroke,
  targets,
  type Logged,
} from './loop-helpers.ts'

const step = fc.oneof(
  fc.constantFrom('a', 'é😀', ' ', '').map(say),
  fc.constant(muse('hm')),
  fc.constantFrom(1, 1000, 31 * 60_000).map((wait): FakeStep => ({ wait })),
)
const last = fc.oneof(
  { weight: 3, arbitrary: fc.constant(finish()) },
  {
    weight: 1,
    arbitrary: fc.constantFrom('length', 'refused', 'tool_calls').map((r) => finish(r)),
  },
  {
    weight: 8,
    arbitrary: fc
      .record({
        fail: fc.constantFrom(...MODEL_ERROR_CODES),
        retryAfterMs: fc.constantFrom(0, 2000, 60_000, 60_001),
      })
      .map((fail): FakeStep => fail),
  },
  { weight: 1, arbitrary: fc.constantFrom<FakeStep>({ cut: true }, { hang: true }) },
)
/** Never silent for long and never done: only the 30 minutes end it. */
const endless = Array.from({ length: 21 }, (): FakeStep[] => [
  { event: { kind: 'thinking', text: 'hm ' } },
  { wait: LIMITS.silenceMs - 1 },
]).flat()
const ordinary = fc
  .tuple(
    fc.oneof(
      { weight: 3, arbitrary: fc.constant<FakeStep[]>([]) },
      { weight: 1, arbitrary: fc.array(step, { maxLength: 5 }) },
    ),
    // Nothing: the stream ends without a word.
    fc.option(last, { freq: 12 }),
  )
  .map(([steps, end]) => (end ? [...steps, end] : steps))
const script = fc.oneof(
  { weight: 40, arbitrary: ordinary },
  { weight: 1, arbitrary: fc.constant(endless) },
)

const moment = fc.option(fc.nat({ max: 25 }), { freq: 2 })

test('random scripts, failures, Stop and a broken store (13 #6, #7, #29, R2-4a)', async () => {
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        scripts: fc.array(script, { minLength: 13, maxLength: 13 }),
        models: fc.integer({ min: 1, max: 4 }),
        turns: fc.nat({ max: 3 }),
        stopAt: moment,
        breakAt: moment,
        capAt: fc.option(fc.nat({ max: 5 }), { freq: 2 }),
      }),
      async ({ scripts, models, turns, stopAt, breakAt, capAt }) => {
        const stop = new AbortController()
        const store = new MemoryStore({
          entries: Array.from({ length: turns }, (_, seq) => ({
            seq,
            turnId: `t${seq}`,
            role: 'user',
            text: 'old',
          })),
          spends: capAt === null ? [] : [...Array<'ok'>(capAt).fill('ok'), 'over'],
          before: (call) => {
            if (call === stopAt) stop.abort()
            if (call === breakAt) throw new StoreBroke()
          },
        })
        const { end, error, clock, fake } = await play(scripts, {
          store,
          spec: { signal: stop.signal, targets: targets(...Array<null>(models).fill(null)) },
        })
        const { log } = store
        const broke = breakAt !== null && store.calls > breakAt

        // It settles, and rejects only with the store's own error.
        expect(error instanceof StoreBroke).toBe(broke)
        expect(end === null).toBe(broke)

        let asked = false
        let open: number | null = null
        const closed = new Set<number>()
        let shown = ''
        for (const e of log) {
          if (e.op === 'spend') asked = true
          else if (e.op === 'begin') {
            expect(asked).toBe(true)
            expect(shown).toBe('')
            expect(open).toBeNull()
            asked = false
          } else if (e.op === 'began') open = e.n
          else if (e.op === 'stream') {
            expect(open).not.toBeNull()
            expect(streamsSince(log, e)).toBe(0)
          } else if (e.op === 'show') {
            expect(open).not.toBeNull()
            shown += e.text
          } else if (e.op === 'end' || e.op === 'commit') {
            expect(e.n).toBe(open)
            expect(closed.has(e.n)).toBe(false)
            closed.add(e.n)
            // A call that wasn't sent costs nothing; one that was sent and stopped may have cost something.
            if (e.op === 'end') {
              const sent = streamsSince(log, e) > 0
              seen.add(sent ? 'sent' : 'unsent')
              if (!sent) expect(e.outcome).toBe('rejected')
            }
            open = null
          }
        }
        if (!broke) {
          expect(open).toBeNull()
          expect(closed.size).toBe(store.count('begin'))
        }
        expect(store.count('commit')).toBeLessThanOrEqual(1)
        expect(store.count('history')).toBeLessThanOrEqual(1)
        expect(store.count('stream')).toBeLessThanOrEqual(13)
        for (const request of fake.requests) expect(request.signal.aborted).toBe(true)

        if (end) {
          seen.add(end.code ?? end.status)
          expect(end.code === null).toBe(end.status !== 'failed')
          if (end.status === 'cancelled') expect(stop.signal.aborted).toBe(true)
          if (end.status === 'completed') {
            expect(log.at(-1)).toMatchObject({ op: 'commit', text: shown })
            expect(shown.trim()).not.toBe('')
          }
        }

        // Nothing happens after the end, and no timer is left behind.
        const length = log.length
        expect(clock.step()).toBe(false)
        await new Promise(setImmediate)
        expect(log).toHaveLength(length)
      },
    ),
    { numRuns: 400 },
  )
  // The scripts do reach the different ends.
  for (const end of [
    ...['completed', 'cancelled', 'turn_timeout', 'spend_cap', 'context_full', 'output_limit'],
    ...['incomplete', 'refused', 'auth', 'rate_limit', 'timeout', 'sent', 'unsent'],
  ])
    expect(seen).toContain(end)
})

/** Streams between the row of this call and `at`: a row pays for one call only. */
function streamsSince(log: Logged[], at: Logged): number {
  const before = log.slice(0, log.indexOf(at))
  return before
    .slice(before.findLastIndex((e) => e.op === 'began'))
    .filter((e) => e.op === 'stream').length
}
