import { afterEach, expect, test } from 'vitest'
import { roomDeletePlan, deleteRoom } from '../../src/domain/room-delete.ts'
import { endGoalsOf } from '../../src/domain/goals/at-work.ts'
import { startedGoals } from '../../src/domain/goals/view.ts'
import { lineOf, waitingRows } from '../../src/domain/what-waits.ts'
import { goalRow, newestOrders } from '../../src/domain/goals/store.ts'
import { goalsTold } from '../../src/domain/goals/told-in-chat.ts'
import { roomForGoal } from '../../src/domain/goals/work/room.ts'
import { goalProjectId } from '../../src/domain/workspaces.ts'
import { AT, see } from './helpers.ts'
import { ask, said, seen, world, type World } from './work-helpers.ts'

// Decision 257: a goal in a room. Its agents are those on the card, whoever joins or stays.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const FIVE = { end: { kind: 'rounds' as const, rounds: 5 } }
const inRoom = (orders = {}, members = ['atlas', 'birch', 'cedar'], start = true) =>
  world({ ...FIVE, ...orders }, start, [], { members })
const view = () => seen(w).view
const roomId = () => goalRow(w.sqlite, w.id).room_id

test('it says who is in the room, who can’t work on it and whose folder it is', async () => {
  w = await inRoom({}, ['atlas', 'cedar'], false)
  const { room, offers } = view()
  expect(room).toMatchObject({ members: ['atlas', 'cedar'], cannot: ['cedar'], left: null })
  expect(offers.agents.map(({ agentId }) => agentId).sort()).toEqual(['atlas', 'birch'])
  expect(room!.folders['atlas']).toMatchObject({ owner: 'atlas' })
  expect(room!.folders['birch']).toMatchObject({ owner: 'birch' })
  // Birch works on it all the same, for this goal only.
  expect(view().agents.map(({ agentId }) => agentId)).toEqual(['atlas', 'birch'])
})

test('it works as in a one-to-one chat, and speaks as the agent who starts', async () => {
  w = await inRoom()
  expect(startedGoals(w.sqlite)).toMatchObject([{ agentId: 'atlas', room: expect.stringMatching(/^Room/) }]) // prettier-ignore
  await w.end({ changes: true, reply: ask('birch') })
  await w.end({ reply: said('Fine.') })
  await w.end({ reply: said('All of it.', { nothing_left: true }) })
  expect(view().ended?.outcome).toBe('met')
  expect(w.notes()).toEqual([1, null])
  const authors = w.sqlite.prepare("SELECT author_agent_id AS a FROM messages WHERE id LIKE 'goal:%:end'").all() // prettier-ignore
  expect(authors).toEqual([{ a: 'atlas' }])
})

test('whatever else wants a turn in that chat, for a member or not, is refused as long as the goal is open', async () => {
  w = await inRoom()
  for (const agent of ['atlas', 'birch', 'cedar']) expect(w.retry(agent), agent).toMatch(/goal/)
  await w.stop()
  expect(w.retry('birch')).toMatch(/goal/)
  await w.endGoal()
  expect(w.retry('birch')).toBeNull()
})

test('an agent of Score can’t be on it, and is named when it is asked for', async () => {
  w = await inRoom({}, undefined, false)
  const start = async () => {
    const { startGoal } = await import('../../src/domain/goals/acts.ts')
    startGoal(w.sqlite, w.id, goalRow(w.sqlite, w.id).version, { services: { runner: { wake: () => undefined, halt: () => undefined } }, now: AT }) // prettier-ignore
  }
  w.change({ text: 'Tidy it with @cedar.' })
  await expect(start()).rejects.toThrow('cedar can’t work on a goal. Only Claude Code and Codex')
})

