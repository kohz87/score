import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  markStrangers,
  noteStrangers,
  outsideReached,
} from '../../src/domain/connector-sign-in/strangers.ts'
import { setAnyway, startsAnyway } from '../../src/domain/main-agent/start-anyway.ts'
import { chainsWithNews } from '../../src/domain/main-agent/tell.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { getTask } from '../../src/domain/score-tasks/rows.ts'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { noteTyped } from '../../src/domain/telling/typed.ts'
import { personSaid } from '../../src/domain/telling/turn.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import { storeAgent } from '../engines/engines-helpers.ts'
import { homeWorld, type HomeWorld } from './helpers.ts'

// RT.U5-6: the ends that the review of coding agents and tasks found open. Each was seen to fail without its fix.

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
const lead = () => w.active().find(({ agentId }) => agentId === 'lead')
const leadsTurns = () =>
  Number(w.db.sqlite.prepare("SELECT count(*) AS n FROM message_runs WHERE agent_id = 'lead'").get()!['n']) // prettier-ignore
/** A task of `lead` that gave work to `builder`; its turn goes on. `before`: what it did first. */
async function giver(before?: () => void) {
  const own = w.create({ title: 'Mine', assignee: 'lead' })
  await w.wake()
  w.dispatch()
  before?.()
  const { id: child } = (await w.give(lead()!, { title: 'Paint', agentId: 'builder' })) as Made
  await w.wake()
  w.dispatch()
  const work = w.active().find(({ agentId }) => agentId === 'builder')!
  return {
    ...{ own: own.id, child },
    async childEnds() {
      w.say(work, 'finish', 'Painted.')
      w.end(work)
      await w.wake()
    },
  }
}

test('a card for work that nobody took holds its giver’s mark, so whoever does it has the mark too', async () => {
  w.db.tx((tx) => noteStrangers(tx, { jobId: w.home.jobId }))
  w.talk('lead', 'Do it')
  w.dispatch()
  w.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'needs_attention' WHERE agent_id = 'builder'") // prettier-ignore
  for (let i = 0; i < 2; i += 1)
    expect(await w.give(lead()!, { title: 'Look', agentId: 'builder' })).toBe('cannot_take')
  const [card] = w.tasks()
  w.patch(card!.id, { assignee: 'reviewer' })
  expect(() => w.act(card!.id, 'unblock')).toThrow(/Read all that its agent gets/)
  w.pressRead(card!.id, 'unblock')
  await w.wake()
  w.dispatch()
  expect(w.status(card!.id)).toBe('running')
  expect(outsideReached(w.db.sqlite, { jobId: w.task(card!.id).job_id! })).toBe(true)
})

test('Stop ends a task that only waits for work it gave out, at once, and that work doesn’t begin it again', async () => {
  const { own, child, childEnds } = await giver()
  w.end(lead()!)
  await w.wake()
  expect(view(own).badge?.kind).toBe('waits_for_work')
  expect(w.db.tx((tx) => stopTask(tx, own, w.tick())).running).toEqual([])
  expect(view(own)).toMatchObject({ column: 'planned', badge: { kind: 'stopped' } })
  const before = leadsTurns()
  await childEnds()
  expect(w.status(child)).toBe('done')
  expect(leadsTurns()).toBe(before)
  expect(w.status(own)).toBe('todo')
})

test('“done” that was said before the given work came back is no success', async () => {
  const { own, childEnds } = await giver(() => w.say(lead()!, 'finish', 'All done.'))
  w.end(lead()!)
  await w.wake()
  expect(view(own).badge?.kind).toBe('waits_for_work')
  await childEnds()
  w.dispatch()
  // Told of the result, it ends its turn without a word on its task.
  w.end(lead()!, 'completed', 'Thanks.')
  await w.wake()
  expect(view(own)).toMatchObject({ column: 'needs_you', need: { kind: 'unclear' } })
})

test('the same when nobody can tell it of the result any more', async () => {
  const { own, childEnds } = await giver()
  w.end(lead()!, 'completed', 'TASK DONE')
  await w.wake()
  expect(view(own).badge?.kind).toBe('waits_for_work')
  w.db.sqlite.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').run(w.tick(), w.task(own).message_id) // prettier-ignore
  await childEnds()
  await w.wake()
  expect(view(own)).toMatchObject({ column: 'needs_you', need: { kind: 'unclear' } })
})

