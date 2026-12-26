import { afterEach, beforeEach, expect, test } from 'vitest'
import { noteStrangers, outsideReached } from '../../src/domain/connector-sign-in/strangers.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { defaultJobId } from '../../src/domain/job-sessions.ts'
import { PASSED_PER_MESSAGE } from '../../src/domain/main-agent/passed.ts'
import { chainsWithNews } from '../../src/domain/main-agent/tell.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// Work given out from a group chat to somebody outside it comes back into that chat, to whoever gave it, once. `coder` is in no room.

let w: HomeWorld
beforeEach(() => {
  w = homeWorld()
  w.engine('score')
  storeAgent(w.db, 'coder', 'claude-code')
  const { sqlite } = w.db
  sqlite.prepare("INSERT INTO agents_proj (id, detail) VALUES ('coder', ?)").run('{"name":"Coder","runtime":"claude-code"}') // prettier-ignore
  sqlite.prepare("INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('coder', ?, 'ready')").run(crypto.randomUUID()) // prettier-ignore
})
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})

type Made = { id: string; startsByItself: boolean }
/** Agents at work in one open job of the room, on the same message of the person. */
async function together(...agents: string[]) {
  const { job } = w.db.tx((tx) => createJob(tx, 'team', 'Together', w.tick()))
  for (const id of agents) w.h.ask(id, 'Do it')
  w.db.sqlite.prepare("UPDATE message_runs SET job_id = ? WHERE state = 'pending'").run(job.id)
  const [first] = w.db.sqlite.prepare("SELECT chain_id FROM message_runs WHERE state = 'pending'").all() // prettier-ignore
  w.db.sqlite.prepare("UPDATE message_runs SET chain_id = ? WHERE state = 'pending'").run(first!['chain_id']!) // prettier-ignore
  w.db.sqlite.prepare("UPDATE jobs SET state = 'working' WHERE id = ?").run(job.id)
  const turns = w.dispatch()
  return { job: job.id, turn: (id: string) => turns.find(({ agentId }) => agentId === id)! }
}
const give = async (turn: Running, title = 'Look it up') =>
  (await w.make(turn, { title, assignee: 'coder' })) as Made
/** Every task given to `coder` is done, one after the other; nothing is told before the last. */
async function allDone(ids: string[]) {
  for (const id of ids) {
    for (let i = 0; i < 4 && w.status(id) !== 'running'; i += 1) await w.wake()
    w.dispatch()
    const work = w.active().find(({ agentId }) => agentId === 'coder')!
    w.end(work, 'completed', `Found ${id}.\nTASK DONE`)
  }
  for (let i = 0; i < 3; i += 1) await w.wake()
}
const told = () =>
  w.db.sqlite
    .prepare(
      "SELECT agent_id, job_id, room_id, input FROM message_runs WHERE input LIKE 'This is what came of%' ORDER BY rowid",
    ) // prettier-ignore
    .all() as { agent_id: string; job_id: string; room_id: string; input: string }[]
const lines = () =>
  w.db.sqlite
    .prepare(
      "SELECT job_id, author_agent_id AS by, parts FROM messages WHERE room_id = 'team' AND parts LIKE '%work_back%' ORDER BY rowid",
    ) // prettier-ignore
    .all() as { job_id: string; by: string; parts: string }[]
const leaves = (id: string) =>
  w.db.sqlite
    .prepare(
      "UPDATE rooms SET members = (SELECT json_group_array(value) FROM json_each(members) WHERE value != ?1), lead_agent_id = nullif(lead_agent_id, ?1) WHERE id = 'team'",
    ) // prettier-ignore
    .run(id)

test('the giver hears the result in the room, in its job, once', async () => {
  const { job, turn } = await together('builder')
  const { id } = await give(turn('builder'))
  w.end(turn('builder'), 'completed', 'It is under way.')
  await allDone([id])
  expect(told()).toMatchObject([{ agent_id: 'builder', job_id: job, room_id: 'team' }])
  expect(told()[0]!.input).toContain(`Found ${id}.`)
  expect(lines()).toEqual([])
  expect(chainsWithNews(w.db.sqlite)).toEqual([])
})

