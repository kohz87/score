import { RoomDeletePlanSchema } from '@score/contract'
import { expect, test } from 'vitest'
import {
  db,
  finished,
  launches,
  request,
  setupCodingRuntime,
} from '../runtimes/coding-runtime-helpers.ts'
import {
  errorOf,
  newGoal,
  press,
  read,
  roomWithOutsider as setup,
  runner,
  write as say,
} from './room-helpers.ts'

// Decision 257, through the whole app: a goal belongs to one chat of a room, with its members on the card.

setupCodingRuntime()

test('its coding members are on the card, and somebody from outside for this goal only', async () => {
  const room = await setup()
  const { id } = await newGoal(room, '@outsider /goal Tidy the list')
  const goal = await read(id)
  expect(goal.orders).toMatchObject({ starts: 'coder', added: ['outsider', 'mason'] })
  expect(goal.room).toMatchObject({ members: ['lead', 'coder', 'mason'], left: null })
  expect(goal.room!.cannot).toHaveLength(1)
  // It never becomes a member of the room.
  const stored = db.sqlite.prepare('SELECT members FROM rooms WHERE id = ?').get(room)!
  expect(stored['members']).not.toContain('outsider')
  // The lead starts when it can.
  await press(id, 'end')
  db.sqlite.prepare("UPDATE rooms SET lead_agent_id = 'mason' WHERE id = ?").run(room)
  const next = await newGoal(room)
  expect((await read(next.id)).orders).toMatchObject({ starts: 'mason', added: ['coder'] })
})

test('one goal in a chat; what is written there goes to it, and the other chats are free', async () => {
  const room = await setup()
  const { id, message } = await newGoal(room)
  expect((await press(id, 'start', { version: 1 })).statusCode).toBe(200)
  const second = await say(room, '/goal Another')
  expect([second.statusCode, errorOf(second)]).toEqual([409, 'This chat has a goal already. End it first, or use its card.']) // prettier-ignore
  const before = launches
  const wrote = await say(room, '@mason Use green')
  expect(wrote.json()).toMatchObject({ routedTo: [] })
  const words = db.sqlite.prepare('SELECT text FROM goal_words WHERE goal_id = ?').all(id)
  expect(words).toEqual([{ text: '@mason Use green' }])
  expect(launches).toBe(before)
  const made = await request('POST', `/api/rooms/${room}/jobs`, { title: 'Another chat' })
  expect(made.statusCode, made.body).toBeLessThan(300)
  const other = made.json<{ id?: string; job?: { id: string } }>()
  const jobId = other.id ?? other.job!.id
  expect((await say(room, '@mason Hello', { jobId })).statusCode).toBe(200)
  await finished()
  expect(launches).toBe(before + 1)
  // It can have a goal of its own.
  const own = await newGoal(room, '/goal Another', { jobId })
  expect((await read(own.id)).jobId).toBe(jobId)
  expect((await read(id)).messageId).toBe(message.id)
})

test('words without a name reach the goal too in a room that has no lead', async () => {
  const room = await setup()
  db.sqlite.prepare('UPDATE rooms SET lead_agent_id = NULL WHERE id = ?').run(room)
  const { id } = await newGoal(room)
  await press(id, 'start', { version: 1 })
  const wrote = await say(room, 'Use green')
  expect(wrote.json()).toMatchObject({ routedTo: [] })
  const words = db.sqlite.prepare('SELECT text FROM goal_words WHERE goal_id = ?').all(id)
  expect(words).toEqual([{ text: 'Use green' }])
  // Over again, they need somebody.
  await press(id, 'end')
  expect(errorOf(await say(room, 'Use green'))).toBe('This room has no agent to receive messages.')
})

test('it doesn’t start while an agent is at work in the chat', async () => {
  const room = await setup()
  await say(room, '@mason Hello')
  await finished()
  const { id } = await newGoal(room)
  const turn = db.sqlite.prepare("SELECT turn_id FROM message_runs WHERE agent_id = 'mason'").get()! // prettier-ignore
  db.sqlite.prepare("UPDATE message_runs SET state = 'active' WHERE turn_id = ?").run(String(turn['turn_id'])) // prettier-ignore
  const refused = await press(id, 'start', { version: 1 })
  expect([refused.statusCode, errorOf(refused)]).toEqual([409, 'Agents are still at work in this chat. Wait for them or stop them, then press Start.']) // prettier-ignore
  db.sqlite.prepare("UPDATE message_runs SET state = 'completed'").run()
  expect((await press(id, 'start', { version: 1 })).statusCode).toBe(200)
})

test('the room can’t be deleted meanwhile; whoever starts may leave, and another takes over', async () => {
  const room = await setup()
  const { id, message } = await newGoal(room)
  await press(id, 'start', { version: 1 })
  const plan = RoomDeletePlanSchema.parse((await request('GET', `/api/rooms/${room}/delete-plan`)).json()) // prettier-ignore
  expect(plan).toMatchObject({ blocked: 'goal', goal: { messageId: message.id } })
  const refused = await request('DELETE', `/api/rooms/${room}`, { confirmName: plan.name })
  expect(refused.statusCode).toBeGreaterThanOrEqual(400)
  expect(db.sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(room)).toBeDefined()
  const out = await request('PATCH', `/api/rooms/${room}`, { members: ['lead', 'mason'] })
  expect(out.statusCode, out.body).toBe(200)
  expect(await read(id)).toMatchObject({ state: 'paused', room: { left: { agentId: 'coder', from: 'room' } } }) // prettier-ignore
  expect((await press(id, 'go-on')).statusCode).toBe(409)
  runner.wake.mockClear()
  expect((await press(id, 'take-over', { agentId: 'outsider' })).statusCode).toBe(409)
  expect((await press(id, 'take-over', { agentId: 'mason' })).statusCode).toBe(200)
  expect(await read(id)).toMatchObject({ orders: { starts: 'mason' }, room: { left: null } })
  expect(runner.wake.mock.calls).toEqual([[id]])
})
