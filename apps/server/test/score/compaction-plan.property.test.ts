import fc from 'fast-check'
import { expect, test } from 'vitest'
import { compactSession, MISSING } from '../../src/runtimes/score/compact.ts'
import { coversTo, keptTokens, summaryEntry } from '../../src/runtimes/score/compaction-plan.ts'
import {
  entryBytes,
  estimateTokens,
  fitHistory,
  needsCompaction,
} from '../../src/runtimes/score/context.ts'
import {
  FakeProvider,
  type FakeScripts,
  type FakeStep,
} from '../../src/runtimes/score/fake-provider.ts'
import type { Entry, ModelRequest } from '../../src/runtimes/score/types.ts'
import { answers, past, summaryOf, textOf } from './compaction-helpers.ts'
import { FakeClock, finish, MemoryStore, say, targets } from './loop-helpers.ts'

const tokensOf = (entry: Entry) => estimateTokens(entryBytes(entry))
const sum = (entries: readonly Entry[]) => entries.reduce((all, e) => all + tokensOf(e), 0)

/** Turns with tools or without, and perhaps a summary before them. */
const session = fc
  .record({
    earlier: fc.option(fc.integer({ min: 1, max: 9000 })),
    turns: fc.array(fc.record({ asked: fc.nat(3000), tools: fc.nat(3), size: fc.nat(9000) }), {
      maxLength: 9,
    }),
  })
  .map(({ earlier, turns }) => {
    const entries: Entry[] = []
    let seq = 10
    const add = (entry: Omit<Entry, 'seq'>) => entries.push({ seq: (seq += 1), ...entry })
    for (const [t, { asked, tools, size }] of turns.entries()) {
      const turnId = `t${t}`
      add({ turnId, role: 'user', text: `ask${t} `.padEnd(asked, '\n# Persona ') })
      for (let i = 0; i < tools; i += 1) {
        const call = { callId: `v${i}`, name: 'read_file', args: { path: `file-${t}-${i}` } }
        add({ turnId, role: 'assistant', text: '', calls: [{ ...call, started: true }] })
        const result = { callId: `v${i}`, ok: true, text: `result-${t}-${i} `.padEnd(size, '😀\n') }
        add({ turnId, role: 'tool', text: '', results: [result] })
      }
      add({ turnId, role: 'assistant', text: `answer${t} `.padEnd(size, 'é\r\n') })
    }
    if (earlier !== null) entries.unshift(summaryEntry(9999, 'before '.padEnd(earlier, 'y'), 4))
    return entries
  })