test('whoever leaves gives the part back, in the middle of it, and the others go on', async () => {
  w = await inRoom()
  await w.end({ changes: true, reply: ask('birch', 'Look at it') })
  expect(w.now()?.agent).toBe('birch')
  await w.leave('birch')
  expect(view()).toMatchObject({ state: 'running', round: 1 })
  expect(w.now()).toMatchObject({ agent: 'atlas' })
  expect(w.now()!.input).toContain('It left the room.')
  expect(view().agents.map(({ agentId }) => agentId)).toEqual(['atlas'])
  // A name that still stands in the text stops nothing, and coming back into the room puts nobody on the card.
  w.change({ text: 'Tidy it with @birch.', added: [] })
  await w.end({ reply: ask('birch') })
  expect(w.now()?.agent).toBe('atlas')
  // Only the person does.
  w.change({ added: ['birch'] })
  expect(view().agents.map(({ agentId }) => agentId)).toEqual(['atlas', 'birch'])
})

test('when the one who starts leaves it pauses, and only an agent of the card takes over, by a press', async () => {
  w = await inRoom({ added: ['birch'], doneWhen: [see('a')] }, ['atlas', 'cedar'])
  await w.say('Use green')
  await w.end({ changes: true, reply: `The page is built.${ask('birch', 'Look at it')}` })
  await w.end({ reply: `The title is cut.${said('Looked.')}` })
  await w.say('And hurry')
  expect(w.now()?.agent).toBe('atlas')
  await w.leave('atlas')
  expect(w.now()).toBeNull()
  expect(view()).toMatchObject({ state: 'paused', round: 1, room: { left: { name: 'atlas', from: 'room' } } }) // prettier-ignore
  expect(view().paused?.note).toBe('atlas left the room, so the goal paused. Who takes over?')
  const [row] = waitingRows(w.sqlite, '').filter(({ what }) => what === 'goal')
  expect(lineOf(w.sqlite, row!)).toMatch(/^atlas’s goal is paused and waits for you in Room/)
  await expect(w.goOn()).rejects.toThrow('atlas left the room. Choose who takes over')
  await expect(w.takeOver('cedar')).rejects.toThrow('on the goal’s card')
  await expect(w.takeOver('atlas')).rejects.toThrow('on the goal’s card')
  // Birch isn't in the room, and may.
  await w.takeOver('birch')
  expect(view()).toMatchObject({ state: 'running', round: 1, orders: { starts: 'birch' } })
  const { agent, input } = w.now()!
  expect(agent).toBe('birch')
  for (const words of [
    'atlas left the room, so you take over',
    'The page is built.',
    'The title is cut.',
    'Use green',
    'And hurry',
  ])
    // prettier-ignore
    expect(input).toContain(words)
  // It works alone now, so its word is a word about its own work.
  await w.end({ reply: said('Good.', { nothing_left: true, seen: [{ line: 'a', met: true }] }) })
  expect(view()).toMatchObject({ state: 'ended', ended: { outcome: 'met' }, lines: [{ state: 'says', by: 'birch' }] }) // prettier-ignore
  expect(view().parts.map(({ name, state }) => [name, state])).toEqual([['birch', 'done'], ['birch', 'done'], ['atlas', 'stopped']]) // prettier-ignore
  const last = w.sqlite.prepare("SELECT author_agent_id AS a FROM messages WHERE id LIKE 'goal:%:end'").get() // prettier-ignore
  expect(last).toEqual({ a: 'birch' })
})

test('also while it is paused and another agent has a part', async () => {
  w = await inRoom()
  await w.end({ reply: ask('birch') })
  await w.stop()
  await w.leave('atlas')
  expect(view().paused?.reason).toBe('problem')
  await w.takeOver('birch')
  // Birch has its old part first, then the goal.
  for (let n = 0; n < 3 && !w.now()!.input.includes('you take over'); n += 1) await w.end()
  expect(w.now()).toMatchObject({ agent: 'birch' })
  expect(w.now()!.input).toContain('you take over')
})

test('out of the team the goal of the room pauses too, and doesn’t end', async () => {
  w = await inRoom()
  await w.stop()
  const { ended } = endGoalsOf(w.sqlite, { agentId: 'atlas', name: 'Atlas' }, AT)
  expect([ended, view().state, view().room?.left?.from]).toEqual([[], 'paused', 'team'])
  await w.endGoal()
  expect(view().ended?.outcome).toBe('not_met')
})

test('a card that isn’t started goes on without who left', async () => {
  w = await inRoom({}, undefined, false)
  await w.leave('atlas')
  expect(newestOrders(w.sqlite, w.id).orders).toMatchObject({ starts: 'birch', added: [] })
})

