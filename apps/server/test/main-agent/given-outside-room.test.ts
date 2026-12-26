import { MessageSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { toldOfOutsiders } from '../../src/domain/not-in-room.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// Decisions 230 and 233 together: given work goes on where its agent isn't in the giver's room, and nothing says "isn't in this
// room" of whoever gave it. Any other mention of an outsider follows 233: a line, and no turn. `coder` is a coding program, and in
// no room at all.

let w: HomeWorld
beforeEach(() => {
  w = homeWorld()
  w.engine('score')
  storeAgent(w.db, 'coder', 'claude-code')
  const { sqlite } = w.db
  sqlite
    .prepare("INSERT INTO agents_proj (id, detail) VALUES ('coder', ?)")
    .run('{"runtime":"claude-code"}')
  sqlite
    .prepare(
      "INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('coder', ?, 'ready')",
    ) // prettier-ignore
    .run(crypto.randomUUID())
})
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})

const turnRow = (turn: Running) =>
  w.db.sqlite.prepare('SELECT * FROM message_runs WHERE turn_id = ?').get(turn.turnId) as {
    turn_id: string
    room_id: string
    agent_id: string
    job_id: string
    message_id: string
  }
/** Who the lines under its reply say isn't there. */
const outside = (turn: Running) => {
  const row = w.db.sqlite.prepare('SELECT parts FROM messages WHERE id = ?').get(turnRow(turn).message_id)! // prettier-ignore
  return MessageSchema.shape.parts
    .parse(JSON.parse(String(row['parts'])))
    .flatMap((part) => (part.kind === 'notice' && part.code === 'not_in_room' ? part.outside! : []))
}
const roomOf = (turn: Running) =>
  w.db.sqlite.prepare('SELECT id, role, lead_agent_id FROM rooms WHERE id = ?').get(turnRow(turn).room_id) // prettier-ignore
const members = () =>
  JSON.parse(
    String(w.db.sqlite.prepare("SELECT members FROM rooms WHERE id = 'team'").get()!['members']),
  ) as string[]

/** `lead` leads a job in the room and gives work to somebody who isn't there. */
async function given(title = 'Look it up') {
  const { job } = w.db.tx((tx) => createJob(tx, 'team', 'Together', w.tick()))
  w.h.ask('lead', 'Lead it')
  w.db.sqlite.prepare("UPDATE message_runs SET job_id = ? WHERE state = 'pending'").run(job.id)
  w.db.sqlite.prepare("UPDATE jobs SET state = 'working' WHERE id = ?").run(job.id)
  const [lead] = w.dispatch()
  const made = (await w.make(lead!, { title, assignee: 'coder' })) as {
    id: string
    startsByItself: boolean
  }
  expect(made.startsByItself).toBe(true)
  w.end(lead!, 'completed', 'I wait.')
  await w.wake()
  const work = w.dispatch().find(({ agentId }) => agentId === 'coder')!
  return { id: made.id, work }
}

test('it runs in the agent’s own chat, ends, and leaves the room as it was', async () => {
  const before = members()
  const { id, work } = await given()
  expect(roomOf(work)).toMatchObject({ role: 'direct', lead_agent_id: 'coder' })
  w.say(work, 'finish', 'Found it.')
  w.end(work, 'completed', 'Found it.')
  await w.wake()
  expect(w.status(id)).toBe('done')
  expect(outside(work)).toEqual([])
  expect(members()).toEqual(before)
})

test('a word to the giver is no mention of an outsider, and one to anybody else is', async () => {
  const { id, work } = await given()
  // Nothing clear is said, so the task goes on being its job.
  w.end(work, 'completed', '@lead I have the first half. @designer should see it.')
  expect(w.status(id)).toBe('running')
  expect(outside(work)).toEqual(['designer'])
  const next = { ...turnRow(work), turn_id: 'the next one' }
  const told = toldOfOutsiders(w.db.sqlite, next)
  expect(told).toContain('designer isn’t in this room')
  expect(told).not.toContain('lead')
  await w.wake()
  // Neither of them got a turn by being named.
  expect(w.dispatch().map(({ agentId }) => agentId)).not.toContain('designer')
})

test('given from the main agent’s own chat it is the same, and what came of it goes back there', async () => {
  w.talk('lead', 'Get it done')
  w.dispatch()
  const lead = w.leads()!
  await w.give(lead, { title: 'Look', agentId: 'coder' })
  w.end(lead)
  await w.wake()
  const work = w.dispatch()[0]!
  w.say(work, 'finish', 'Found it.')
  w.end(work, 'completed', '@lead here it is. @reviewer may read it.')
  expect(outside(work)).toEqual(['reviewer'])
  await w.wake()
  expect(w.told()).toHaveLength(1)
})

test('a name in the text of a task starts nobody and gets no line', async () => {
  const { work } = await given('Ask @reviewer and @designer about it')
  expect(w.dispatch()).toEqual([])
  w.end(work, 'completed', 'Done.')
  expect(outside(work)).toEqual([])
  const asked = w.db.sqlite
    .prepare("SELECT 1 FROM message_runs WHERE agent_id IN ('reviewer', 'designer')")
    .all()
  expect(asked).toEqual([])
})

test('in a room’s own task a named outsider gets the line of decision 233 and no turn', async () => {
  const task = w.create({ title: 'Mine', assignee: 'builder', roomId: 'other' })
  await w.wake()
  const [turn] = w.dispatch()
  w.end(turn!, 'completed', '@coder please look. @reviewer too.')
  expect(outside(turn!)).toEqual(['coder'])
  await w.wake()
  expect(w.tasks().map(({ id }) => id)).toEqual([task.id])
  expect(w.dispatch().map(({ agentId }) => agentId)).not.toContain('coder')
})
