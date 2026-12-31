import { expect, test } from 'vitest'
import { runSpendInWindow } from '../../src/domain/run-spend.ts'
import { speedByAgent } from '../../src/domain/run-speed.ts'
import { finishRun } from '../../src/runtimes/score/finish.ts'
import { recoverRuns } from '../../src/runtimes/score/recovery.ts'
import { TurnError } from '../../src/runtimes/score/types.ts'
import { answers } from './compaction-helpers.ts'
import { handChat } from './compact-by-hand-helpers.ts'
import { copyOf, engineSuite, rows } from './engine-helpers.ts'

engineSuite()

const FAILED = { status: 'failed', reason: 'compact_failed' }
const BUSY = { status: 'failed', reason: 'session_busy' }
const all = [Date.parse('2026-01-01'), Date.parse('2027-12-31')] as const
const covers = (made: ReturnType<typeof handChat>) =>
  made.summaries().map((row) => row['covers_to'])

test('a summary by hand has a run of its own, without a turn or a message, and its cost is the agent’s', async () => {
  const made = handChat()
  await made.talk(6)
  const { db } = made
  const [messages, turns] = ['messages', 'message_runs'].map((t) => rows(db, `SELECT * FROM ${t}`))
  const speed = db.read((sqlite) => speedByAgent(sqlite, ...all))
  const done = await made.compact(2)
  expect(done).toMatchObject({
    status: 'compacted',
    before: { messages: 12 },
    after: { messages: 4 },
  })
  if (done.status !== 'compacted') return
  expect(done.after!.tokens).toBeLessThan(done.before!.tokens)
  expect(done.summary).toMatch(/^Goal and decisions/)
  const [summary] = made.summaries()
  expect(summary).toMatchObject({ turn_id: null, covers_to: 8, rewound_at: null })
  expect(JSON.parse(String(summary!['parts']))).toEqual([{ kind: 'text', text: done.summary }])
  const [run] = made.handRuns()
  expect(run).toMatchObject({
    ...{ id: summary!['run_id'], status: 'completed', runtime: 'score', error: null },
    ...{ session_id: made.chat.sessionId, cost_usd: 0.25, input_tokens: 100, output_tokens: 20 },
  })
  expect(made.calls(String(run!['id'])).map((c) => [c['purpose'], c['outcome']])).toEqual([
    ['compact', 'ok'],
  ])
  expect(rows(db, 'SELECT * FROM messages')).toEqual(messages)
  expect(rows(db, 'SELECT * FROM message_runs')).toEqual(turns)
  expect(db.read((sqlite) => speedByAgent(sqlite, ...all))).toEqual(speed)
  expect(db.read((sqlite) => runSpendInWindow(sqlite, ...all))).toMatchObject([
    { agentId: 'builder', knownUsd: 0.25, unknownRuns: 0 },
  ])
  // The route sends the event, with the id that the person's request got.
  expect(made.events()).toEqual([])
  expect(made.places.free()).toBe(8)
  expect(made.handErrors).toEqual([])
  const next = await made.play('after')
  expect(next.requests[0]!.messages[0]!.parts[0]).toMatchObject({
    text: expect.stringContaining(done.summary!) as string,
  })
})

test('keepRecent 1 and 20, and a chat with nothing worth covering makes no run', async () => {
  const made = handChat()
  await made.talk(21)
  expect(await made.compact(20)).toEqual({ status: 'nothing' })
  expect(made.handRuns()).toEqual([])
  await made.talk(2, 21)
  expect(await made.compact(20)).toMatchObject({ status: 'compacted' })
  expect(covers(made)).toEqual([6])
  expect(await made.compact(1)).toMatchObject({ status: 'compacted' })
  expect(covers(made)).toEqual([6, 44])
  expect(await made.compact(1)).toEqual({ status: 'nothing' })
  const fresh = handChat()
  expect(await fresh.compact()).toEqual({ status: 'failed', reason: 'no_session' })
  expect(fresh.places.free()).toBe(8)
})

