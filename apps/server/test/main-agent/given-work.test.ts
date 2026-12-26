import { afterEach, beforeEach, expect, test } from 'vitest'
import { noteStrangers, outsideSince } from '../../src/domain/connector-sign-in/strangers.ts'
import { mainAgent, newMainChat } from '../../src/domain/main-agent/main.ts'
import { GIVEN_TOOLS } from '../../src/domain/main-agent/given-tools.ts'
import { anywayChoices, setAnyway } from '../../src/domain/main-agent/start-anyway.ts'
import { mainSection } from '../../src/domain/main-agent/team-text.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { HttpError } from '../../src/errors.ts'
import type { Caller, HandlerDeps, OwnTool } from '../../src/mcp/handlers/types.ts'
import { ownToolSpecs } from '../../src/runtimes/score/tools/own-tools.ts'
import type { Running } from '../domain/exchange-harness.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-6 (4, 6b, 6d, 6e, 7e): refusals, questions that go back to the giver, the card once more, and the owner's choice.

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
const [answerTool, askTool] = GIVEN_TOOLS
const view = (id: string) => getTask(w.db.sqlite, id, w.tick())!
const mail = (jobId = w.home.jobId) => w.db.tx((tx) => noteStrangers(tx, { jobId }))
function turn(text = 'Do it') {
  w.talk('lead', text)
  w.dispatch()
  return w.leads()!
}
async function use(tool: OwnTool, from: Running, args: object): Promise<string> {
  const caller = { agentId: from.agentId, via: 'engine', runId: from.runId, reply: 'r', assertOpen: () => undefined } as Caller // prettier-ignore
  try {
    return JSON.stringify(
      await tool.run(caller, args, { ingest: w.ingest } as unknown as HandlerDeps),
    )
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return error.code
  }
}
const inputOf = (one: Running) =>
  String(w.db.sqlite.prepare('SELECT input FROM message_runs WHERE turn_id = ?').get(one.turnId)!['input']) // prettier-ignore

test('4: who can’t take it: the true reason and who can, one other way, then a card for the person with the way out', async () => {
  w.db.sqlite.prepare("UPDATE agent_lifecycle SET state = 'needs_attention' WHERE agent_id = 'builder'").run() // prettier-ignore
  const run = turn()
  // The list it reads says so before it asks.
  expect(mainSection(w.db.sqlite, 'lead', w.home.jobId)).toMatch(
    /- builder · .*not now: it isn’t set up right/,
  )
  const give = () => w.give(run, { title: 'Look', body: 'All of it', agentId: 'builder' })
  expect(await give()).toBe('cannot_take')
  expect(w.tasks()).toEqual([])
  expect(await give()).toBe('cannot_take')
  const [card, ...more] = w.tasks()
  expect(more).toEqual([])
  expect(view(card!.id)).toMatchObject({
    ...{ title: 'Look', column: 'needs_you', assignee: null, need: { kind: 'problem' } },
    note: expect.stringMatching(/builder can’t take a task: it isn’t set up right.*Give it to another agent, or leave it\.$/) as string, // prettier-ignore
  })
  // The person decides who does this now, so no other agent gets it as well, by its title or by its text.
  expect(await w.give(run, { title: ' look ', agentId: 'reviewer' })).toBe('cannot_take')
  expect(await w.give(run, { title: 'Again', body: 'All  of it', agentId: 'reviewer' })).toBe('cannot_take') // prettier-ignore
  for (let i = 0; i < 4; i += 1) expect(await give()).toBe('cannot_take')
  expect(w.tasks()).toHaveLength(1)
  // Other work still finds its agent, and another refused gift has a card of its own.
  expect(await w.give(run, { title: 'Something else', agentId: 'reviewer' })).toHaveProperty('id')
  for (let i = 0; i < 4; i += 1) await w.give(run, { title: 'Third', agentId: 'builder' })
  expect(w.tasks()).toHaveLength(3)
})

test('7e: a question goes to the giver, who answers from what it knows; the person isn’t asked', async () => {
  const run = turn()
  const { id } = (await w.give(run, { title: 'Paint', agentId: 'builder' })) as Made
  w.end(run)
  await w.wake()
  const work = w.dispatch()[0]!
  w.say(work, 'block', 'Which color?', { question: true, choices: ['Blue'] })
  w.end(work)
  await w.wake()
  expect(view(id)).toMatchObject({ column: 'working', badge: { kind: 'asks_giver' }, need: null })
  const asked = w.dispatch()[0]!
  expect(asked.agentId).toBe('lead')
  expect(inputOf(asked)).toMatch(/question\. builder asks you\.[\s\S]*> Which color\?/)
  expect(ownToolSpecs(w.db.sqlite, asked).map(({ name }) => name)).toContain('tasks.answer')
  expect(await use(answerTool!, asked, { taskId: id, answer: 'Blue' })).toContain('"ok":true')
  w.end(asked)
  await w.wake()
  const again = w.dispatch()[0]!
  expect(again.agentId).toBe('builder')
  expect(inputOf(again)).toContain('> Which color?')
  expect(inputOf(again)).toContain('lead, who gave you this task, answers:\n\nBlue')
  // Only once, and nobody else can.
  expect(await use(answerTool!, asked, { taskId: id, answer: 'Red' })).not.toContain('"ok":true')
})

