import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  markStrangers,
  noteStrangers,
  outsideReached,
} from '../../src/domain/connector-sign-in/strangers.ts'
import { meetMemory } from '../../src/domain/connector-sign-in/outside-files.ts'
import { createJob } from '../../src/domain/exchanges/store.ts'
import { GIVEN_TOOLS } from '../../src/domain/main-agent/given-tools.ts'
import { chooseMain, mainAgent, newMainChat } from '../../src/domain/main-agent/main.ts'
import { PASSED_PER_MESSAGE } from '../../src/domain/main-agent/passed.ts'
import { anywayChoices, setAnyway, startsAnyway } from '../../src/domain/main-agent/start-anyway.ts' // prettier-ignore
import { removeAgent } from '../../src/domain/score-agents/lifecycle.ts'
import { workOrigin } from '../../src/domain/work/origin.ts'
import { waitingRows } from '../../src/domain/what-waits.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { unwantTask } from '../../src/domain/score-tasks/moves.ts'
import { folderOfAgent } from '../../src/knowledge/memory/places.ts'
import { removeFromTeam } from '../../src/runtimes/coding/removal.ts'
import { HttpError } from '../../src/errors.ts'
import type { Caller, HandlerDeps } from '../../src/mcp/handlers/types.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { insertRow } from '../db-helpers.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-6: the guards that no other test held. Each was seen to fail with its line taken out.

let w: HomeWorld
beforeEach(() => {
  w = homeWorld()
  w.engine('score')
})
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})

type Made = { id: string; startsByItself: boolean }
const view = (id: string) => getTask(w.db.sqlite, id, w.tick())!
const mail = (jobId: string) => w.db.tx((tx) => noteStrangers(tx, { jobId }))
const jobOf = (turn: Running) =>
  String(w.db.sqlite.prepare('SELECT job_id FROM message_runs WHERE turn_id = ?').get(turn.turnId)!['job_id']) // prettier-ignore
function talk(agentId = 'lead', text = 'Do it') {
  w.talk(agentId, text)
  w.dispatch()
  return w.active().find((turn) => turn.agentId === agentId)!
}
async function answer(from: Running, taskId: string): Promise<string> {
  const caller = { agentId: from.agentId, via: 'engine', runId: from.runId, reply: 'r', assertOpen: () => undefined } as Caller // prettier-ignore
  try {
    await GIVEN_TOOLS[0]!.run(caller, { taskId, answer: 'Blue' }, { ingest: w.ingest } as unknown as HandlerDeps) // prettier-ignore
    return 'ok'
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return error.code
  }
}
/** Gives `builder` a task from Home, whose agent then asks something. */
async function asked(run = talk()) {
  const { id } = (await w.give(run, { title: 'Paint', agentId: 'builder' })) as Made
  w.end(run)
  await w.wake()
  await ask(id)
  return id
}
async function ask(id: string) {
  const work = w.dispatch().find(({ agentId }) => agentId === 'builder')!
  w.say(work, 'block', 'Which color?', { question: true, choices: [] })
  w.end(work)
  await w.wake()
  return view(id)
}
function program(id: string, runtime = 'claude-code') {
  storeAgent(w.db, id, runtime)
  const { sqlite } = w.db
  sqlite.prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)').run(id, `{"runtime":"${runtime}"}`) // prettier-ignore
  sqlite.prepare("INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES (?, ?, 'ready')").run(id, crypto.randomUUID()) // prettier-ignore
}

test('a chat that was marked after the question was asked answers it no more', async () => {
  const id = await asked()
  const told = w.dispatch().find(({ agentId }) => agentId === 'lead')!
  expect(view(id).badge?.kind).toBe('asks_giver')
  mail(w.home.jobId)
  expect(await answer(told, id)).toBe('strangers')
  expect(view(id).badge?.kind).toBe('asks_giver')
})

