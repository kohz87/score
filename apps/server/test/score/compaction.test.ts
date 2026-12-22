import { expect, test } from 'vitest'
import { SessionCompactedSchema } from '@score/contract'
import { registerKnownSecret } from '../../src/redact.ts'
import { entryBytes } from '../../src/runtimes/score/context.ts'
import { coversTo } from '../../src/runtimes/score/compaction-plan.ts'
import {
  addEntry,
  addSummary,
  liveEntries,
  madeSummary,
  replyOf,
  upsertSession,
} from '../../src/runtimes/score/transcript.ts'
import {
  answers,
  hasSummary,
  isSummary,
  longChat,
  MISSING,
  past,
  textOf,
} from './compaction-helpers.ts'
import { AT, copyOf, engineSuite, rows, runRow } from './engine-helpers.ts'
import { PLAIN, type Chat } from './rewind-helpers.ts'

engineSuite()

const BIG = { ...PLAIN, text: 'word '.repeat(600) }
async function fill(chat: Chat, from: number, to: number) {
  for (let i = from; i <= to; i += 1) await chat.turn(`m${i}`, BIG)
}
const outcomes = (calls: ReturnType<ReturnType<typeof longChat>['calls']>) =>
  calls.map((call) => `${call['purpose']} ${call['outcome']}`)

test('300 turns: the oldest are said to be missing, and the second summary covers the first', async () => {
  const { chat, play, summaries, calls, events, db } = longChat()
  await fill(chat, 1, 300)
  const first = await play('a')
  expect(first.run).toMatchObject({ status: 'completed', cost_usd: 0.25 * 10 })
  expect(outcomes(calls(first.runId))).toEqual([...Array<string>(9).fill('compact ok'), 'turn ok'])
  expect(madeSummary(db.sqlite, first.runId)).toBe(true)
  // The calls for the summary are no words of the turn.
  expect(replyOf(db.sqlite, first.runId)).toBe('Fine.')
  await fill(chat, 301, 306)
  const second = await play('b')
  const [one, two] = summaries()
  expect(summaries()).toHaveLength(2)
  expect(Number(two!['covers_to'])).toBeGreaterThan(Number(one!['covers_to']))
  expect(textOf(second.requests[0]!)).toContain(`> ${MISSING}`)
  const last = textOf(second.requests.at(-1)!)
  expect(last.split('Goal and decisions')).toHaveLength(2)
  expect(last).toContain(MISSING)
  expect(rows(db, 'SELECT count(*) AS n FROM score_entries')[0]).toEqual({ n: 618 })
  const [sent] = events()
  expect(SessionCompactedSchema.parse(sent)).toMatchObject({
    ...{
      agentId: 'builder',
      roomId: 'direct-builder',
      sessionId: chat.sessionId,
      status: 'compacted',
    },
    before: { messages: 600 },
  })
}, 30_000)

test('Stop during a summary: nothing is stored and the turn ends cancelled', async () => {
  const { chat, start, engine, provider, summaries, calls, events, db } = longChat({
    summary: () => [{ event: { kind: 'text', text: 'The goal' } }, { hang: true }],
  })
  await fill(chat, 1, 8)
  const runId = await start('a')
  await expect.poll(() => provider.requests.length).toBe(1)
  expect(await engine.stopRun({ agentId: 'builder', runId })).toBe('stopped')
  expect(runRow(db, runId)).toMatchObject({ status: 'cancelled', cost_usd: null })
  expect(outcomes(calls(runId))).toEqual(['compact cancelled'])
  expect([summaries(), events(), replyOf(db.sqlite, runId)]).toEqual([[], [], null])
})

test('a restart during a summary, before and after it is stored, and the next turn goes on', async () => {
  const crashed: ReturnType<typeof copyOf>[] = []
  const first = longChat({
    summary: (request) => {
      crashed.push(copyOf(first.db))
      return answers(`Summary ${request.messages.length}`)
    },
    reply: () => {
      crashed.push(copyOf(first.db))
      return answers('Fine.')
    },
  })
  await fill(first.chat, 1, 7)
  await first.play('a')
  expect(crashed).toHaveLength(2)
  for (const [i, made] of crashed.entries()) {
    const after = longChat({ made })
    await after.engine.recover()
    const [run] = rows(made.db, "SELECT id, status FROM runs WHERE status != 'completed'")
    expect(run!['status']).toBe('interrupted')
    expect(after.summaries()).toHaveLength(i)
    expect(outcomes(after.calls(String(run!['id'])))).toEqual(
      i === 0 ? ['compact failed'] : ['compact ok', 'turn failed'],
    )
    const next = await after.play('b')
    expect(next.requests.map(isSummary)).toEqual(i === 0 ? [true, false] : [false])
    expect(hasSummary(next.requests.at(-1)!)).toBe(true)
  }
})

test('the cost of the summary itself reaches the spending limit: the turn stops as at any call', async () => {
  const { chat, play, provider, summaries, db } = longChat()
  await fill(chat, 1, 7)
  db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = 0.25 WHERE id = ?').run(chat.jobId)
  const { run } = await play('a')
  expect(run).toMatchObject({ status: 'failed', cost_usd: 0.25 })
  expect(run['error']).toContain('spending limit')
  expect(provider.requests.map(isSummary)).toEqual([true])
  expect(summaries()).toHaveLength(1)
})