test('7e: when the giver leaves it, or either side has read words from outside, the person is asked, never both', async () => {
  for (const how of ['left', 'work marked', 'giver marked'] as const) {
    const run = turn()
    const { id } = (await w.give(run, { title: how, agentId: 'builder' })) as Made
    w.end(run)
    await w.wake()
    const work = w.dispatch()[0]!
    if (how === 'giver marked') mail()
    if (how === 'work marked') mail(w.task(id).job_id!)
    w.say(work, 'block', 'Which color?', { question: true, choices: [] })
    w.end(work)
    await w.wake()
    const asks = w.dispatch()[0]!
    if (how === 'left') {
      expect(view(id).need, how).toBeNull()
      w.end(asks)
      await w.wake()
    } else expect(inputOf(asks)).toContain('question. builder asks the person')
    expect(view(id), how).toMatchObject({ column: 'needs_you', need: { kind: 'question' } })
    for (const one of w.active()) w.end(one)
    await w.wake()
    // What the work had read has come to Home with it: the next round is without that mark.
    if (how !== 'giver marked') w.db.sqlite.exec('DELETE FROM outside_words')
  }
})

test('6d: `tasks.ask_start` shows the card again and starts nothing; the person’s press does, at once', async () => {
  mail()
  const run = turn()
  const { id, startsByItself } = (await w.give(run, { title: 'Look', agentId: 'builder' })) as Made
  expect(startsByItself).toBe(false)
  w.end(run)
  const next = turn('Start it')
  const card = () => w.db.sqlite.prepare('SELECT message_id FROM passed_tasks WHERE task_id = ?').get(id)!['message_id'] // prettier-ignore
  const before = card()
  expect(await use(askTool!, next, { taskId: id })).toContain('Nothing has started')
  expect(card()).not.toBe(before)
  await w.wake()
  expect(view(id)).toMatchObject({
    column: 'needs_you',
    need: { kind: 'start' },
    hermesStatus: 'todo',
  })
  w.act(id, 'start')
  await w.wake()
  expect(w.status(id)).toBe('running')
  expect(await use(askTool!, next, { taskId: id })).toBe('conflict')
  expect(await use(askTool!, next, { taskId: 'st_nobody' })).toBe('not_found')
})

test('6b: a new chat on Home is clean, and says when the old one was marked', async () => {
  expect(outsideSince(w.db.sqlite, w.home.jobId)).toBeNull()
  mail()
  expect(outsideSince(w.db.sqlite, w.home.jobId)).toMatchObject({ source: 'strangers' })
  w.db.tx((tx) => newMainChat(tx, w.tick()))
  const fresh = mainAgent(w.db.sqlite)!
  expect(fresh.roomId).toBe(w.home.roomId)
  expect(fresh.jobId).not.toBe(w.home.jobId)
  expect(outsideSince(w.db.sqlite, fresh.jobId)).toBeNull()
})

test('6e: “start it anyway” takes the password, not every agent can be ticked, and it ends with new rights', async () => {
  const { sqlite } = w.db
  for (const [id, permission] of [
    ['coder', 'workspace-write'],
    ['mighty', 'full'],
  ] as const) {
    storeAgent(w.db, id, 'codex')
    sqlite.prepare('UPDATE coding_agents SET permission = ? WHERE id = ?').run(permission, id)
    sqlite
      .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
      .run(id, '{"runtime":"codex"}')
    sqlite.prepare("INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES (?, ?, 'ready')").run(id, crypto.randomUUID()) // prettier-ignore
  }
  const set = (agentId: string, on = true, verified = true) =>
    w.db.tx((tx) => setAnyway(tx, { giver: 'lead', agentId, on, verified }, w.tick()))
  expect(() => set('coder', true, false)).toThrow('security password')
  expect(() => set('mighty')).toThrow('full access')
  const problems = Object.fromEntries(anywayChoices(sqlite).map(({ agentId, problem }) => [agentId, problem])) // prettier-ignore
  expect(problems).toMatchObject({ coder: null, mighty: expect.stringContaining('full access') as string }) // prettier-ignore
  mail()
  const run = turn()
  const give = async (agentId: string) =>
    ((await w.give(run, { title: 'Look', agentId })) as Made).startsByItself
  expect(await give('coder')).toBe(false)
  set('coder')
  expect(await give('coder')).toBe(true)
  // Another agent isn't ticked, and more rights end it.
  expect(await give('mighty')).toBe(false)
  sqlite.prepare("UPDATE coding_agents SET permission = 'full' WHERE id = 'coder'").run()
  expect(await give('coder')).toBe(false)
  sqlite.prepare("UPDATE coding_agents SET permission = 'workspace-write' WHERE id = 'coder'").run()
  sqlite.prepare("UPDATE coding_agents SET workspace = '/' WHERE id = 'coder'").run()
  expect(await give('coder')).toBe(false)
  set('coder', false, false)
  expect(anywayChoices(sqlite).some(({ on }) => on)).toBe(false)
})
