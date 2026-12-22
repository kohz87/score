import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import {
  answers,
  hasSummary,
  isSummary,
  longChat,
  summaryOf,
  textOf,
} from './compaction-helpers.ts'
import { closeAll, engineSuite, rows, type Row } from './engine-helpers.ts'
import type { Crash, Shape } from './rewind-helpers.ts'
import { wellFormed } from './tools-loop-helpers.ts'

engineSuite()

/** What the model does when it is asked for a summary in this turn. */
type Makes = 'good' | 'fails' | 'empty' | 'cut'
type Act =
  /** Written straight into the database, with tools and every way to end. */
  | { do: 'turn'; shape: Shape }
  /** Played by the engine: this one may make a summary. */
  | { do: 'play'; makes: Makes }
  | { do: 'undo'; pick: number; crash: Crash }

const shape: fc.Arbitrary<Shape> = fc.record({
  end: fc.constantFrom('completed', 'completed', 'failed', 'cancelled', 'interrupted', 'never'),
  text: fc.option(
    fc.constantFrom(1500, 3000, 4500).map((size) => 'long '.repeat(size / 5)),
    { freq: 8 },
  ),
  tools: fc.array(fc.integer({ min: 1, max: 3 }), { maxLength: 2 }),
  cut: fc.boolean(),
})
const makes = fc.constantFrom<Makes>('good', 'good', 'good', 'fails', 'empty', 'cut')
const turn = fc.record({ do: fc.constant('turn' as const), shape })
const real = fc.record({ do: fc.constant('play' as const), makes })
const undo = fc.record({
  ...{ do: fc.constant('undo' as const), pick: fc.nat(100) },
  crash: fc.constantFrom<Crash>('no', 'no', 'then again', 'then on'),
})
const any = fc.array<Act>(
  fc.oneof(
    { weight: 5, arbitrary: turn },
    { weight: 3, arbitrary: real },
    { weight: 2, arbitrary: undo },
  ),
  { maxLength: 7 },
)
/** Enough for a summary, whatever came before. */
const stretch = fc.tuple(fc.integer({ min: 4, max: 6 }), real).map(([count, last]): Act[] => [
  ...Array.from({ length: count }, (): Act => ({
    do: 'turn',
    shape: { end: 'completed', text: 'long '.repeat(900), tools: [1], cut: false },
  })),
  last,
])
const acts = fc.tuple(any, stretch, any, stretch, any).map((parts) => parts.flat())

const stepsOf = (kind: Makes, request: ModelRequest): FakeStep[] => {
  if (kind === 'fails') return [{ fail: 'bad_request' }]
  if (kind === 'empty') return answers(' ')
  if (kind === 'cut') return [{ event: { kind: 'text', text: 'The goal' } }, { fail: 'protocol' }]
  return answers(summaryOf(request))
}

function world() {
  let kind: Makes = 'good'
  const made = longChat({ summary: (request) => stepsOf(kind, request) })
  return {
    ...made,
    async act(id: string, act: Exclude<Act, { do: 'undo' }>) {
      if (act.do === 'turn') return void (await made.chat.turn(id, act.shape))
      kind = act.makes
      const played = await made.play(id)
      expect(played.run).toMatchObject({ status: 'completed' })
      return played
    },
  }
}
const entries = (db: Parameters<typeof rows>[0]): Row[] =>
  rows(db, 'SELECT * FROM score_entries ORDER BY seq').map((row) => ({ ...row, rewound_at: null }))

