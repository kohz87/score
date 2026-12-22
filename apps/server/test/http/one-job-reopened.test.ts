import { randomUUID } from 'node:crypto'
import { QUEUE_TICK_MS } from '../../src/http/one-job.ts'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { deleteRoom } from '../../src/domain/room-delete.ts'
import { holdRoomUntil, releaseRoom, rewindingRooms } from '../../src/domain/room-rewinding.ts'
import { takeCall } from '../../src/domain/triggers/queue.ts'
import type { WorkKind } from '../../src/domain/work/kinds.ts'
import { takeCall as takeWork } from '../../src/domain/work/queue.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { TRIGGER, storeTrigger } from '../domain/work/work-helpers.ts'
import { startRoutingTest, stopRoutingTest, type RoutingTestState } from './routing-helpers.ts'

// RT.R5-2, the join: a call that waits in Next up starts when its chat takes work again, not only when a job ends.

let state: RoutingTestState
const AT = '2026-10-24T09:00:00.000Z'
const source = {
  ...{ app: 'Portal', ref: '1', title: null, link: null, triggerId: TRIGGER },
  missing: [],
}
/** Makes the clock of the 30-second look the test's own; everything else goes on in real time. */
let look: () => void
beforeEach(async () => {
  const { setInterval: real } = globalThis
  const spy = vi.spyOn(globalThis, 'setInterval').mockImplementation(((
    run: () => void,
    ms?: number,
  ) => {
    if (ms === QUEUE_TICK_MS) look = run
    return real(run, ms)
  }) as typeof setInterval)
  state = await startRoutingTest()
  spy.mockRestore()
  const { db, roomId } = state
  storeTrigger(db, TRIGGER, AT)
  db.sqlite.prepare("UPDATE rooms SET routing = 'exchanges' WHERE id = ?").run(roomId)
})
afterEach(async () => {
  rewindingRooms.clear()
  await stopRoutingTest(state)
})

const waiting = () => state.db.sqlite.prepare('SELECT id FROM room_queue').all().length
/** A job runs, a call waits behind it, and the job is over without anybody having heard (what a closed chat makes of it). */
function waitingCall() {
  const { db, roomId } = state
  const { sqlite } = db
  db.tx(() => {
    const { job } = createJob(sqlite, roomId, 'Running', AT)
    const taken = takeCall(
      sqlite,
      {
        ...{ team: roomId, triggerId: TRIGGER, webhookId: '1', title: 'Work' },
        source,
        opening: 'Do it.',
      },
      AT,
    )
    expect(taken.started).toBe(false)
    sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(job.id)
  })
}
const started = () => vi.waitFor(() => expect(waiting()).toBe(0), { timeout: 4_000 })
const patch = (payload: object) =>
  state.app.inject({
    ...{ method: 'PATCH', url: `/api/rooms/${state.roomId}`, headers: state.headers, payload },
  })

test('after a rewind, and after the hold of one that nobody answered', async () => {
  const { sqlite } = state.db
  waitingCall()
  rewindingRooms.add(state.roomId)
  releaseRoom(sqlite, state.roomId)
  await started()

  sqlite.exec("UPDATE jobs SET state = 'closed' WHERE is_default = 0")
  sqlite.exec('DELETE FROM trigger_calls')
  waitingCall()
  holdRoomUntil(sqlite, state.roomId, Date.now() + 30)
  await started()
})

test('a rewind that is refused lets the chat go on as well', async () => {
  waitingCall()
  const answer = await state.app.inject({
    method: 'POST',
    url: `/api/rooms/${state.roomId}/messages/${randomUUID()}/rewind`,
    headers: state.headers,
    payload: { mode: 'delete' },
  })
  expect(answer.statusCode).toBeGreaterThanOrEqual(400)
  expect(rewindingRooms.size).toBe(0)
  await started()
})

test('after an unarchive, and not while it is archived', async () => {
  waitingCall()
  expect((await patch({ archived: true })).statusCode).toBe(200)
  expect((await patch({ pinned: true })).statusCode).toBe(200)
  expect(waiting()).toBe(1)
  expect((await patch({ archived: false })).statusCode).toBe(200)
  await started()
})

test('while Score holds all agent work nothing starts; once it no longer does, the call goes on', async () => {
  let hold: string | null = 'Hermes is being updated.'
  Object.assign(state.port, { executionHold: () => hold })
  waitingCall()
  releaseRoom(state.db.sqlite, state.roomId)
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect(waiting()).toBe(1)
  hold = null
  await started()
})

// Fixed bug: only the end of a job, a new call or a restart looked at the queue.
test('every 30 seconds each room with a waiting call is looked at: a lead that became ready starts it', async () => {
  const { sqlite } = state.db
  expect(QUEUE_TICK_MS).toBe(30_000)
  waitingCall()
  const lead = (is: string) =>
    sqlite
      .prepare(
        `INSERT INTO agent_lifecycle (agent_id, incarnation_id, state)
         SELECT lead_agent_id, ?3, ?1 FROM rooms WHERE id = ?2
         ON CONFLICT (agent_id) DO UPDATE SET state = ?1`,
      )
      .run(is, state.roomId, randomUUID())
  const keys = () => sqlite.prepare("SELECT 1 FROM ingest_keys WHERE source = 'triggers'").all()
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50))
  const before = keys().length
  lead('setting_up')
  look()
  await settled()
  sqlite.prepare('UPDATE rooms SET archived = 1 WHERE id = ?').run(state.roomId)
  look()
  await settled()
  sqlite.prepare('UPDATE rooms SET archived = 0 WHERE id = ?').run(state.roomId)
  // A look that finds nothing to do leaves nothing behind.
  expect([waiting(), keys().length]).toEqual([1, before])
  lead('ready')
  look()
  await started()
})

test('a chat that is deleted tells the fire or task whose call waited there', () => {
  const { db, roomId } = state
  const told: unknown[] = []
  const kind: WorkKind = {
    wanted: () => ({ agentId: 'builder', spendCapUsd: null }),
    started: () => [],
    dropped: (_, call, why) => {
      told.push([call.startedBy, call.callId, why])
      return []
    },
  }
  const kinds = { schedule: kind, task: kind }
  const { name } = db.sqlite.prepare('SELECT name FROM rooms WHERE id = ?').get(roomId) as {
    name: string
  }
  db.tx((sqlite) => {
    sqlite.prepare('UPDATE rooms SET members = \'["lead","builder"]\' WHERE id = ?').run(roomId)
    createJob(sqlite, roomId, 'Running', AT)
    for (const [work, startedBy] of [
      ['schedule', 'rj_1'],
      ['task', 'st_1'],
    ] as const) {
      const call = { kind: work, startedBy, callId: '1', roomId, title: 'Work', opening: 'Do it.' }
      const terms = { agentId: 'builder', spendCapUsd: null }
      const taken = takeWork(sqlite, { ...call, ...terms, source }, AT, { kinds })
      expect(taken.started).toBe(false)
    }
    deleteRoom(sqlite, roomId, name, AT, { kinds })
  })
  const why = { by: 'score', reason: 'Its chat was deleted.' }
  expect(told).toEqual([
    ['rj_1', '1', why],
    ['st_1', '1', why],
  ])
  expect(waiting()).toBe(0)
})
