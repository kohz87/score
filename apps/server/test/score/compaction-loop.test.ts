import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { MODEL_ERROR_CODES, type ModelRequest } from '../../src/runtimes/score/types.ts'
import { answers, hasSummary, isSummary, past, summaryOf } from './compaction-helpers.ts'
import { finish, MemoryStore, play, say, StoreBroke, targets } from './loop-helpers.ts'

const full: FakeStep[] = [{ fail: 'context_full' }]
/** One script for the summaries, and one for each request of the turn itself. */
const scripts =
  (summary: (request: ModelRequest) => readonly FakeStep[], ...own: (readonly FakeStep[])[]) =>
  (request: ModelRequest) =>
    isSummary(request) ? summary(request) : (own.shift() ?? answers('Fine.'))
const good = (request: ModelRequest) => answers(summaryOf(request))
const kinds = (requests: readonly ModelRequest[]) =>
  requests.map((r) => (isSummary(r) ? 'summary' : hasSummary(r) ? 'with' : 'without'))

test('a window of 8,000 tokens: one summary before the call, and the last two turns stay', async () => {
  const store = new MemoryStore({ entries: past(7, 3000) })
  const { end, fake } = await play(scripts(good), { store, spec: { targets: targets(8000) } })
  expect(end).toEqual({ status: 'completed', code: null, leftOutTurns: 0 })
  expect(kinds(fake.requests)).toEqual(['summary', 'with'])
  expect(fake.requests[1]!.messages).toHaveLength(5)
  const [stored] = store.log.flatMap((e) => (e.op === 'summary' ? [e.summary] : []))
  expect(stored).toMatchObject({ coversTo: 10, before: { messages: 14 }, after: { messages: 4 } })
  expect(stored!.after.tokens).toBeLessThan(stored!.before.tokens)
  expect(store.shown).toBe('Fine.')
})

test('a window that isn’t known: only after context_full, and twice in one turn makes one summary', async () => {
  const run = (count: number, ...own: FakeStep[][]) =>
    play(scripts(good, ...own), { store: new MemoryStore({ entries: past(count, 9000) }) })
  expect(kinds((await run(40)).fake.requests)).toEqual(['without'])
  const once = await run(40, full)
  expect(once.end).toEqual({ status: 'completed', code: null, leftOutTurns: 0 })
  expect(kinds(once.fake.requests)).toEqual([
    'without',
    'summary',
    'summary',
    'summary',
    'summary',
    'with',
  ])
  const twice = await run(40, full, full)
  // The second time as before: the older half of what is left goes, the summary stays.
  expect(twice.end).toEqual({ status: 'completed', code: null, leftOutTurns: 4 })
  expect(kinds(twice.fake.requests).slice(-2)).toEqual(['with', 'with'])
  expect(twice.store.count('summary')).toBe(1)
  const thrice = await run(40, full, full, full)
  expect(thrice.end).toMatchObject({ status: 'failed', code: 'context_full' })
  expect(thrice.store.count('summary')).toBe(1)
})

test('a summary that is longer than what it stands for isn’t stored', async () => {
  const store = new MemoryStore({ entries: past(8, 3000) })
  const long = () => answers('x'.repeat(20_000))
  const { end } = await play(scripts(long), { store, spec: { targets: targets(8000) } })
  expect(end).toEqual({ status: 'completed', code: null, leftOutTurns: 2 })
  expect(store.count('summary')).toBe(0)
})

test('an input that is too long by itself pays for no summary', async () => {
  const { end, fake } = await play(scripts(good), {
    store: new MemoryStore({ entries: past(8, 3000) }),
    spec: { targets: targets(8000), input: 'x'.repeat(24_100) },
  })
  expect(end).toMatchObject({ status: 'failed', code: 'context_full' })
  expect(fake.requests).toEqual([])
})

test('R4-3c: a summary that fails anywhere costs the turn nothing but its old turns, and Stop still stops', async () => {
  const seen = new Set<string>()
  const call = { callId: 'v', name: 'shell', args: {} }
  const wrong = fc.oneof(
    fc.constantFrom(...MODEL_ERROR_CODES).map((fail): FakeStep[] => [{ fail }]),
    fc.constantFrom(...MODEL_ERROR_CODES).map((fail): FakeStep[] => [say('The goal'), { fail }]),
    fc.constantFrom<FakeStep[]>(
      [finish()],
      [say(' '), finish()],
      [say('The goal'), finish('length')],
      [say('x'), finish('tool_calls', [call])],
      [say('x'), { cut: true }],
      [],
      [{ hang: true }],
    ),
  )
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.option(wrong), { minLength: 9, maxLength: 9 }),
      fc.constantFrom(8000, null),
      fc.integer({ min: 5, max: 30 }),
      fc.option(fc.nat(60), { freq: 3 }),
      fc.option(fc.nat(60), { freq: 3 }),
      fc.option(fc.nat(8), { freq: 3 }),
      async (tries, window, turns, stopAt, breakAt, capAt) => {
        const entries = past(turns, 6000)
        const stop = new AbortController()
        const store = new MemoryStore({
          entries,
          spends: capAt === null ? [] : [...Array<'ok'>(capAt).fill('ok'), 'over'],
          before: (n) => {
            if (n === stopAt) stop.abort()
            if (n === breakAt) throw new StoreBroke()
          },
        })
        const left = [...tries]
        const { end, error, fake, clock } = await play(
          scripts((request) => left.shift() ?? good(request), ...(window === null ? [full] : [])),
          { store, spec: { targets: targets(window), signal: stop.signal } },
        )
        const { log } = store
        if (breakAt !== null && store.calls > breakAt) {
          expect(error).toBeInstanceOf(StoreBroke)
          return
        }
        expect(error).toBeNull()
        // Each call has its row before it is sent, its spend was asked before that, and it is ended once (R4-3d).
        let asked = false
        let open: number | null = null
        for (const e of log) {
          if (e.op === 'spend') asked = true
          if (e.op === 'began') {
            expect([asked, open]).toEqual([true, null])
            open = e.n
            asked = false
          }
          if (e.op === 'stream') expect(open).not.toBeNull()
          if (e.op === 'commit' || e.op === 'end') {
            expect(e.n).toBe(open)
            open = null
          }
        }
        expect(open).toBeNull()
        const stored = store.count('summary')
        expect(stored).toBeLessThanOrEqual(1)
        expect(clock.step()).toBe(false)
        if (stored === 0) expect(store.entries).toEqual(entries)
        if (end!.status === 'cancelled') {
          expect(stop.signal.aborted).toBe(true)
          seen.add('stopped')
        } else if (end!.code === 'spend_cap') seen.add('cap')
        else {
          expect(end).toMatchObject({ status: 'completed', code: null })
          expect(store.shown).toBe('Fine.')
          const last = fake.requests.at(-1)!
          expect(hasSummary(last)).toBe(stored === 1)
          if (stored === 0 && window !== null && turns >= 4)
            expect(end!.leftOutTurns).toBeGreaterThan(0)
          seen.add(stored ? 'stored' : 'without')
        }
      },
    ),
    { numRuns: 300 },
  )
  expect([...seen].sort()).toEqual(['cap', 'stopped', 'stored', 'without'])
})