test('the cut lies between two turns, and keeps enough but no more than it must (13 #22)', () => {
  const seen = { cut: 0, none: 0 }
  fc.assert(
    fc.property(
      session,
      fc.record({ turns: fc.integer({ min: 1, max: 4 }), tokens: fc.nat(6000) }),
      (entries, keep) => {
        const point = coversTo({ entries, tokensOf }, keep)
        const said = entries.filter((e) => e.standsFor === undefined)
        const ids = [...new Set(said.map((e) => e.turnId))]
        const enough = (kept: readonly Entry[]) =>
          new Set(kept.map((e) => e.turnId)).size >= keep.turns && sum(kept) >= keep.tokens
        const covered = said.filter((e) => e.seq <= (point ?? 0))
        if (point === null) {
          seen.none += 1
          // Whatever could be covered is too little, or it is needed.
          for (const [i] of ids.entries()) {
            const kept = said.filter((e) => ids.indexOf(e.turnId) > i)
            const rest = said.filter((e) => !kept.includes(e))
            expect(enough(kept) && sum(rest) >= 2000).toBe(false)
          }
          return
        }
        seen.cut += 1
        const kept = said.filter((e) => e.seq > point)
        expect(enough(kept)).toBe(true)
        expect(sum(covered)).toBeGreaterThanOrEqual(2000)
        const split = ids.filter(
          (id) => new Set(said.filter((e) => e.turnId === id).map((e) => e.seq <= point)).size > 1,
        )
        expect(split).toEqual([])
        // One turn less isn't enough any more.
        expect(enough(kept.filter((e) => e.turnId !== kept[0]?.turnId))).toBe(false)
      },
    ),
    { numRuns: 300 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(30)
  expect([null, 200_000, 80_000, 8000].map(keptTokens)).toEqual([20_000, 20_000, 20_000, 2000])
})

/** Asks for a summary of all but the last turn. */
async function compact(
  entries: Entry[],
  window: number | null,
  scripts: FakeScripts = (request) => answers(summaryOf(request)),
) {
  const provider = new FakeProvider(scripts)
  const store = new MemoryStore()
  const last = entries.at(-1)?.turnId
  const point = entries.findLast((e) => e.turnId !== last && e.standsFor === undefined)?.seq ?? 0
  const made = await compactSession(
    {
      ...{ entries, coversTo: point, target: targets(window)[0]! },
      signal: new AbortController().signal,
    },
    { provider, store, clock: new FakeClock() },
  )
  return { made, store, requests: provider.requests, point }
}

const HEAD =
  /^(?:You were told:|You said:|You used a tool \(c\d+_\d+\):|The tool (?:answered|failed) \(c\d+_\d+\):|Your summary of (?:what came before|part \d(?:, cut at its end)?):)(?: \(part\))?$/
const fits = (request: ModelRequest, window: number) =>
  estimateTokens(Buffer.byteLength(request.system + textOf(request))) + request.maxOutputTokens <=
  window

test('a request for a summary fits its window, has no tools, and quotes every line that isn’t Score’s', async () => {
  const seen = { one: 0, more: 0 }
  await fc.assert(
    fc.asyncProperty(session, fc.constantFrom(4000, 8000, 200_000), async (entries, window) => {
      const { made, requests, point } = await compact(entries, window)
      if (requests.length === 0) return
      expect(made.ok).toBe(true)
      expect(requests.length).toBeLessThanOrEqual(9)
      for (const request of requests) {
        expect(request).toMatchObject({ tools: [], replay: null })
        expect(fits(request, window)).toBe(true)
        for (const line of textOf(request).split(/[\n\r]/))
          expect(line === '' || line.startsWith('> ') || HEAD.test(line)).toBe(true)
      }
      // All of what is covered was read, unless it was far too much, and nothing of what is kept.
      const all = made.ok && !made.text.startsWith(MISSING)
      const read = requests.map(textOf).join('\n')
      const says = (e: Entry) => [
        ...(e.calls ? [] : [e.text.split(/[ \n]/)[0]!]),
        ...(e.calls ?? []).map((c) => (c.args as { path: string }).path),
        ...(e.results ?? []).map((r) => r.text.split(' ')[0]!),
      ]
      for (const e of entries.filter((e) => e.standsFor === undefined && e.role !== 'tool'))
        for (const word of says(e).filter((word) => word !== ''))
          if (all || e.seq > point) expect(read.includes(word), word).toBe(e.seq <= point)
      if (entries[0]?.standsFor) expect(read).toContain('> before ')
      seen[requests.length === 1 ? 'one' : 'more'] += 1
    }),
    { numRuns: 150 },
  )
  expect(Math.min(...Object.values(seen))).toBeGreaterThan(10)
})

test('a chat too long for eight pieces: the oldest are left out, never the earlier summary, and the first line says so', async () => {
  const entries = [summaryEntry(9999, 'what was before', 4), ...past(60, 6000)]
  const { made, requests } = await compact(entries, 8000)
  expect(requests).toHaveLength(9)
  expect(made).toMatchObject({ ok: true, text: expect.stringMatching(`^${MISSING}\n\n`) as string })
  const read = requests.map(textOf).join('\n')
  expect(read).toContain('what was before')
  expect(read).not.toContain('> a0 ')
  expect(read).toContain('> a58 ')
  // The next one still says it, once.
  const text = made.ok ? made.text : ''
  const again = await compact([summaryEntry(9999, text, 60), ...past(3, 3000)], 8000)
  expect(again.requests).toHaveLength(1)
  expect(again.made.ok && again.made.text.split(MISSING)).toHaveLength(2)
})

test('another alphabet: fewer words are asked for, so no part is cut; one that is cut says so', async () => {
  const entries = past(30, 10).map((entry) => ({
    ...entry,
    text: `${entry.text} ${'задача '.repeat(200)}`,
  }))
  const run = (extra: number) =>
    compact(entries, 8000, (request) => {
      const words = Number(/at most (\d+) words/.exec(request.system)![1])
      return answers('задача '.repeat(words + extra).trim())
    })
  const { made, requests } = await run(0)
  expect(requests.length).toBeGreaterThan(3)
  expect(made.ok).toBe(true)
  expect(textOf(requests.at(-1)!)).not.toContain('cut at its end')
  // A model that doesn't count: what is missing is marked, in each part.
  const last = textOf((await run(2000)).requests.at(-1)!)
  const heads = last.split('\n').filter((line) => line.startsWith('Your summary of part'))
  expect(heads).toEqual(heads.map((_, i) => `Your summary of part ${i + 1}, cut at its end:`))
  expect(heads.length).toBe(requests.length - 1)
})

test('a long tool result is cut in the middle, and says how much is missing', async () => {
  const text = `begin${'😀'.repeat(3000)}end`
  const [ask, answer] = past(1, 10)
  const call = { callId: 'v', name: 'shell', args: {}, started: true }
  const entries: Entry[] = [
    { ...ask!, seq: 1 },
    { ...answer!, seq: 2, text: '', calls: [call] },
    { seq: 3, turnId: 't0', role: 'tool', text: '', results: [{ callId: 'v', ok: true, text }] },
    { seq: 4, turnId: 'last', role: 'user', text: 'x' },
  ]
  const { requests } = await compact(entries, null)
  const read = textOf(requests[0]!)
  expect(read.length).toBeLessThan(2300)
  expect(read).toMatch(/> begin[^]*\n> \[… 40\d\d characters left out …\]\n[^]*end$/)
  expect(read).not.toMatch(/\uFFFD|[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
})

test('anything but a whole text of 1 to 24,000 characters is no summary, and its row is ended', async () => {
  const entries = past(4, 3000)
  const run = async (...scripts: FakeStep[][]) => {
    const { made, store, requests } = await compact(entries, null, scripts)
    expect(store.count('begin')).toBe(store.count('commit') + store.count('end'))
    expect(store.log.every((e) => e.op !== 'begin' || e.purpose === 'compact')).toBe(true)
    expect(requests).toHaveLength(store.count('begin'))
    return made
  }
  const call = { callId: 'v', name: 'shell', args: {} }
  expect(await run([say('x'), finish('length')])).toEqual({ ok: false, code: 'output_limit' })
  expect(await run([say('x'), finish('refused')])).toEqual({ ok: false, code: 'refused' })
  expect(await run([say('x'), finish('tool_calls', [call])])).toEqual({
    ok: false,
    code: 'protocol',
  })
  expect(await run([say(' \n'), finish()])).toEqual({ ok: false, code: 'incomplete' })
  expect(await run(answers('x'.repeat(24_001)))).toEqual({ ok: false, code: 'output_limit' })
  expect(await run(answers('x'.repeat(24_000)))).toMatchObject({ ok: true })
  expect(await run([{ fail: 'auth' }])).toEqual({ ok: false, code: 'auth' })
  expect(await run([{ fail: 'context_full' }])).toEqual({ ok: false, code: 'context_full' })
})

test('the summary stays when old turns go, is no turn, and what it stood for is counted when it goes too', () => {
  const summary = summaryEntry(99, 's'.repeat(300), 7)
  const base = { system: '', input: 'now', maxOutputTokens: 100, drop: 'none' as const }
  const history = [summary, ...past(3, 600)]
  const fit = (windowTokens: number | null, drop: 'none' | 'half' = 'none', of = history) =>
    fitHistory({ ...base, history: of, windowTokens, drop })
  const first = (messages: ReturnType<typeof fit>['messages']) =>
    textOf({ messages } as ModelRequest).startsWith(summary.text)
  const all = fit(null)
  expect([all.leftOutTurns, first(all.messages)]).toEqual([0, true])
  const some = fit(450)
  expect([some.leftOutTurns, first(some.messages)]).toEqual([2, true])
  const none = fit(200)
  expect([none.leftOutTurns, first(none.messages), none.messages.length]).toEqual([3, true, 1])
  const lost = fit(100)
  expect([lost.leftOutTurns, first(lost.messages), lost.tooBig]).toEqual([10, false, false])
  expect(lost.messages).toEqual([{ role: 'user', parts: [{ kind: 'text', text: 'now' }] }])
  // Refused with nothing but the summary left: then that goes, once.
  expect(fit(null, 'half', [summary])).toMatchObject({ leftOutTurns: 7, tooBig: false })
  expect(fit(null, 'half', [])).toMatchObject({ leftOutTurns: 0, tooBig: true })
})

test('a request needs a summary exactly when old turns would be left out, or weren’t read', () => {
  fc.assert(
    fc.property(session, fc.integer({ min: 100, max: 20_000 }), (history, windowTokens) => {
      const request = { system: 'system', input: 'now', history }
      const needs = needsCompaction({ ...request, olderTurns: 0 }, windowTokens)
      const fitted = fitHistory({ ...request, windowTokens, maxOutputTokens: 1, drop: 'none' })
      expect(needs).toBe(fitted.leftOutTurns > 0)
      expect(needsCompaction({ ...request, olderTurns: 1 }, windowTokens)).toBe(true)
      expect(needsCompaction({ ...request, olderTurns: 1 }, null)).toBe(false)
    }),
    { numRuns: 200 },
  )
})