test('refused without a run: a waiting turn, a running one, another summary, no place, and all work held', async () => {
  const hang = [{ hang: true as const }]
  const made = handChat({ reply: () => hang, byHand: () => hang, places: 1 })
  await made.talk(5)
  made.chat.say('waits')
  expect(await made.compact()).toEqual(BUSY)
  made.db.sqlite.prepare("UPDATE message_runs SET state = 'failed' WHERE state = 'pending'").run()
  const runId = await made.start('runs')
  expect(await made.compact()).toEqual(BUSY)
  await made.engine.stopRun({ agentId: 'builder', runId })
  expect(await made.compact(2, { frozen: () => 'held' })).toEqual(FAILED)
  expect(made.handRuns()).toEqual([])

  const stop = new AbortController()
  const first = made.compact(2, {}, stop.signal)
  await expect.poll(() => made.handRequests.length).toBe(1)
  // Its own place is the only one; with more places the session itself is taken.
  expect(await made.compact()).toEqual(BUSY)
  const { places } = handChat()
  expect(await made.compact(2, { places })).toEqual(BUSY)
  stop.abort(new TurnError('interrupted'))
  expect(await first).toEqual(FAILED)
  expect(made.handRuns()).toMatchObject([{ status: 'interrupted' }])
  expect(made.summaries()).toEqual([])
  expect(made.places.free()).toBe(1)
})

test('a crash in the middle: the run is interrupted at the next start, and nothing was summarised', async () => {
  const made = handChat({ byHand: () => [{ hang: true }] })
  await made.talk(5)
  const stop = new AbortController()
  const first = made.compact(2, {}, stop.signal)
  await expect.poll(() => made.handRequests.length).toBe(1)
  const { db, ingest } = copyOf(made.db)
  await recoverRuns(db, ingest)
  expect(rows(db, 'SELECT status, cost_kind FROM runs WHERE score_turn_id IS NULL')).toEqual([
    { status: 'interrupted', cost_kind: 'unknown' },
  ])
  expect(rows(db, "SELECT 1 FROM score_entries WHERE role = 'summary'")).toEqual([])
  stop.abort()
  await first
})

test('fixed-bugs-2 #95: when the summary can’t be stored, nobody hears that it was', async () => {
  const made = handChat()
  await made.talk(6)
  const { submit } = made.chat.ingest
  const before = (act: () => Promise<unknown>) => {
    let done = false
    return {
      ingest: {
        ...made.chat.ingest,
        submit: async (observation: Parameters<typeof submit>[0]) => {
          if (observation.identity.endsWith(':end') && !done) {
            done = true
            await act()
          }
          return submit(observation)
        },
      },
    }
  }
  // Somebody else ended the run in the same moment.
  const ended = await made.compact(
    2,
    before(async () => {
      const id = String(made.handRuns().at(-1)!['id'])
      await finishRun({ submit }, id, { status: 'cancelled', code: null, leftOutTurns: 0 })
    }),
  )
  expect(ended).toEqual(FAILED)
  expect(made.handRuns()).toMatchObject([{ status: 'cancelled' }])
  // What it covers was taken back.
  const undone = await made.compact(
    2,
    before(() => Promise.resolve(made.chat.undo('m1'))),
  )
  expect(undone).toEqual(FAILED)
  expect(made.handRuns()).toMatchObject([{ status: 'cancelled' }, { status: 'failed' }])
  expect(made.summaries()).toEqual([])
})

test('a call that fails, and a summary longer than the chat, change nothing', async () => {
  let script = [{ fail: 'bad_request' as const }] as ReturnType<typeof answers>
  const made = handChat({ byHand: () => script })
  await made.talk(4)
  expect(await made.compact()).toEqual(FAILED)
  expect(made.handRuns()).toMatchObject([{ status: 'failed' }])
  script = answers('x'.repeat(20_000))
  expect(await made.compact()).toEqual({ status: 'nothing' })
  const noKey = () => {
    throw new TurnError('no_key')
  }
  expect(await made.compact(2, { provider: noKey })).toEqual(FAILED)
  expect(made.handRuns()[2]!['error']).toContain('no usable key')
  expect(made.summaries()).toEqual([])
  expect(made.handErrors).toEqual([])
})

test('the spending limit of the job counts, with what earlier summaries by hand cost', async () => {
  const made = handChat()
  await made.talk(6)
  const cap = (usd: number) =>
    made.db.sqlite
      .prepare('UPDATE jobs SET spend_cap_usd = ? WHERE id = ?')
      .run(usd, made.chat.jobId)
  cap(0.2)
  // The first call is allowed and costs more than the limit.
  expect(await made.compact(4)).toMatchObject({ status: 'compacted' })
  expect(await made.compact(1)).toEqual(FAILED)
  expect(made.handRequests).toHaveLength(1)
  expect(made.handRuns()[1]!['error']).toContain('spending limit')
  cap(5)
  const unknown = { priceCall: () => ({ kind: 'unknown' as const }) }
  expect(await made.compact(2, unknown)).toMatchObject({ status: 'compacted' })
  await made.talk(3, 6)
  expect(await made.compact(1)).toEqual(FAILED)
  expect(made.handRequests).toHaveLength(2)
})