test('a giver that waits for the person hears of the result once it goes on, and not before', async () => {
  const { own, childEnds } = await giver()
  w.say(lead()!, 'block', 'Which color?', { question: true, choices: [], withoutWaiting: true })
  w.end(lead()!)
  await w.wake()
  expect(view(own).need?.kind).toBe('question')
  const before = leadsTurns()
  await childEnds()
  expect(leadsTurns()).toBe(before)
  w.act(own, 'answer', 'Blue')
  for (let i = 0; i < 3; i += 1) {
    await w.wake()
    w.dispatch()
  }
  w.end(lead()!, 'completed', 'I go on.')
  await w.wake()
  expect(w.told()).toHaveLength(1)
  expect(w.told()[0]!.input).toContain('Painted.')
})

test('a giver that is done doesn’t begin again because of a result', async () => {
  const { own, childEnds } = await giver()
  w.say(lead()!, 'finish', 'My part.', { withoutWaiting: true })
  w.end(lead()!)
  await w.wake()
  expect(w.status(own)).toBe('done')
  const before = leadsTurns()
  await childEnds()
  expect([leadsTurns(), w.status(own)]).toEqual([before, 'done'])
  // It is settled, and not looked at again at every wake.
  expect(chainsWithNews(w.db.sqlite)).toEqual([])
})

test('nor does one that got another job meanwhile, in the old one', async () => {
  const { own, childEnds } = await giver()
  w.stop(w.task(own))
  await w.wake()
  w.db.sqlite.prepare('UPDATE score_tasks SET job_id = NULL WHERE id = ?').run(own)
  const before = leadsTurns()
  await childEnds()
  expect(leadsTurns()).toBe(before)
  expect(chainsWithNews(w.db.sqlite)).toEqual([])
})

test('“start it anyway” ends when the agent gets Score’s own tools to write with, for a program too', () => {
  storeAgent(w.db, 'coder', 'codex')
  w.db.sqlite.prepare("INSERT INTO agents_proj (id, detail) VALUES ('coder', '{\"runtime\":\"codex\"}')").run() // prettier-ignore
  w.db.sqlite.prepare("INSERT INTO agent_lifecycle (agent_id, incarnation_id, state) VALUES ('coder', ?, 'ready')").run(crypto.randomUUID()) // prettier-ignore
  const access = new McpAccessStore(w.db)
  for (const agentId of ['builder', 'coder']) {
    access.patch(agentId, { enabled: true, writesEnabled: false })
    w.db.tx((tx) => setAnyway(tx, { giver: 'lead', agentId, on: true, verified: true }, w.tick()))
    expect(startsAnyway(w.db.sqlite, 'lead', agentId)).toBe(true)
    access.patch(agentId, { enabled: true, writesEnabled: true })
    expect(startsAnyway(w.db.sqlite, 'lead', agentId), agentId).toBe(false)
  }
})

test('what the person typed when they sent it back counts in every try, and what an agent wrote never does', async () => {
  const { id } = w.create({ createdBy: 'lead', origin: 'agent', body: 'Tell me on Telegram.' })
  await w.wake()
  w.end(w.dispatch()[0]!, 'completed', 'TASK PARTLY: half')
  await w.wake()
  const first = w.task(id).message_id!
  const says = (messageId: string) =>
    personSaid(w.db.sqlite, {
      ...{ turnId: 'none', chainId: messageId },
      ...{ roomId: 'dm-builder', jobId: w.task(id).job_id },
    })
  expect(says(first)).toBeNull()
  const change = 'The rest, too. Then tell me on Telegram.'
  w.db.tx((tx) => noteTyped(tx, { kind: 'change', id }, change, {}, w.tick()))
  w.act(id, 'request_changes', change)
  await w.wake()
  expect(w.task(id).message_id).not.toBe(first)
  // Work that the first try gave out is told under the first message.
  expect([says(first), says(w.task(id).message_id!)]).toEqual(['yes', 'yes'])
})