test('only the chat that gave it answers: not another chat of the same agent', async () => {
  const run = talk()
  const { id } = (await w.give(run, { title: 'Paint', agentId: 'builder' })) as Made
  // Work of its own comes first, and the question reaches Home after it.
  w.create({ title: 'Its own', assignee: 'lead' })
  await w.wake()
  w.end(run)
  await ask(id)
  const lead = () => w.active().find(({ agentId }) => agentId === 'lead')!
  const there = lead()
  expect(jobOf(there)).not.toBe(w.home.jobId)
  expect(await answer(there, id)).toBe('not_found')
  w.end(there)
  w.dispatch()
  expect(jobOf(lead())).toBe(w.home.jobId)
  expect(await answer(lead(), id)).toBe('ok')
})

test('after five tries a question goes to the person: two agents that only ask each other end there', async () => {
  const id = await asked()
  for (let tries = 1; tries < 5; tries += 1) {
    expect(view(id).badge?.kind, `after ${tries}`).toBe('asks_giver')
    const told = w.dispatch().find(({ agentId }) => agentId === 'lead')!
    expect(await answer(told, id)).toBe('ok')
    w.end(told)
    await w.wake()
    await ask(id)
  }
  expect(view(id)).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })
})

test('a question of work whose giver’s own task is over goes to the person', async () => {
  const own = w.create({ title: 'Mine', assignee: 'lead' })
  await w.wake()
  const run = w.dispatch()[0]!
  const { id } = (await w.give(run, { title: 'Paint', agentId: 'builder' })) as Made
  w.say(run, 'finish', 'My part.', { withoutWaiting: true })
  w.end(run)
  await w.wake()
  expect(w.status(own.id)).toBe('done')
  expect(await ask(id)).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })
})

test('a question doesn’t wait for a giver whose own task rests: it goes to the person, also when that rests only later', async () => {
  const gives = async (title: string) => {
    const own = w.create({ title, assignee: 'lead' })
    await w.wake()
    const run = w.dispatch().find(({ agentId }) => agentId === 'lead')!
    const { id } = (await w.give(run, { title: 'Paint', agentId: 'builder' })) as Made
    await w.wake()
    return { own, run, id }
  }
  const one = await gives('First')
  w.say(one.run, 'block', 'No paint.', { withoutWaiting: true })
  w.end(one.run)
  await w.wake()
  expect(w.status(one.own.id)).toBe('blocked')
  expect(await ask(one.id)).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })

  const two = await gives('Second')
  // The giver can't be told at the moment.
  w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'setting_up' WHERE agent_id = 'lead'")
  expect(await ask(two.id)).toMatchObject({ badge: { kind: 'asks_giver' } })
  w.stop(w.task(two.own.id))
  await w.wake()
  expect(view(two.id)).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })
})

test('a program that gave work out has no tool to answer with, so the person is asked', async () => {
  program('coder')
  w.create({ title: 'Mine', assignee: 'coder' })
  await w.wake()
  const run = w.dispatch()[0]!
  const { id } = (await w.make(run, { title: 'Paint', assignee: 'builder' })) as Made
  w.end(run)
  await w.wake()
  expect(await ask(id)).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })
})

test('a lead hands work on to a member after a mail, but not to a program', async () => {
  program('coder')
  const { sqlite } = w.db
  sqlite.prepare("UPDATE rooms SET lead_agent_id = 'builder' WHERE id = 'team'").run()
  sqlite.prepare("UPDATE rooms SET members = json_insert(members, '$[#]', 'coder') WHERE id = 'team'").run() // prettier-ignore
  const { job } = w.db.tx((tx) => createJob(tx, 'team', 'Together', w.tick()))
  w.h.ask('builder', 'Lead it')
  sqlite.prepare("UPDATE message_runs SET job_id = ? WHERE state = 'pending'").run(job.id)
  sqlite.prepare("UPDATE messages SET job_id = ? WHERE author_kind = 'you'").run(job.id)
  w.dispatch()
  const run = w.active()[0]!
  mail(job.id)
  const make = async (assignee: string) =>
    ((await w.make(run, { title: `For ${assignee}`, assignee })) as Made).startsByItself
  expect([await make('reviewer'), await make('coder')]).toEqual([true, false])
  // The same when no person began that job.
  sqlite.exec('DELETE FROM outside_words')
  sqlite.prepare("UPDATE jobs SET source = '{\"kind\":\"schedule\",\"triggerId\":\"r1\"}' WHERE id = ?").run(job.id) // prettier-ignore
  expect([await make('reviewer'), await make('coder')]).toEqual([true, false])
})

