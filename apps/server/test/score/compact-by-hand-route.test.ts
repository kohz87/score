import { SessionContextSnapshotSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { compactingSessions } from '../../src/domain/room-rewinding.ts'
import type { AgentEngine } from '../../src/engines/registry.ts'
import { compactByHand } from '../../src/runtimes/score/compact-run.ts'
import { FakeProvider, type FakeStep } from '../../src/runtimes/score/fake-provider.ts'
import { Places } from '../../src/runtimes/score/places.ts'
import { sessionContextOf } from '../../src/runtimes/score/session-context.ts'
import { answers } from './compaction-helpers.ts'
import { realClock, rows } from './engine-helpers.ts'
import {
  addAgent,
  newChat,
  say,
  settled,
  start,
  until,
  type Chat,
  type Joined,
} from './join-helpers.ts'

// The routes of today on a whole server in fake mode. The two engine calls are put in here, so that a test has the model and the places in its hand; `r4-join.test.ts` has them as the server joins them.

const LONG = 'word '.repeat(800)
type Writable = { -readonly [K in keyof AgentEngine]: AgentEngine[K] }

async function world(script: () => readonly FakeStep[] = () => answers('The goal, in short.')) {
  const joined = await start()
  await addAgent(joined)
  const { db, ingest, port } = joined.server
  const provider = new FakeProvider(() => script())
  const places = new Places(8)
  const closing = new AbortController()
  const errors: unknown[] = []
  const engine = port.engines.engineOfRun(null, 'helper') as Writable
  engine.compactSession = ({ agentId, sessionId, keepRecent = 2 }) =>
    compactByHand(
      {
        ...{ db, ingest, places, clock: realClock, provider: () => provider },
        ...{ windowOf: () => null, frozen: () => null, onError: (error) => errors.push(error) },
        priceCall: () => ({ kind: 'reported', usd: 0.5, priceVersion: null }),
      },
      { agentId, sessionId, keepRecent },
      closing.signal,
    )
  const facts = { window: 100_000, system: { persona: '', instructions: '' }, tools: [] }
  engine.sessionContext = (key) =>
    Promise.resolve(db.read((sqlite) => sessionContextOf(sqlite, { ...key, ...facts })))
  return { joined, db, provider, places, closing, errors }
}
const sessionOf = ({ server: { db } }: Joined, chat: Chat) =>
  String(
    rows(db, 'SELECT session_id FROM score_sessions WHERE job_id = ?', chat.id)[0]?.['session_id'],
  )
const compactUrl = (joined: Joined, chat: Chat) =>
  `/api/agents/helper/sessions/${sessionOf(joined, chat)}/compact`
const contextOf = async (joined: Joined, chat: Chat) =>
  SessionContextSnapshotSchema.parse(
    await joined.api('GET', `/api/agents/helper/sessions/${sessionOf(joined, chat)}/context`),
  )
const answered = ({ server: { db } }: Joined, commandId: string) =>
  until(() => {
    const found = rows(
      db,
      "SELECT data FROM events WHERE type = 'session.compacted' AND json_extract(data, '$.commandId') = ?",
      commandId,
    )
    return found.length > 0 && found.map((row) => JSON.parse(String(row['data'])) as unknown)
  })
/** The fake model reports the same number for every request, so what changes is read from the estimate. */
const messagesOf = ({ parts }: Awaited<ReturnType<typeof contextOf>>) =>
  parts!.find(({ kind }) => kind === 'conversation')?.tokens ?? 0
async function talk(joined: Joined, chat: Chat, turns: number) {
  for (let i = 0; i < turns; i += 1) await settled(joined, await say(joined, chat, `${i} ${LONG}`))
}

test('the button and the meter of today work for a Score agent; the same request twice makes one summary', async () => {
  const { joined, db, provider, errors } = await world()
  const chat = await newChat(joined)
  await talk(joined, chat, 4)
  const before = await contextOf(joined, chat)
  expect(before).toMatchObject({ window: 100_000, autoCompactAt: 80_000, compactions: 0 })
  expect(before.source).toBe('provider_usage_plus_estimate')
  expect(before.parts!.map(({ kind }) => kind)).toEqual(['system_prompt', 'conversation'])
  const totals = await joined.api('GET', '/api/agents/helper/context')

  const key = { 'idempotency-key': 'the-same' }
  const cookie = (
    await joined.server.app.inject({
      method: 'POST',
      url: '/api/session/pair',
      headers: { 'x-score-client': 'web' },
      payload: { token: joined.server.app.pairing.createToken() },
    })
  ).headers['set-cookie']!.toString().split(';')[0]!
  const press = () =>
    joined.server.app.inject({
      ...{ method: 'POST', url: compactUrl(joined, chat), payload: { keepRecent: 1 } },
      headers: { 'x-score-client': 'web', cookie, ...key },
    })
  const [one, two] = [await press(), await press()]
  expect([one.statusCode, two.statusCode]).toEqual([202, 202])
  expect(two.json()).toEqual(one.json())
  const { commandId } = one.json<{ commandId: string }>()
  expect(await answered(joined, commandId)).toMatchObject([
    {
      status: 'compacted',
      reason: null,
      keepRecent: 1,
      roomId: chat.roomId,
      before: { messages: 8 },
    },
  ])
  expect(provider.requests).toHaveLength(1)
  await until(() => compactingSessions.size === 0)

  const after = await contextOf(joined, chat)
  expect(after).toMatchObject({ source: 'local_estimate', compactions: 1 })
  expect(messagesOf(after)).toBeLessThan(messagesOf(before))
  // What the last answer used is still what the last answer used.
  expect(await joined.api('GET', '/api/agents/helper/context')).toEqual(totals)
  const again = await joined.api<{ commandId: string }>('POST', compactUrl(joined, chat), {})
  expect(await answered(joined, again.commandId)).toMatchObject([{ status: 'nothing' }])
  expect(rows(db, "SELECT 1 FROM score_entries WHERE role = 'summary'")).toHaveLength(1)
  expect(errors).toEqual([])
})

test('the kept reading goes when only the transcript changed', async () => {
  const { joined, db } = await world()
  const chat = await newChat(joined)
  await talk(joined, chat, 2)
  const before = await contextOf(joined, chat)
  // A rewind marks entries and ends no turn.
  db.sqlite
    .prepare(
      `UPDATE score_entries SET rewound_at = '2026-12-23T00:00:00.000Z'
       WHERE turn_id = (SELECT turn_id FROM score_entries ORDER BY seq DESC LIMIT 1)`,
    )
    .run()
  expect(messagesOf(await contextOf(joined, chat))).toBeLessThan(messagesOf(before))
})

test('R4-4c: a turn and a summary of one session never run at the same time, whichever comes first', async () => {
  const { joined, db, errors } = await world(() => [
    { wait: 15 },
    ...answers('The goal, in short.'),
  ])
  const seen = { accepted: 0, busy: 0, waited: 0, compacted: 0 }
  const act = fc.record({
    do: fc.constantFrom('say' as const, 'compact' as const),
    after: fc.constantFrom(0, 0, 3, 12),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(act, { minLength: 4, maxLength: 8 }), async (acts) => {
      const chat = await newChat(joined)
      await talk(joined, chat, 3)
      const work: Promise<unknown>[] = []
      for (const { do: what, after } of acts) {
        await new Promise((resolve) => setTimeout(resolve, after))
        if (what === 'say') {
          if (compactingSessions.size > 0) seen.waited += 1
          // The message is always taken (#48): its turn waits when the session is held.
          work.push(say(joined, chat, LONG).then((runId) => settled(joined, runId)))
        } else {
          const response = await joined.request('POST', compactUrl(joined, chat), { keepRecent: 1 })
          expect([202, 409]).toContain(response.statusCode)
          if (response.statusCode === 409) seen.busy += 1
          else {
            seen.accepted += 1
            work.push(answered(joined, response.json<{ commandId: string }>().commandId))
          }
        }
      }
      await Promise.all(work)
      await until(() => compactingSessions.size === 0)
      // The order of the events is the order of the writes.
      const events = rows(
        db,
        `SELECT json_extract(e.data, '$.id') AS id, json_extract(e.data, '$.status') AS status,
           r.score_turn_id IS NULL AS by_hand
         FROM events e JOIN runs r ON r.id = json_extract(e.data, '$.id')
         WHERE e.type = 'run.updated' AND r.session_id = ? ORDER BY e.seq`,
        sessionOf(joined, chat),
      )
      const open = new Map<unknown, unknown>()
      for (const { id, status, by_hand } of events) {
        if (status === 'running') open.set(id, by_hand)
        else open.delete(id)
        expect(open.size).toBeLessThanOrEqual(1)
        if (by_hand && status === 'completed') seen.compacted += 1
      }
      expect(open.size).toBe(0)
    }),
    { numRuns: 12 },
  )
  expect(errors).toEqual([])
  for (const count of Object.values(seen)) expect(count).toBeGreaterThan(0)
}, 60_000)

test('#34: a server that closes in the middle holds nothing, and the summary isn’t there', async () => {
  const { joined, db, closing, provider } = await world(() => [{ hang: true }])
  const chat = await newChat(joined)
  await talk(joined, chat, 4)
  const { commandId } = await joined.api<{ commandId: string }>(
    'POST',
    compactUrl(joined, chat),
    {},
  )
  await until(() => provider.requests.length === 1)
  // A page that lost the answer reads here whether one still comes.
  expect((await contextOf(joined, chat)).now).toBe('compacting')
  closing.abort()
  expect(await answered(joined, commandId)).toMatchObject([
    { status: 'failed', reason: 'compact_failed' },
  ])
  expect((await contextOf(joined, chat)).now).toBeNull()
  expect(compactingSessions.size).toBe(0)
  expect(
    rows(
      db,
      "SELECT status FROM runs WHERE runtime = 'score' AND score_turn_id IS NULL AND id NOT LIKE 'seed_%'",
    ),
  ).toEqual([{ status: 'interrupted' }])
  expect(rows(db, "SELECT 1 FROM score_entries WHERE role = 'summary'")).toEqual([])
  expect((await settled(joined, await say(joined, chat, 'still there?')))['status']).toBe(
    'completed',
  )
})
