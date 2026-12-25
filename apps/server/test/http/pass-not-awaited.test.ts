import { MessageSchema, RoomSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { onMentions } from '../helpers/on-mentions.ts'
import {
  createRoutingHelpers,
  startRoutingTest,
  stopRoutingTest,
  type RoutingTestState,
} from './routing-helpers.ts'

// NT-5b: a dispatcher pass lasts as long as agents talk, so no request and no listener waits for one, and no request
// answers with an error of a turn. Before, `dispatch()` gave every caller the pass that was running.

let state: RoutingTestState
let release: () => void
const { post, events } = createRoutingHelpers(() => state)
beforeEach(async () => {
  state = await startRoutingTest({ awaited: false })
  release = () => undefined
})
afterEach(async () => {
  release()
  await stopRoutingTest(state)
})

async function room(name: string): Promise<string> {
  const { id } = RoomSchema.parse(
    (await post('/api/rooms', { name, leadAgentId: 'builder' })).json(),
  )
  onMentions(state.db, id)
  return id
}
/** From here on a turn that starts keeps the pass busy until the test ends. */
function keepPassBusy() {
  const start = state.engine.startRun.bind(state.engine)
  const held = new Promise<void>((resolve) => (release = resolve))
  return vi.spyOn(state.engine, 'startRun').mockImplementation(async (req) => {
    await held
    return start(req)
  })
}
const WAITED = 'it waited for the pass'
const inTime = <T>(answer: Promise<T>) =>
  Promise.race([
    answer,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(WAITED)), 5000)),
  ])

test('while a pass goes on, a message, Stop, End, a retry, a summary and a turn limit are answered at once', async () => {
  const other = await room('other')
  const made = await post(`/api/rooms/${other}/messages`, { text: 'before' })
  await state.app.turnsIdle!()
  await state.scheduler.advance(2400)
  await state.app.turnsIdle!()
  const { jobId } = MessageSchema.parse(made.json().message)
  const reply = state.db.sqlite
    .prepare("SELECT id FROM messages WHERE room_id = ? AND author_kind = 'agent'")
    .get(other) as { id: string }
  const start = keepPassBusy()
  await inTime(post(`/api/rooms/${state.roomId}/messages`, { text: 'talk on' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))

  const sent = await inTime(post(`/api/rooms/${other}/messages`, { text: 'mine' }, 'once'))
  expect(sent.statusCode).toBe(200)
  expect(sent.json().message).toMatchObject({
    roomId: other,
    parts: [{ kind: 'text', text: 'mine' }],
  })
  const named = `job_${'1'.repeat(24)}`
  state.db.sqlite
    .prepare(
      `INSERT INTO jobs (id, room_id, title, session_scheme, created_at, updated_at)
       VALUES (?, ?, 'Named', 'job', '2026-12-22T00:00:00.000Z', '2026-12-22T00:00:00.000Z')`,
    )
    .run(named, other)
  const paths: [string, object, number][] = [
    [`/api/jobs/${jobId}/stop`, {}, 200],
    [`/api/rooms/${other}/messages/${reply.id}/retry`, {}, 202],
    [`/api/jobs/${named}/end`, {}, 200],
    [`/api/rooms/${other}/summary`, {}, 202],
  ]
  for (const [path, body, status] of paths)
    expect([path, (await inTime(post(path, body))).statusCode]).toEqual([path, status])
  const limit = state.app.inject({
    method: 'PATCH',
    url: `/api/jobs/${jobId}`,
    headers: state.headers,
    payload: { jobTurnLimit: 5 },
  })
  expect((await inTime(limit)).statusCode).toBe(200)
  // Still the one turn of the first room: nobody waited for it.
  expect(start).toHaveBeenCalledTimes(1)
})

test('while a pass goes on, a reply that completes doesn’t hold back the events after it', async () => {
  const start = keepPassBusy()
  await inTime(post(`/api/rooms/${state.roomId}/messages`, { text: 'talk on' }))
  await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  for (let at = 0; at < 3; at++)
    await state.ingest.submit({
      source: 'test',
      identity: `done-${at}`,
      apply: () => [
        { type: 'message.completed', data: { roomId: state.roomId, messageId: `m${at}` } },
      ],
    })
  await inTime(state.ingest.flushListeners())
  expect(events().filter((event) => event.type === 'message.completed')).toHaveLength(3)
})

test('a turn that can’t start is never another request’s answer, nor its own message’s', async () => {
  const other = await room('other')
  vi.spyOn(state.engine, 'startRun').mockRejectedValue(new Error('admission unavailable'))
  const answers = await Promise.all([
    post(`/api/rooms/${state.roomId}/messages`, { text: 'first' }, 'a'),
    post(`/api/rooms/${other}/messages`, { text: 'second' }, 'b'),
  ])
  expect(answers.map((answer) => answer.statusCode)).toEqual([200, 200])
  await state.app.turnsIdle!()
  // The receipt keeps the same answer.
  const again = await post(`/api/rooms/${other}/messages`, { text: 'second' }, 'b')
  expect(again.body).toBe(answers[1].body)
  expect(state.db.sqlite.prepare('SELECT state FROM message_runs').all()).toEqual([
    { state: 'pending' },
    { state: 'pending' },
  ])
})