test('a chat of Home that was closed is Home no more', () => {
  w.db.tx((tx) => newMainChat(tx, w.tick()))
  const open = mainAgent(w.db.sqlite)!
  w.db.sqlite.prepare("UPDATE jobs SET state = 'closed' WHERE id = ?").run(open.jobId)
  expect(mainAgent(w.db.sqlite)!.jobId).not.toBe(open.jobId)
})

test('what an agent remembers marks the work that it goes into, and only its own', () => {
  const { sqlite } = w.db
  sqlite.prepare("INSERT INTO memory_folders (fold, name, agent_id) VALUES ('builder', 'Builder', 'builder')").run() // prettier-ignore
  const jobs = ['builder', 'reviewer'].map((id) => jobOf(talk(id)))
  const met = () =>
    ['builder', 'reviewer'].map((id, n) => {
      w.db.tx((tx) => meetMemory(tx, jobs[n]!, id))
      return outsideReached(sqlite, { jobId: jobs[n]! })
    })
  const path = `${folderOfAgent(sqlite, 'builder')}/tastes.md`
  sqlite.prepare("INSERT INTO knowledge_notes (path, title, mtime_ms, size, hash, frontmatter_json) VALUES (?, 'Tastes', 0, 0, '', '{}')").run(path) // prettier-ignore
  expect(met()).toEqual([false, false])
  w.db.tx((tx) => markStrangers(tx, { kind: 'note', id: path }))
  expect(met()).toEqual([true, false])
})

test('`tasks.create` gives out no more for one message than `tasks.give`', async () => {
  const run = talk('builder')
  for (let i = 0; i < PASSED_PER_MESSAGE; i += 1)
    expect(await w.make(run, { title: `No ${i}`, assignee: 'reviewer' })).toHaveProperty('id')
  expect(await w.make(run, { title: 'One more', assignee: 'reviewer' })).toBe('rate_limited')
})

test('a teammate whose turn came last doesn’t say that the task is done', async () => {
  for (const last of ['builder', 'reviewer']) {
    const { id } = w.create({ roomId: 'team', assignee: 'builder' })
    await w.wake()
    const turn = w.dispatch()[0]!
    if (last === 'reviewer') w.handOff(turn, 'reviewer')
    const end = last === 'reviewer' ? w.dispatch()[0]! : turn
    expect(end.agentId).toBe(last)
    w.end(end, 'completed', 'TASK DONE')
    await w.wake()
    expect(view(id).column, last).toBe(last === 'builder' ? 'done' : 'needs_you')
  }
})

const tick = (agentId: string) =>
  w.db.tx((tx) => setAnyway(tx, { giver: 'lead', agentId, on: true, verified: true }, w.tick()))
const tickRows = () =>
  w.db.sqlite
    .prepare('SELECT agent_id FROM start_anyway')
    .all()
    .map((row) => row['agent_id'])
/** The test's rows of the team page are too short to be told of. */
const noCard = (id: string) => w.db.sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(id)
const problemOf = (agentId: string) =>
  anywayChoices(w.db.sqlite).find((one) => one.agentId === agentId)?.problem

test('“start it anyway”: gone with its agent, and only of who is the main agent now', async () => {
  tick('builder')
  tick('reviewer')
  noCard('builder')
  await removeAgent(w.ingest, 'builder')
  expect(tickRows()).toEqual(['reviewer'])
  expect([startsAnyway(w.db.sqlite, 'lead', 'builder'), startsAnyway(w.db.sqlite, 'lead', 'reviewer')]).toEqual([false, true]) // prettier-ignore
  // The one before keeps nothing of what it was allowed as the main agent.
  w.db.tx((tx) => chooseMain(tx, 'designer', w.tick()))
  const run = talk('lead')
  mail(jobOf(run))
  const made = (await w.make(run, { title: 'Look', assignee: 'reviewer' })) as Made
  expect(made.startsByItself).toBe(false)
})