test('while it is at work the room can’t be deleted; afterwards all of it goes', async () => {
  w = await inRoom()
  const plan = roomDeletePlan(w.sqlite, roomId())
  expect([plan.blocked, plan.goal]).toEqual(['goal', { jobId: view().jobId, messageId: view().messageId }]) // prettier-ignore
  const remove = () => deleteRoom(w.sqlite, roomId(), plan.name, AT)
  expect(remove).toThrow('A goal is at work in this room. End it first, then delete the room.')
  await w.end({ reply: said('All of it.', { nothing_left: true }) })
  expect(roomDeletePlan(w.sqlite, roomId()).blocked).toBeNull()
  const work = seen(w).work.chat!.roomId
  remove()
  for (const sql of ['SELECT 1 FROM goals', 'SELECT 1 FROM goal_work', 'SELECT 1 FROM goal_rooms'])
    expect(w.sqlite.prepare(sql).all(), sql).toEqual([])
  expect(w.sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(work)).toBeUndefined()
})

test('afterwards each member that answers next is told of it, whether it was on the card or not', async () => {
  w = await inRoom({}, ['atlas', 'birch', 'cedar'])
  await w.end({ reply: `The whole list.${said('Done', { nothing_left: true }).slice(5)}` })
  const turn = { room_id: roomId(), job_id: view().jobId, purpose: null }
  for (const agent_id of ['atlas', 'birch', 'cedar'])
    expect(goalsTold(w.sqlite, { ...turn, agent_id })).toContain('> The whole list.')
})

// docs/bugs/v2.md: with a starter who isn't in the project, the goal left the room's folder for that agent's own.
test('the room’s folder is that of the goal, whoever starts; in a one-to-one chat only for an agent in the project', async () => {
  w = await inRoom({}, ['atlas', 'cedar'], false)
  const { sqlite } = w
  sqlite.exec(`INSERT INTO workspaces (id, name, path, created_at) VALUES ('site', 'Site', '/srv/site', '${AT}');
    INSERT INTO workspace_agents (workspace_id, agent_id) VALUES ('site', 'atlas')`)
  sqlite.prepare("UPDATE rooms SET workspace_id = 'site' WHERE id = ?").run(roomId())
  const site = { path: '/srv/site', owner: null }
  expect(view().room!.folders).toEqual({ atlas: site, birch: site })
  const jobId = view().jobId
  const { room } = roomForGoal(sqlite, goalRow(sqlite, w.id), AT)
  const of = (agentId: string, at = jobId) => goalProjectId(sqlite, { jobId: at, agentId })
  expect([of('birch'), of('birch', room.job_id)]).toEqual(['site', 'site'])
  // Where it is worked on follows the chat, also when that got another folder since.
  sqlite.prepare('UPDATE rooms SET workspace_id = NULL WHERE id = ?').run(roomId())
  expect([of('birch'), of('birch', room.job_id)]).toEqual([null, null])
  expect(view().room!.folders['birch']).toMatchObject({ owner: 'birch' })
  sqlite
    .prepare("UPDATE rooms SET kind = 'direct', workspace_id = 'site' WHERE id = ?")
    .run(roomId())
  expect([of('atlas', room.job_id), of('birch', room.job_id)]).toEqual(['site', null])
})

// docs/bugs/v2.md: the room of an earlier goal kept the folder that the chat had then.
test('the next goal of a chat works in the project that the chat has now', async () => {
  w = await inRoom()
  const { sqlite } = w
  const project = sqlite.prepare('INSERT INTO workspaces (id, name, path, created_at) VALUES (?1, ?1, ?2, ?3)') // prettier-ignore
  const folder = () => {
    const { room } = roomForGoal(sqlite, goalRow(sqlite, w.id), AT)
    return sqlite.prepare('SELECT workspace_id AS w FROM rooms WHERE id = ?').get(room.room_id)?.['w'] // prettier-ignore
  }
  for (const id of ['one', 'two']) {
    project.run(id, `/srv/${id}`, AT)
    sqlite.prepare('UPDATE rooms SET workspace_id = ? WHERE id = ?').run(id, roomId())
    expect(folder()).toBe(id)
  }
})