test('13 #21, #22, R4-3a, R4-3b: with summaries and rewinds mixed, the model gets what it would without the undone turns', async () => {
  const seen = { short: 0, stored: 0, second: 0, failed: 0, undone: 0, survived: 0, tools: 0 }
  await fc.assert(
    fc.asyncProperty(acts, async (script) => {
      const a = world()
      const done = new Map<
        string,
        { act: Exclude<Act, { do: 'undo' }>; requests: ModelRequest[] }
      >()
      let n = 0
      for (const act of [...script, { do: 'play', makes: 'good' } as const]) {
        const before = entries(a.db)
        if (act.do === 'undo') {
          const mine = a.chat.mine()
          if (mine.length > 0) a.chat.undo(mine[act.pick % mine.length]!, act.crash)
          expect(entries(a.db)).toEqual(before)
          continue
        }
        const id = `m${(n += 1)}`
        const played = await a.act(id, act)
        done.set(id, { act, requests: played?.requests ?? [] })
        // No row is gone or changed, whatever was added.
        expect(entries(a.db).slice(0, before.length)).toEqual(before)
        for (const request of played?.requests ?? []) {
          wellFormed(request)
          seen.tools += Number(request.messages.some(({ role }) => role === 'tool'))
        }
      }
      expect(a.errors).toEqual([])

      const said = entries(a.db).filter((row) => row['role'] !== 'summary')
      const summaries = a.summaries()
      for (const { covers_to, run_id } of summaries) {
        const at = said.findIndex((row) => row['seq'] === covers_to)
        // Never inside a turn, and never into the turn it was made in.
        expect(at).toBeGreaterThanOrEqual(0)
        expect(said[at + 1]!['turn_id']).not.toBe(said[at]!['turn_id'])
        const own = said.find((row) => row['run_id'] === run_id)
        expect(Number(own!['seq'])).toBeGreaterThan(Number(covers_to))
      }

      const b = world()
      for (const { id, undone } of a.chat.events) {
        if (undone) continue
        const { act, requests } = done.get(id)!
        const played = await b.act(id, act)
        const plain = (all: readonly ModelRequest[]) => all.map((r) => ({ ...r, signal: null }))
        expect(plain(played?.requests ?? [])).toEqual(plain(requests))
      }
      const live = summaries.filter((row) => row['rewound_at'] === null)
      expect(b.summaries().map((row) => row['parts'])).toEqual(live.map((row) => row['parts']))

      // Only the newest counts, and the last turns are there word for word.
      const last = [...done.values()].at(-1)!.requests.at(-1)!
      expect(hasSummary(last)).toBe(live.length > 0)
      if (live.length > 0) {
        const { text } = (JSON.parse(String(live.at(-1)!['parts'])) as { text: string }[])[0]!
        expect(textOf(last)).toContain(text)
        expect(textOf(last).split('Goal and decisions, number')).toHaveLength(2)
        const ids = b.chat.events.filter(
          ({ shape: s, id }) => s?.text && done.get(id)!.act.do === 'turn' && s.end !== 'never',
        )
        const covered = Number(live.at(-1)!['covers_to'])
        const there = ({ id }: { id: string }) =>
          textOf(last).includes(`asked ${id}\n`) || textOf(last).endsWith(`asked ${id}`)
        const isKept = ({ id }: { id: string }) =>
          said.some(
            (row) => Number(row['seq']) > covered && String(row['run_id']).endsWith(`-${id}`),
          )
        for (const one of ids) if (!isKept(one)) expect(there(one), one.id).toBe(false)
        const kept = ids.filter(isKept)
        const missing = kept.filter((one) => !there(one))
        // Too much for the window, and too little for another summary (review R45 B, 3): the oldest are left out, no
        // summary was paid for, and the turn says how many are missing.
        expect(missing).toEqual(kept.slice(0, missing.length))
        if (missing.length > 0) {
          seen.short += 1
          expect([...done.values()].at(-1)!.requests.some(isSummary)).toBe(false)
          const [reply] = rows(
            a.db,
            "SELECT parts FROM messages WHERE author_kind = 'agent' ORDER BY rowid DESC LIMIT 1",
          )
          expect(String(reply!['parts'])).toMatch(/turns? .*(?:left out|fit)/)
        }
      }
      seen.stored += Number(summaries.length > 0)
      seen.second += Number(live.length > 1)
      seen.undone += Number(summaries.length > live.length)
      seen.survived += Number(live.length > 0 && a.chat.events.some((e) => e.undone))
      seen.failed += Number(
        [...done.values()].some(
          ({ act, requests }) =>
            act.do === 'play' && act.makes !== 'good' && requests.some(isSummary),
        ),
      )
      await closeAll()
    }),
    { numRuns: 40 },
  )
  const { short, ...others } = seen
  expect(Math.min(...Object.values(others))).toBeGreaterThan(2)
  expect(short).toBeLessThan(seen.stored / 2)
}, 120_000)