test('“start it anyway” goes with a program that is removed too', async () => {
  program('coder')
  tick('coder')
  expect(tickRows()).toEqual(['coder'])
  const coding = { hasUnresolvedRuns: () => false, forgetFolder: () => undefined }
  noCard('coder')
  await removeFromTeam({ coding, db: w.db, ingest: w.ingest }, 'coder')
  expect(tickRows()).toEqual([])
})

test('“start it anyway” is never for one that may write through a connector, or whose sandbox has a network', () => {
  const { sqlite } = w.db
  expect(problemOf('builder')).toBeNull()
  sqlite.prepare("UPDATE agent_profiles SET sandbox = 'docker', network = 1 WHERE id = 'builder'").run() // prettier-ignore
  expect(problemOf('builder')).toBe('Its commands reach the internet without asking.')
  expect(() => tick('builder')).toThrow('internet')
  sqlite.prepare("UPDATE agent_profiles SET sandbox = 'docker', network = 0 WHERE id = 'builder'").run() // prettier-ignore
  expect(problemOf('builder')).toBeNull()
  insertRow(sqlite, 'mcp_servers', {
    ...{ id: 'mail', label: 'Mail', url: 'https://mail.example', origin: 'https://mail.example' },
    ...{ created_at: w.tick(), updated_at: w.tick() },
  })
  sqlite.prepare("INSERT INTO mcp_server_agents VALUES ('mail', 'builder')").run()
  const tool = (name: string, level: string, reads: number | null) =>
    insertRow(sqlite, 'mcp_server_tools', {
      ...{ server_id: 'mail', name, input_schema: '{}', digest: '0'.repeat(64), level },
      ...{ read_only_hint: reads, seen_at: w.tick() },
    })
  tool('list', 'run', 1)
  tool('draft', 'ask', 0)
  expect(problemOf('builder')).toBeNull()
  tick('builder')
  // One that says nothing of itself may write too.
  tool('send', 'run', null)
  expect(problemOf('builder')).toMatch(/connector that can change or send/)
  expect(startsAnyway(sqlite, 'lead', 'builder')).toBe(false)
})

test('while its question is with the giver no phone rings; once it is the person’s it does', async () => {
  const id = await asked()
  const rows = () => waitingRows(w.db.sqlite, '').map((row) => row.id)
  expect(rows()).not.toContain(id)
  w.end(w.dispatch().find(({ agentId }) => agentId === 'lead')!)
  await w.wake()
  expect(rows()).toContain(id)
})

test('a pause and its end keep the ask for a Start; “skip” ends it', async () => {
  mail(w.home.jobId)
  const { id } = (await w.give(talk(), { title: 'Look', agentId: 'builder' })) as Made
  w.act(id, 'schedule')
  expect(view(id).need?.kind).toBe('start')
  w.act(id, 'unblock')
  expect(view(id)).toMatchObject({ need: { kind: 'start' }, hermesStatus: 'todo' })
  // Started, in the queue, and skipped there: nobody asks for it any more.
  w.db.sqlite.prepare('UPDATE score_tasks SET wanted = 1 WHERE id = ?').run(id)
  w.db.tx((tx) => unwantTask(tx, id, w.tick()))
  expect(view(id)).toMatchObject({ need: null, column: 'planned' })
})

test('the opening of an earlier try is Score’s words, whoever began the work', async () => {
  const { id } = w.create({ began: 'schedule', roomId: 'team' })
  await w.wake()
  w.end(w.dispatch()[0]!, 'failed', 'It broke.')
  await w.wake()
  // The second one isn't the first message of its job, which would say it too.
  w.act(id, 'unblock')
  w.db.sqlite.prepare("UPDATE score_tasks SET began = 'schedule' WHERE id = ?").run(id)
  await w.wake()
  const second = w.task(id).message_id!
  w.db.sqlite.prepare("UPDATE score_tasks SET message_id = 'later' WHERE id = ?").run(id)
  expect(workOrigin(w.db.sqlite, { chainId: second, jobId: null })).not.toBe('person')
})
