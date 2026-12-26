import { afterEach, beforeEach, expect, test } from 'vitest'
import { deleteRoom } from '../../../src/domain/room-delete.ts'
import { rewindingRooms } from '../../../src/domain/room-rewinding.ts'
import { modelForTurn, setChatModel } from '../../../src/domain/chat-models.ts'
import { listQueue, skipQueued, startQueued, takeCall } from '../../../src/domain/work/queue.ts'
import { startWork, type WorkCall } from '../../../src/domain/work/start-work.ts'
import { TRIGGER, workWorld, type WorkWorld } from './work-helpers.ts'

// RT.R5-2: what starting work writes, in a group chat and in a Direct chat, and when it is refused.

let w: WorkWorld
beforeEach(() => {
  w = workWorld()
  w.jobs.set('rj_1', { agentId: 'builder', on: true })
  w.tasks.set('st_1', { agentId: 'builder', status: 'ready', tries: 0 })
  w.tasks.set('st_2', { agentId: 'reviewer', status: 'ready', tries: 0 })
})
afterEach(() => {
  rewindingRooms.clear()
  w.close()
})

const fire = (roomId: string, callId = 'd1') => w.call('schedule', 'rj_1', callId, roomId)
const KINDS = ['trigger', 'schedule', 'task'] as const
const callOf = (kind: (typeof KINDS)[number], roomId = 'team', callId = '1') =>
  w.call(kind, { trigger: TRIGGER, schedule: 'rj_1', task: 'st_1' }[kind], callId, roomId)