test('a key in old turns is in no summary, request, event or error (13 #15)', async () => {
  const key = 'late-registered"secret\\value-0123456789'
  const shaped = `ghp_${'aB3dE6gH9k'.repeat(4).slice(0, 36)}`
  const { chat, play, provider, errors, db } = longChat({
    summary: (request) =>
      answers(`Found ${shaped} and ${key}; ${textOf(request).slice(0, 5000).split('\n')[1]}`),
  })
  await chat.turn('m0', { ...PLAIN, text: `keys ${key} ${shaped} ` + 'word '.repeat(500) })
  await fill(chat, 1, 6)
  // Known only now, so the old row still has it.
  registerKnownSecret(key)
  await play('a')
  expect(provider.requests.map(isSummary)).toEqual([true, false])
  const written = [key, JSON.stringify(key).slice(1, -1), shaped]
  const places = JSON.stringify([
    provider.requests.map((request) => [request.system, textOf(request)]),
    ...rows(db, "SELECT parts FROM score_entries WHERE role = 'summary'").map(
      (row) => row['parts'],
    ),
    ...rows(db, "SELECT data FROM events WHERE type = 'session.compacted'").map(
      (row) => row['data'],
    ),
    errors.map(String),
  ])
  for (const form of written) {
    expect(places).not.toContain(form)
    expect(places).not.toContain(JSON.stringify(form).slice(1, -1))
  }
  expect(places).toContain('[redacted]')
})

test('a summary that can’t count any more isn’t stored', async () => {
  const { chat, db } = longChat()
  await fill(chat, 1, 5)
  const session = { agentId: 'builder', sessionId: chat.sessionId }
  const run = (id: string) =>
    rows(db, 'SELECT * FROM score_entries WHERE run_id = ?', `run-builder-${id}`)
  const turnOf = (id: string) => String(run(id)[0]!['turn_id'])
  const add = (coversTo: number, id: string | null = 'm5') =>
    db.tx((sqlite) =>
      addSummary(
        sqlite,
        {
          ...{ session, runId: `run-builder-${id ?? 'm5'}`, turnId: id && turnOf(id) },
          ...{ text: 'short', coversTo },
        },
        AT,
      ),
    )
  const before = rows(db, 'SELECT * FROM score_entries')
  expect(add(3)).toBe(false) // in the middle of a turn
  expect(add(10)).toBe(false) // its own turn
  expect(add(99)).toBe(false)
  chat.undo('m4')
  expect(add(6)).toBe(false) // made in a turn that was taken back
  expect(add(8, null)).toBe(false) // covers one
  expect(rows(db, 'SELECT count(*) AS n FROM score_entries')).toEqual([{ n: before.length }])
  await chat.turn('m6', BIG)
  expect(add(6, 'm6')).toBe(true)
  expect(add(6, 'm6')).toBe(false) // as much as the one before
  expect(add(4, 'm6')).toBe(false)
})

test('a helper’s entries under the same run, with lower and higher numbers, change nothing for the parent', () => {
  const { db } = copyOf()
  const { sqlite } = db
  const jobId = String(rows(db, "SELECT id FROM jobs WHERE room_id = 'direct-builder'")[0]!['id'])
  const parent = { agentId: 'builder', sessionId: 's' }
  const helper = { agentId: 'builder', sessionId: 'sa_1' }
  for (const [i, id] of ['old', 'now'].entries())
    sqlite
      .prepare(
        `INSERT INTO runs (id, profile, origin, session_id, status, started_at, updated_at, runtime)
         VALUES (?, 'builder', 'score', 's', ?, ?, ?, 'score')`,
      )
      .run(id, i ? 'running' : 'completed', AT, AT)
  for (const session of [parent, helper])
    upsertSession(sqlite, { ...session, roomId: 'direct-builder', jobId }, AT)
  const add = (session: typeof parent, runId: string, role: 'user' | 'assistant', text: string) =>
    addEntry(sqlite, { ...session, runId, turnId: `turn ${runId}`, role, text }, AT)
  for (const entry of past(3, 20)) add(parent, 'old', entry.role as 'user', entry.text)
  add(parent, 'now', 'user', 'go')
  add(parent, 'now', 'assistant', 'I ask a helper.')
  const read = () => [
    liveEntries(sqlite, parent, 'now', null),
    replyOf(sqlite, 'now'),
    replyOf(sqlite, 'now', parent),
  ]
  const before = read()
  expect(before.slice(1)).toEqual(['I ask a helper.', 'I ask a helper.'])
  expect((before[0] as { entries: unknown[] }).entries).toHaveLength(6)
  // Numbers 1 to 12: some are lower than the parent's 7 and 8, some are higher.
  for (let i = 0; i < 6; i += 1) {
    add(helper, 'now', 'user', 'a small task')
    add(helper, 'now', 'assistant', 'a helper’s words')
    expect(read()).toEqual(before)
  }
  // A run that wrote nothing in the session has all of it before it.
  expect(liveEntries(sqlite, parent, 'another', null).entries).toHaveLength(8)
})

test('measured: the plan for 5,000 entries', () => {
  const entries = past(2500, 300)
  const tokensOf = (entry: (typeof entries)[number]) => Math.ceil(entryBytes(entry) / 3)
  const from = performance.now()
  for (let i = 0; i < 20; i += 1) coversTo({ entries, tokensOf }, { turns: 2, tokens: 20_000 })
  const ms = (performance.now() - from) / 20
  expect(ms).toBeLessThan(200)
})
