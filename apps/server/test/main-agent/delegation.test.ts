import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { noteStrangers } from '../../src/domain/connector-sign-in/strangers.ts'
import { CHAIN_DEPTH, CHAIN_TASKS } from '../../src/domain/main-agent/may-start.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { startWork } from '../../src/domain/work/start-work.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-6 (4, 6): every way one agent gives work to another. `lead` is the main agent; `builder` and `reviewer` are other agents
// on Score's own runtime, `coder` is a coding program.

let w: HomeWorld
beforeEach(() => {
  w = homeWorld()
  w.engine('score')
  storeAgent(w.db, 'coder', 'claude-code')
  const { sqlite } = w.db
  sqlite.prepare("INSERT INTO agents_proj (id, detail) VALUES ('coder', ?)").run('{"runtime":"claude-code"}') // prettier-ignore
  sqlite.prepare("INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('coder', ?, 'ready')").run(crypto.randomUUID()) // prettier-ignore
})
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})

type Way = 'board task' | 'board task in a room' | 'Direct chat' | 'room, leading a job' | 'room, ordinary talk' // prettier-ignore
const WAYS: Way[] = ['board task', 'board task in a room', 'Direct chat', 'room, leading a job', 'room, ordinary talk'] // prettier-ignore
/** The agent at work for the person, begun in that way. */
async function at(agentId: string, way: Way): Promise<Running> {
  if (way === 'Direct chat') w.talk(agentId, 'Do it')
  else if (way === 'room, ordinary talk') w.h.ask(agentId, 'Do it')
  else if (way === 'room, leading a job') {
    w.db.sqlite.prepare("UPDATE rooms SET lead_agent_id = ? WHERE id = 'team'").run(agentId)
    const { job } = w.db.tx((tx) => createJob(tx, 'team', 'Together', w.tick()))
    w.h.ask(agentId, 'Lead it')
    w.db.sqlite.prepare("UPDATE message_runs SET job_id = ? WHERE state = 'pending'").run(job.id)
    w.db.sqlite.prepare("UPDATE jobs SET state = 'working' WHERE id = ?").run(job.id)
  } else {
    w.create({
      title: 'Mine',
      assignee: agentId,
      ...(way === 'board task' ? {} : { roomId: 'other' }),
    })
    await w.wake()
  }
  w.dispatch()
  return w.active().find((turn) => turn.agentId === agentId)!
}
const jobOf = (turn: Running) =>
  String(w.db.sqlite.prepare('SELECT job_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['job_id']) // prettier-ignore
const started = async (id: string) => {
  await w.wake()
  return w.status(id) === 'running'
}
type Made = { id: string; startsByItself: boolean }

describe.each([
  ['builder', 'reviewer'],
  ['reviewer', 'builder'],
  ['lead', 'builder'],
  ['builder', 'lead'],
  ['builder', 'coder'],
  ['lead', 'coder'],
])('%s gives work to %s', (from, to) => {
  test.each(WAYS)(
    'from a %s: it starts by itself; after a mail it asks the person',
    async (way) => {
      // A room's job is worked on by its members.
      const turn = await at(from, way)
      const args = { title: 'Yours', assignee: to }
      const made = (await w.make(turn, args)) as Made
      expect(made).toMatchObject({ startsByItself: true })
      w.db.tx((tx) => noteStrangers(tx, { jobId: jobOf(turn) }))
      const late = (await w.make(turn, args)) as Made
      // A lead that isn't the main agent hands work on to its members in the job it leads, as with a hand-off there.
      const handsOn = way === 'room, leading a job' && from !== 'lead' && to !== 'coder'
      expect(late).toMatchObject({ startsByItself: handsOn })
      if (!handsOn)
        expect(getTask(w.db.sqlite, late.id, w.tick())).toMatchObject({
          ...{ column: 'needs_you', need: { kind: 'start' } },
          badge: { kind: 'needs_you', label: 'Waits for your Start' },
        })
      w.end(turn, 'completed', 'TASK DONE')
      // In a room's job it waits for that job to end.
      await w.wake()
      for (const row of w.db.sqlite.prepare("SELECT id FROM jobs WHERE title = 'Together'").all())
        w.db.sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(row['id']!)
      expect(await started(made.id)).toBe(true)
      if (!handsOn) expect(w.status(late.id)).toBe('todo')
    },
  )
})

test('6g: from a task it comes back into that task, which is not done before; the same with `tasks.give`', async () => {
  for (const [agent, how] of [
    ['builder', 'make'],
    ['lead', 'give'],
  ] as const) {
    const turn = await at(agent, 'board task')
    const own = w.tasks().at(-1)!.id
    const made = (await w[how](turn, { title: 'Yours', assignee: 'reviewer', agentId: 'reviewer' })) as Made // prettier-ignore
    expect(() => w.say(turn, 'finish', 'All of it.')).toThrow(/hasn’t come back yet: T-\d+/)
    w.end(turn, 'completed', 'I wait.')
    await w.wake()
    expect(getTask(w.db.sqlite, own, w.tick())).toMatchObject({
      ...{ column: 'working', badge: { kind: 'waits_for_work' } },
    })
    const work = w.dispatch().find(({ agentId }) => agentId === 'reviewer')!
    w.say(work, 'finish', 'Found it.')
    w.end(work)
    await w.wake()
    expect(w.status(made.id)).toBe('done')
    const [next] = w.dispatch()
    expect(next!.agentId).toBe(agent)
    expect(jobOf(next!)).toBe(w.task(own).job_id)
    const { input } = w.db.sqlite.prepare('SELECT input FROM message_runs WHERE turn_id = ?').get(next!.turnId)! // prettier-ignore
    expect(input).toMatch(/what came of the work you gave out for your task[\s\S]*: done\. reviewer finished it\.\n> Yours\n> Found it\./) // prettier-ignore
    w.say(next!, 'finish', 'All of it.')
    w.end(next!)
    await w.wake()
    expect(w.task(own)).toMatchObject({ status: 'done', outcome: 'done' })
  }
})

test('6g: it may say that it doesn’t wait; then its task is done and nothing comes back into it', async () => {
  const turn = await at('builder', 'board task')
  const own = w.tasks().at(-1)!.id
  await w.make(turn, { title: 'Yours', assignee: 'reviewer' })
  w.say(turn, 'finish', 'My part.', { withoutWaiting: true })
  w.end(turn)
  await w.wake()
  expect(w.status(own)).toBe('done')
  const work = w.dispatch().find(({ agentId }) => agentId === 'reviewer')!
  w.say(work, 'finish', 'Found it.')
  w.end(work)
  await w.wake()
  expect(w.dispatch()).toEqual([])
  expect(w.task(own)).toMatchObject({ status: 'done', tries: 1 })
})

test('6a: Home has read a mail; a task from the board is clean, and what it gives out starts, chain after chain', async () => {
  w.db.tx((tx) => noteStrangers(tx, { jobId: w.home.jobId }))
  let turn = await at('lead', 'board task')
  expect(jobOf(turn)).not.toBe(w.home.jobId)
  let made = (await w.give(turn, { title: 'One', agentId: 'builder' })) as Made
  for (const next of ['reviewer', 'designer']) {
    expect(made.startsByItself).toBe(true)
    w.end(turn)
    expect(await started(made.id)).toBe(true)
    turn = w.dispatch()[0]!
    made = (await w.make(turn, { title: 'On', assignee: next })) as Made
  }
  // From Home itself it still asks.
  w.talk('lead', 'And this')
  w.dispatch()
  expect(await w.give(w.leads()!, { title: 'Two', agentId: 'builder' })).toMatchObject({
    startsByItself: false,
  })
})

test('6f: two agents that give each other work are stopped by the depth of the chain, and a person’s Start begins it anew', async () => {
  let turn = await at('builder', 'board task')
  let last: Made | undefined
  for (let depth = 1; depth <= CHAIN_DEPTH + 1; depth += 1) {
    const to = depth % 2 ? 'reviewer' : 'builder'
    last = (await w.make(turn, { title: `Round ${depth}`, assignee: to })) as Made
    expect(last.startsByItself, `depth ${depth}`).toBe(depth <= CHAIN_DEPTH)
    if (!last.startsByItself) break
    w.end(turn)
    await w.wake()
    turn = w.dispatch()[0]!
  }
  expect(getTask(w.db.sqlite, last!.id, w.tick())!.need?.why).toContain('many times')
  w.act(last!.id, 'start')
  expect(w.task(last!.id)).toMatchObject({ depth: 0, root: null, wanted: true })
})

test('6f: one chain makes no more tasks than its bound, however they are spread', async () => {
  const turn = await at('builder', 'board task')
  const root = w.tasks().at(-1)!.id
  const store = w.db.sqlite.prepare(
    `INSERT INTO score_tasks (id, n, title, body, status, created_by, origin, wanted, depth, root, revision, created_at, updated_at, completed_at)
     VALUES (?, ?, 'x', '', 'done', 'reviewer', 'agent', 1, 2, ?, 0, 'a', 'a', 'a')`,
  )
  for (let n = 0; n < CHAIN_TASKS - 1; n += 1) store.run(`st_x${n}`, 1000 + n, root)
  expect(await w.make(turn, { title: 'Last', assignee: 'reviewer' })).toMatchObject({ startsByItself: true }) // prettier-ignore
  expect(await w.make(turn, { title: 'One more', assignee: 'reviewer' })).toMatchObject({ startsByItself: false }) // prettier-ignore
})

test('what a schedule or a trigger began gives nothing to a program, and asks for the others outside a job it leads', async () => {
  const call = (kind: 'trigger' | 'schedule', roomId: string) => ({
    ...{ kind, startedBy: 't', callId: 'c', roomId, agentId: 'builder', title: 'x', opening: 'x' },
    ...{ spendCapUsd: null, source: { app: 'T', ref: 'x', title: null, link: null, triggerId: 't', missing: [] } }, // prettier-ignore
  })
  w.talk('builder', 'Hello')
  const room = String(w.db.sqlite.prepare("SELECT id FROM rooms WHERE kind = 'direct' AND lead_agent_id = 'builder'").get()!['id']) // prettier-ignore
  w.end(w.dispatch()[0]!)
  const mine = { wanted: () => ({ agentId: 'builder', spendCapUsd: null }), started: () => [], dropped: () => [] } // prettier-ignore
  w.db.tx((tx) => startWork(tx, call('trigger', room), w.tick(), { kinds: { trigger: mine } }))
  const [turn] = w.dispatch()
  for (const assignee of ['coder', 'reviewer']) {
    const made = (await w.make(turn!, { title: 'x', assignee })) as Made
    expect(made.startsByItself).toBe(false)
    expect(getTask(w.db.sqlite, made.id, w.tick())!.need).toMatchObject({
      ...{ kind: 'start', why: 'No person began the work that this was made in.' },
    })
  }
})

test('6c: a card that waits stands in the chat where the work was given out; Home shows its own under the reply', async () => {
  for (const [agent, shown] of [
    ['builder', true],
    ['lead', false],
  ] as const) {
    const turn = await at(agent, 'Direct chat')
    w.db.tx((tx) => noteStrangers(tx, { jobId: jobOf(turn) }))
    const { id } = (await w.make(turn, { title: 'Yours', assignee: 'reviewer' })) as Made
    const room = w.db.sqlite.prepare('SELECT room_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['room_id'] // prettier-ignore
    const task = getTask(w.db.sqlite, id, w.tick())!
    expect(task).toMatchObject({ column: 'needs_you', need: { kind: 'start' } })
    expect(task.askedIn).toBe(shown ? room : undefined)
    w.end(turn, 'completed', 'It waits.')
    await w.wake()
  }
})