test('two agents of one job: each hears of its own work, and only of that', async () => {
  const { turn } = await together('builder', 'reviewer')
  const one = await give(turn('builder'), 'One')
  const two = await give(turn('reviewer'), 'Two')
  // Neither can be told before both are done.
  w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'needs_attention' WHERE agent_id IN ('builder', 'reviewer')") // prettier-ignore
  w.end(turn('builder'))
  w.end(turn('reviewer'))
  await allDone([one.id, two.id])
  expect(told()).toEqual([])
  w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'ready' WHERE agent_id IN ('builder', 'reviewer')") // prettier-ignore
  await w.wake()
  expect(told().map(({ agent_id }) => agent_id).sort()).toEqual(['builder', 'reviewer']) // prettier-ignore
  for (const { agent_id, input } of told()) {
    const [mine, other] = agent_id === 'builder' ? [one, two] : [two, one]
    expect(input).toContain(`Found ${mine.id}.`)
    expect(input).not.toContain(other.id)
  }
})

test.each(['done', 'closed'])(
  'its job is %s: it goes on in the room’s own thread, and the job stays as it was',
  async (state) => {
    // prettier-ignore
    const { job, turn } = await together('builder')
    const { id } = await give(turn('builder'))
    w.end(turn('builder'))
    w.db.sqlite.prepare('UPDATE jobs SET state = ? WHERE id = ?').run(state, job)
    await allDone([id])
    const own = defaultJobId(w.db.sqlite, 'team')!
    expect(told()).toMatchObject([{ agent_id: 'builder', job_id: own }])
    expect(lines()).toMatchObject([{ job_id: own, by: 'builder' }])
    expect(w.db.sqlite.prepare('SELECT state FROM jobs WHERE id = ?').get(job)).toEqual({ state })
  },
)

test('a giver that has left gets no turn; the room gets a line with the result, once, and its mark', async () => {
  const { job, turn } = await together('builder')
  const { id } = await give(turn('builder'))
  w.end(turn('builder'))
  leaves('builder')
  await w.wake()
  w.db.tx((tx) => noteStrangers(tx, { jobId: w.task(id).job_id! }))
  await allDone([id])
  expect(told()).toEqual([])
  expect(lines()).toMatchObject([{ job_id: job, by: 'coder' }])
  expect(lines()[0]!.parts).toMatch(/T-1 is done\. builder, who gave it out, isn’t in this room any more/) // prettier-ignore
  expect(lines()[0]!.parts).toContain(`> Found ${id}.`)
  expect(outsideReached(w.db.sqlite, { jobId: job })).toBe(true)
  expect(chainsWithNews(w.db.sqlite)).toEqual([])
})

test('a question of the work of somebody who has left goes to the person, not into the room', async () => {
  const { turn } = await together('builder')
  const { id } = await give(turn('builder'))
  w.end(turn('builder'))
  leaves('builder')
  await w.wake()
  w.end(w.dispatch().find(({ agentId }) => agentId === 'coder')!, 'completed', 'TASK QUESTION: Which?') // prettier-ignore
  for (let i = 0; i < 3; i += 1) await w.wake()
  expect(getTask(w.db.sqlite, id, w.tick())!.need?.kind).toBe('question')
  expect([told(), lines()]).toEqual([[], []])
})

test('one more than the limit is not made and says so; all that were made come back', async () => {
  const { turn } = await together('builder')
  const made: string[] = []
  for (let i = 0; i < PASSED_PER_MESSAGE; i += 1) made.push((await give(turn('builder'))).id)
  expect(await w.make(turn('builder'), { title: 'More', assignee: 'coder' })).toBe('rate_limited')
  expect(w.tasks()).toHaveLength(PASSED_PER_MESSAGE)
  w.end(turn('builder'))
  await allDone(made)
  const all = told().map(({ input }) => input).join() // prettier-ignore
  for (const id of made) expect(all.split(`Found ${id}.`)).toHaveLength(2)
})