const count = (table: string) =>
  (w.db.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
const turnOf = (messageId: string) =>
  w.db.sqlite.prepare('SELECT * FROM message_runs WHERE chain_id = ?').get(messageId)
const start = (call: WorkCall) =>
  w.db.tx((sqlite) => startWork(sqlite, call, w.tick(), { kinds: w.kinds }))

test('in a group chat the work gets a job of its own, without a cap unless a person set one', () => {
  const made = start(fire('team'))
  const job = w.db.sqlite.prepare('SELECT * FROM jobs WHERE id = ?').get(made.jobId)!
  expect(job).toMatchObject({ is_default: 0, spend_cap_usd: null, title: 'Work d1' })
  expect(JSON.parse(String(job.source))).toMatchObject({ kind: 'schedule', triggerId: 'rj_1' })
  expect(turnOf(made.messageId)).toMatchObject({ agent_id: 'builder', hop: 0, job_id: made.jobId })
  w.stop(made.jobId)
  const capped = start({ ...fire('team', 'd2'), spendCapUsd: 2 })
  expect(
    w.db.sqlite.prepare('SELECT spend_cap_usd FROM jobs WHERE id = ?').get(capped.jobId),
  ).toEqual({ spend_cap_usd: 2 })
})

test("a person's words are the opening message as they are", () => {
  const opening = 'Use token=fixture-value-1234567890 for the test server.'
  const { messageId } = start({ ...fire('team'), opening })
  const row = w.db.sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(messageId)!
  expect(JSON.parse(String(row.parts))).toEqual([{ kind: 'text', text: opening }])
})

test('a pinned model goes with the turn; the chat’s own choice neither wins nor changes', () => {
  const chosen = { model: 'chat-model', provider: null, label: 'Chat model' }
  setChatModel(w.db.sqlite, 'team', 'builder', chosen, w.tick())
  const model = { model: 'pinned-model', provider: 'vendor' }
  const { messageId } = start({ ...fire('team'), model })
  const { turn_id } = turnOf(messageId)!
  modelForTurn(w.db.sqlite, { roomId: 'team', agentId: 'builder', turnId: String(turn_id) })
  expect(turnOf(messageId)).toMatchObject({ model: 'pinned-model', provider: 'vendor' })
  expect(w.db.sqlite.prepare('SELECT model FROM chat_models').all()).toEqual([
    { model: 'chat-model' },
  ])
})

test('a Direct chat: a job of its own only for a task, no queue, and the talk around the work belongs to neither', () => {
  const talk = (text: string) => {
    w.h.ask('builder', text)
    w.db.sqlite.exec("UPDATE messages SET room_id = 'dm', job_id = NULL WHERE id LIKE 'm%'")
    w.db.sqlite.exec(`UPDATE message_runs SET room_id = 'dm',
      job_id = (SELECT id FROM jobs WHERE room_id = 'dm') WHERE parent_message_id LIKE 'm%'`)
  }
  const jobs = count('jobs')
  talk('Before.')
  const first = w.take(fire('dm'))
  talk('During.')
  const second = w.take(callOf('task', 'dm'))
  talk('After.')
  expect([first.started, second.started]).toEqual([true, true])
  expect([count('jobs'), w.waiting('dm').length]).toEqual([jobs + 1, 0])
  const [fired, tasked] = w.begun
  // The schedule goes on in the chat's thread; the task has nothing of the talk there (RT.U5-6).
  const isThread = (jobId: string) =>
    w.db.sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(jobId)!['is_default']
  expect([isThread(fired!.jobId), isThread(tasked!.jobId)]).toEqual([1, 0])
  for (const work of w.begun)
    expect(
      w.db.sqlite.prepare('SELECT input FROM message_runs WHERE chain_id = ?').all(work.messageId),
    ).toEqual([{ input: `Do ${work.key}.` }])
  // One after another, in the order they came.
  expect(w.h.pending().map((turn) => turn.input)).toEqual([
    ...['Before.', 'Do rj_1/d1.', 'During.', 'Do st_1/1.', 'After.'],
  ])
  const own = w.db.sqlite.prepare('SELECT source, spend_cap_usd FROM jobs WHERE id = ?')
  expect(own.get(fired!.jobId)).toEqual({ source: null, spend_cap_usd: null })
})

test('a spending limit in a Direct chat and an agent that isn’t in the chat are refused', () => {
  expect(() => w.take({ ...fire('dm'), spendCapUsd: 1 })).toThrow(
    'A spending limit needs a group chat.',
  )
  expect(() => w.take(w.call('task', 'st_2', '1', 'dm'))).toThrow('This agent isn’t in that chat.')
  // Also when the call would only have to wait.
  w.db.sqlite.exec(`UPDATE rooms SET members = '["lead"]' WHERE id = 'team'`)
  w.take(callOf('trigger'))
  expect(() => w.take(fire('team'))).toThrow('This agent isn’t in that chat.')
  expect([count('room_queue'), w.begun.length]).toEqual([0, 1])
})

test.each(KINDS)('%s: an archived, deleted or held chat starts nothing and says why', (kind) => {
  const before = ['jobs', 'messages', 'message_runs', 'room_queue'].map(count)
  const call = callOf(kind)
  w.db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE id = 'team'")
  expect(() => w.take(call)).toThrow('This chat is archived.')
  w.db.sqlite.exec("UPDATE rooms SET archived = 0 WHERE id = 'team'")
  expect(() => w.take({ ...call, roomId: 'gone' })).toThrow('Couldn’t find that room.')
  const held = { kinds: w.kinds, hold: 'This is a copy of another home.' }
  expect(() => takeCall(w.db.sqlite, call, w.tick(), held)).toThrow(held.hold)
  expect(['jobs', 'messages', 'message_runs', 'room_queue'].map(count)).toEqual(before)
  expect(w.take(call).started).toBe(true)
})

// Fixed bug: such a call was refused, and a sender that doesn't send twice lost it.
test.each(
  KINDS.flatMap((kind) => ['team', 'dm'].map((room) => [kind, room] as const)).filter(
    // A trigger's work is a team's.
    ([kind, room]) => kind !== 'trigger' || room === 'team',
  ),
)(
  '%s: a call that comes while the chat %s is being rewound waits, and starts after it',
  (kind, room) => {
    rewindingRooms.add(room)
    expect(() => startWork(w.db.sqlite, callOf(kind, room), w.tick(), { kinds: w.kinds })).toThrow(
      'This chat is being rewound.',
    )
    expect(w.take(callOf(kind, room)).started).toBe(false)
    expect([w.waiting(room).length, w.begun.length, w.next(room).started]).toEqual([1, 0, false])
    rewindingRooms.clear()
    expect(w.next(room).started).toBe(true)
    expect([w.waiting(room).length, w.begun.length]).toEqual([0, 1])
  },
)

test('all that waited for the rewind of a Direct chat starts at once, in order, also with a new call', () => {
  const wait = () => {
    rewindingRooms.add('dm')
    for (const id of ['d1', 'd2']) w.take(fire('dm', `${id}-${w.begun.length}`))
    rewindingRooms.clear()
  }
  wait()
  expect(w.next('dm').started).toBe(true)
  wait()
  expect(w.take(fire('dm', 'd3')).started).toBe(true)
  expect(w.waiting('dm')).toEqual([])
  expect(w.begun.map(({ key }) => key)).toEqual([
    ...['rj_1/d1-0', 'rj_1/d2-0', 'rj_1/d1-2', 'rj_1/d2-2', 'rj_1/d3'],
  ])
})

test('what waits in a chat that is archived, rewound or held stays there, and starts afterwards', () => {
  const first = w.take(callOf('trigger'))
  w.take(fire('team'))
  rewindingRooms.add('team')
  if (first.started) w.stop(first.jobId)
  expect([w.begun.length, w.waiting('team').length]).toEqual([1, 1])
  rewindingRooms.clear()
  w.db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE id = 'team'")
  expect(w.next('team')).toEqual({ started: false, drafts: [] })
  w.db.sqlite.exec("UPDATE rooms SET archived = 0 WHERE id = 'team'")
  const held = { kinds: w.kinds, hold: 'Held.' }
  expect(startQueued(w.db.sqlite, 'team', w.tick(), held).started).toBe(false)
  expect(w.next('team').started).toBe(true)
})

test('a deleted chat takes its waiting calls with it', () => {
  w.db.sqlite.exec("UPDATE rooms SET role = 'room' WHERE id = 'team'")
  const first = w.take(callOf('trigger'))
  w.take(fire('team'))
  if (first.started)
    w.db.tx((sqlite) =>
      sqlite.exec("UPDATE jobs SET state = 'closed', closed_at = created_at WHERE is_default = 0"),
    )
  w.db.sqlite.exec("UPDATE message_runs SET state = 'failed'")
  w.db.tx((sqlite) => deleteRoom(sqlite, 'team', '#team', w.tick()))
  expect(count('room_queue')).toBe(0)
  expect(w.next('team')).toEqual({ started: false, drafts: [] })
  expect(w.begun).toHaveLength(1)
})

test.each(KINDS)('%s: skipped in Next up, it does not come back by itself', (kind) => {
  const first = w.take(w.call('trigger', TRIGGER, 'w0', 'team'))
  w.take(callOf(kind))
  const [item] = listQueue(w.db.sqlite, 'team')
  expect(item).toMatchObject({ title: 'Work 1', source: { app: kind } })
  w.db.tx((sqlite) => skipQueued(sqlite, 'team', item!.id, w.tick(), { kinds: w.kinds }))
  if (first.started) w.stop(first.jobId)
  expect(w.next('team').started).toBe(false)
  expect(w.begun).toHaveLength(1)
  expect([...w.dropped.values()]).toEqual(['skipped'])
  if (kind === 'task') {
    expect(w.tasks.get('st_1')!.status).toBe('todo')
    expect(() => w.take(callOf('task'))).toThrow('Not ready any more.')
  }
  if (kind === 'trigger')
    expect(
      w.db.sqlite.prepare("SELECT job_id FROM trigger_calls WHERE webhook_id = '1'").all(),
    ).toEqual([{ job_id: null }])
})

test('a call that waited runs on what its job says now, and one whose agent left is dropped with the reason', () => {
  const first = w.take(callOf('trigger'))
  w.jobs.set('rj_2', { agentId: 'designer', on: true })
  w.take(w.call('schedule', 'rj_2', 'd1', 'team'))
  w.take(fire('team'))
  w.db.sqlite.exec(`UPDATE rooms SET members = '["lead","builder","reviewer"]' WHERE id = 'team'`)
  w.jobs.get('rj_1')!.agentId = 'reviewer'
  if (first.started) w.stop(first.jobId)
  expect(w.dropped.get('rj_2/d1')).toBe('This agent isn’t in that chat.')
  expect(turnOf(w.begun[1]!.messageId)).toMatchObject({ agent_id: 'reviewer' })
})

test('the lead of a chat is in it, also when the list of members leaves it out', () => {
  w.db.sqlite.exec(`UPDATE rooms SET members = '[]' WHERE id = 'team'`)
  w.jobs.set('rj_lead', { agentId: 'lead', on: true })
  expect(w.take(w.call('schedule', 'rj_lead', 'd1', 'team')).started).toBe(true)
})

test('other work never takes a chat for a lead that isn’t there', () => {
  w.db.sqlite.exec("UPDATE rooms SET lead_agent_id = NULL WHERE id = 'team'")
  expect(() => w.take({ ...fire('team'), agentId: null })).toThrow('This chat has no lead')
  expect(w.active('team')).toEqual([])
})

test('a lead that isn’t ready holds up its own waiting call only; the next one waits behind it, whole', () => {
  const first = w.take(callOf('trigger', 'team', 'w1'))
  w.take(callOf('trigger', 'team', 'w2'))
  w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'setting_up' WHERE agent_id = 'lead'")
  if (first.started) expect(() => w.stop(first.jobId)).toThrow('isn’t ready for new work yet')
  expect(w.take(fire('team')).started).toBe(false)
  expect(w.waiting('team').map((row) => row.webhook_id)).toEqual(['w2', 'd1'])
  expect(w.active('team')).toEqual([])
})
