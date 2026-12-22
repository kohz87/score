import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import type { ModelRequest } from '../../src/runtimes/score/types.ts'
import { AT, closeAll, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { nothingOpen, shell, step, toolsWorld, wellFormed } from './tools-loop-helpers.ts'

// 13 #21 and #22 on the whole engine: real turns with tools, summaries and rewinds, against a chat in which what was taken back
// was never said.

engineSuite()

const SUMMARY = 'The earlier part of a conversation of yours'
const isSummary = ({ system }: ModelRequest) => system.startsWith(SUMMARY)

type Turn = { say: string; tools: number; long: boolean }
type Op = { turn: Turn } | { sumUp: number }

/** A chat of `builder` on an engine and database of its own. Answers depend on nothing but the request. */
function chat(made = copyOf()) {
  let point = () => undefined as void
  let turn: Turn
  const world = toolsWorld({
    made,
    point: () => point(),
    script(_, request): readonly FakeStep[] {
      wellFormed(request)
      if (isSummary(request)) return step(`Summed up ${request.messages.length} messages.`)
      const asked = request.messages.findLastIndex(({ role }) => role === 'user')
      const steps = request.messages.slice(asked + 1).filter(({ role }) => role === 'tool').length
      if (steps < turn.tools) return step('Look. ', shell('ls', `v-${steps}`))
      return step(`About ${turn.say}. ${turn.long ? 'word '.repeat(1800) : ''}`)
    },
  })
  const { db, engine } = world
  const told: { turnId: string; sinceMs: number }[] = []
  const session = () =>
    String(rows(db, "SELECT session_id FROM score_sessions WHERE agent_id = 'builder'")[0]?.['session_id']) // prettier-ignore
  return {
    ...world,
    told,
    onPoint: (then: () => void) => void (point = then),
    async talk(next: Turn) {
      turn = next
      const runId = await world.start('builder', next.say)
      await world.over(runId)
      expect(world.status(runId)).toBe('completed')
      const [row] = rows(
        db,
        `SELECT mr.turn_id, m.created_at FROM message_runs mr JOIN messages m ON m.id = mr.parent_message_id
         WHERE mr.run_id = ?`,
        runId,
      )
      told.push({ turnId: String(row!['turn_id']), sinceMs: Date.parse(String(row!['created_at'])) }) // prettier-ignore
      return world.provider.requests.findLast((request) => !isSummary(request))!
    },
    sumUp: (keepRecent: number) =>
      engine.compactSession!({ agentId: 'builder', sessionId: session(), keepRecent }),
    /** As the route does it: the engine first, then the chat. */
    async back(to: number) {
      const undone = told.splice(to)
      const { sinceMs } = undone[0]!
      const ask = { agentId: 'builder', sessionId: session(), turns: undone.length, sinceMs }
      expect(await engine.rewindSession({ ...ask, dryRun: true })).toEqual({ status: 'ready' })
      expect(await engine.rewindSession(ask)).toMatchObject({ status: 'rewound' })
      db.tx((sqlite) => {
        for (const { turnId } of undone)
          sqlite.prepare('UPDATE message_runs SET rewound_at = ? WHERE turn_id = ?').run(AT, turnId)
      })
    },
  }
}
const said = ({ system, messages, tools }: ModelRequest) => ({ system, messages, tools })

const turn = fc.record({
  say: fc.stringMatching(/^[a-z]{1,8}$/),
  tools: fc.integer({ min: 0, max: 2 }),
  long: fc.constantFrom(true, true, true, false),
})
const op = fc.oneof(
  { weight: 4, arbitrary: fc.record({ turn }) },
  { weight: 2, arbitrary: fc.record({ sumUp: fc.constantFrom(1, 1, 2) }) },
  { weight: 2, arbitrary: fc.record({ back: fc.nat({ max: 4 }) }) },
)
/** Half of the chats begin with a summary, so that there is one to go back across. */
const chats = fc
  .tuple(fc.option(fc.tuple(turn, turn), { freq: 2 }), fc.array(op, { minLength: 3, maxLength: 8 }))
  .map(([first, ops]) => [
    ...(first ? [...first.map((each) => ({ turn: { ...each, long: true } })), { sumUp: 1 }] : []),
    ...ops,
  ])

test('13 #21, #22: after any turns, summaries and rewinds the next request is that of a chat that never had what was taken back', async () => {
  const reached = { summaries: 0, rewound: 0, across: 0 }
  await fc.assert(
    fc.asyncProperty(chats, turn, async (ops, last) => {
      const real = chat()
      /** What still holds, in order. */
      let kept: Op[] = []
      const entries = () =>
        rows(
          real.db,
          'SELECT agent_id, session_id, seq, run_id, role, parts, covers_to FROM score_entries ORDER BY session_id, seq',
        )
      for (const each of ops) {
        const before = entries()
        if ('turn' in each) {
          await real.talk(each.turn)
          kept.push(each)
        } else if ('sumUp' in each) {
          if (real.told.length === 0) continue
          const { status } = await real.sumUp(each.sumUp)
          expect(['compacted', 'nothing']).toContain(status)
          if (status === 'compacted') {
            kept.push(each)
            reached.summaries += 1
          }
        } else {
          if (real.told.length === 0) continue
          const to = Math.max(0, real.told.length - 1 - each.back)
          await real.back(to)
          let turns = 0
          const point = kept.findIndex((one) => 'turn' in one && turns++ === to)
          if (kept.slice(point).some((one) => 'sumUp' in one)) reached.across += 1
          kept = kept.slice(0, point)
          reached.rewound += 1
        }
        // Nothing of the transcript is ever deleted or changed.
        expect(entries().slice(0, before.length)).toEqual(before)
      }
      const twin = chat()
      for (const each of kept)
        if ('turn' in each) await twin.talk(each.turn)
        else expect((await twin.sumUp(each.sumUp)).status).toBe('compacted')
      expect(said(await real.talk(last))).toEqual(said(await twin.talk(last)))
      expect([real.errors, real.wrong, twin.errors]).toEqual([[], [], []])
      await closeAll()
    }),
    { numRuns: 40 },
  )
  for (const [what, times] of Object.entries(reached)) expect(times, what).toBeGreaterThan(5)
}, 90_000)

test('no rewind while a turn of the chat runs, and no turn while its summary is being written', async () => {
  const real = chat()
  for (const say of ['one', 'two', 'three']) await real.talk({ say, tools: 0, long: true })
  const marks = () => rows(real.db, 'SELECT 1 FROM score_entries WHERE rewound_at IS NOT NULL')
  const world = toolsWorld({
    made: { db: real.db, ingest: real.ingest },
    script: (_, request) => (isSummary(request) ? [{ hang: true }] : step('', shell('hang'))),
  })
  const [{ session_id: sessionId }] = rows(real.db, 'SELECT session_id FROM score_sessions') as [
    { session_id: string },
  ]
  const ask = { agentId: 'builder', sessionId, turns: 1, sinceMs: real.told[2]!.sinceMs }
  const runId = await world.start()
  await world.until(() => world.starts().length === 1)
  for (const dryRun of [true, false])
    expect(await world.engine.rewindSession({ ...ask, dryRun })).toEqual({
      status: 'skipped',
      reason: 'rewind_failed',
    })
  expect(marks()).toEqual([])
  await world.stop(runId)
  await world.over(runId)

  const summary = world.engine.compactSession!({ agentId: 'builder', sessionId, keepRecent: 1 })
  await world.until(() => world.provider.requests.some(isSummary))
  await expect(world.start()).rejects.toMatchObject({ status: 429, code: 'no_place' })
  expect(await world.engine.rewindSession(ask)).toMatchObject({ status: 'skipped' })
  await world.engine.close()
  expect(await summary).toEqual({ status: 'failed', reason: 'compact_failed' })
})

test('a server that stops anywhere in such a chat: the next start leaves nothing open, and the next request has each live turn once and nothing that was taken back', async () => {
  let [cut, crashed] = [0, 0]
  await fc.assert(
    fc.asyncProperty(fc.nat({ max: 70 }), async (crashAt) => {
      const real = chat()
      let points = 0
      let left: ReturnType<typeof copyOf> | undefined
      real.onPoint(() => void (points++ === crashAt && (left = copyOf(real.db))))
      for (const say of ['alpha', 'beta']) await real.talk({ say, tools: 1, long: true })
      expect((await real.sumUp(1)).status).toBe('compacted')
      await real.talk({ say: 'gamma', tools: 1, long: false })
      await real.back(1)
      await real.talk({ say: 'delta', tools: 2, long: false })
      if (!left) return
      crashed += 1
      const { db } = left
      cut += rows(db, "SELECT 1 FROM runs WHERE status = 'running'").length
      const next = chat(left)
      await next.engine.recover()
      nothingOpen(db)
      const request = await next.talk({ say: 'omega', tools: 0, long: false })
      const live = rows(
        db,
        `SELECT e.parts, e.rewound_at IS NULL AND NOT EXISTS (
           SELECT 1 FROM score_entries s WHERE s.session_id = e.session_id AND s.role = 'summary'
             AND s.rewound_at IS NULL AND s.covers_to >= e.seq) AS live
         FROM score_entries e JOIN runs r ON r.id = e.run_id WHERE e.role = 'user' AND r.status = 'completed'`,
      )
      // A summary and the message after it are one text.
      const asked = request.messages.flatMap(({ role, parts }) =>
        role === 'user' ? parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])) : [],
      )
      for (const { parts, live: is } of live) {
        const [{ text }] = JSON.parse(String(parts)) as [{ text: string }]
        expect(asked.join('\n').split(new RegExp(`\\b${text}\\b`))).toHaveLength(is ? 2 : 1)
      }
      expect([next.errors, next.wrong]).toEqual([[], []])
      await closeAll()
    }),
    { numRuns: 30 },
  )
  expect(crashed).toBeGreaterThan(15)
  expect(cut).toBeGreaterThan(5)
}, 60_000)