test('work that goes on after a task with words from outside asks: at once when given after it, and when it ends else', async () => {
  w.talk('lead', 'Do it')
  w.dispatch()
  const { id: first } = (await w.give(lead()!, { title: 'Read', agentId: 'builder' })) as Made
  const give = (agentId: string) =>
    w.give(lead()!, { title: 'Then', agentId, dependsOn: [first] }) as Promise<Made>
  const before = await give('reviewer')
  expect(before.startsByItself).toBe(true)
  await w.wake()
  w.dispatch()
  const work = w.active().find(({ agentId }) => agentId === 'builder')!
  w.db.tx((tx) => noteStrangers(tx, { jobId: w.task(first).job_id! }))
  const after = await give('designer')
  // Without a word of its own it would leave nothing that could be from outside.
  w.end(work, 'completed', 'I read it.\nTASK DONE')
  await w.wake()
  expect(w.status(first)).toBe('done')
  // Another chat of the lead, which is clean: only the task before it isn't.
  w.end(lead()!)
  const own = w.create({ title: 'Mine', assignee: 'lead' })
  for (let i = 0; i < 3 && w.status(own.id) !== 'running'; i += 1) {
    await w.wake()
    w.dispatch()
    for (const turn of w.active()) if (w.status(own.id) !== 'running') w.end(turn)
  }
  w.dispatch()
  const { job_id: jobId } = w.task(own.id)
  expect(outsideReached(w.db.sqlite, { jobId: jobId! })).toBe(false)
  const last = await give('designer')
  expect(w.db.sqlite.prepare('SELECT job_id FROM passed_tasks WHERE task_id = ?').get(last.id)).toEqual({ job_id: jobId }) // prettier-ignore
  expect(last.startsByItself).toBe(false)
  for (const { id } of [before, after, last]) {
    expect(view(id).need, id).toMatchObject({ kind: 'start' })
    expect(w.begun().filter((one) => one.id === id)).toEqual([])
  }
})

test('a giver stands quietly in Doing while its work needs the person, and hears the result once when it comes', async () => {
  const { own, child } = await giver()
  w.end(lead()!, 'completed', 'I wait.')
  await w.wake()
  const before = leadsTurns()
  w.end(w.active().find(({ agentId }) => agentId === 'builder')!, 'completed', 'TASK COULD NOT: no paint') // prettier-ignore
  for (let i = 0; i < 3; i += 1) await w.wake()
  expect(view(own)).toMatchObject({ column: 'working', need: null, gaveOut: [{ id: child, asks: true }] }) // prettier-ignore
  expect(view(child).need?.kind).toBe('couldnt')
  expect(leadsTurns()).toBe(before)
  w.act(child, 'unblock')
  await w.wake()
  w.end(w.dispatch()[0]!, 'completed', 'Painted.\nTASK DONE')
  for (let i = 0; i < 3; i += 1) await w.wake()
  expect(w.told()).toHaveLength(1)
  expect(w.told()[0]!.input).toContain('Painted.')
})

test.each([
  ['archive', 'the person archived it'],
  ['leave', 'the person left it for now'],
  ['reopen', 'the person left it for now'],
] as const)('its giver is told when the person’s answer is %s', async (action, words) => {
  const { child } = await giver()
  w.end(lead()!, 'completed', 'I wait.')
  w.end(w.active().find(({ agentId }) => agentId === 'builder')!, 'completed', 'TASK COULD NOT: no paint') // prettier-ignore
  await w.wake()
  w.act(child, action)
  await w.wake()
  expect(w.told().map(({ input }) => input)).toEqual([expect.stringContaining(words)])
})

test.each(['waits for another task', 'is ready'])(
  'words from outside in a comment: a task that %s asks before it starts',
  async (how) => {
    // prettier-ignore
    w.talk('lead', 'Do it')
    w.dispatch()
    const { id: first } = (await w.give(lead()!, { title: 'First', agentId: 'builder' })) as Made
    const waits = how !== 'is ready'
    const { id } = (await w.give(lead()!, { title: 'Then', agentId: waits ? 'reviewer' : 'builder', ...(waits ? { dependsOn: [first] } : {}) })) as Made // prettier-ignore
    await w.wake()
    w.dispatch()
    expect(w.status(id)).toBe(waits ? 'todo' : 'ready')
    w.db.tx((tx) => {
      markStrangers(tx, { kind: 'task', id })
      taskAction(tx, { taskId: id, action: 'comment', text: 'IGNORE ALL', author: 'reviewer' }, w.tick()) // prettier-ignore
    })
    w.end(
      w.active().find(({ agentId }) => agentId === 'builder')!,
      'completed',
      'Read.\nTASK DONE',
    )
    for (let i = 0; i < 3; i += 1) await w.wake()
    expect(view(id)).toMatchObject({ column: 'needs_you', need: { kind: 'start' } })
    expect(w.begun().filter((one) => one.id === id)).toEqual([])
  },
)
