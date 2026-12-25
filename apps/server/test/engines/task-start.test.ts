import { afterEach, beforeEach, expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { HttpError } from '../../src/errors.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { migrated, storeAgent } from './engines-helpers.ts'
import { engineTakesWork, NOW, ownWorld } from './own-work-helpers.ts'

// Decision 229 at the way in: who may start at a set time is asked before the time is stored.

let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let hermes: ReturnType<typeof ownWorld>['hermes']
let undo: () => void
beforeEach(() => {
  undo = engineTakesWork('claude-code', true)
  db = migrated()
  ;({ ingest, port, hermes } = ownWorld(db))
  storeAgent(db, 'claude', 'claude-code')
})
afterEach(async () => {
  undo()
  await ingest.close()
})
let key = 0
const at = new Date(NOW + 3_600_000).toISOString()
const timed = { kind: 'wait' as const, at }
const allow = (on: boolean) =>
  db.sqlite.prepare("UPDATE coding_agents SET may_schedule = ? WHERE id = 'claude'").run(Number(on))
const code = async (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error instanceof HttpError ? [error.status, error.code] : error),
  )
const count = () => db.sqlite.prepare('SELECT count(*) AS n FROM score_tasks').get()?.['n']

test('an agent that may not work on schedules gets no time, on any way there, and is told what allows it', async () => {
  const no = [422, 'not_on_schedules']
  const make = (assignee: string, when: Parameters<EnginePort['createTask']>[0]['when'], key: string) => port.createTask({ title: 'Look', assignee, when }, key) // prettier-ignore
  await expect(make('claude', timed, 'a')).rejects.toThrow(
    'claude may not work on schedules, so it can’t start at a set time. Allow “May work on schedules” on its page, under Access, or start this yourself.',
  )
  expect(count()).toBe(0)
  // Behind another task it is the person's work, as it was before.
  const first = await port.createTask({ title: 'First', assignee: 'claude' }, 'b')
  const after = await make('claude', { kind: 'wait', after: [first.id] }, 'c')
  expect(after.start).toMatchObject({ wanted: true, at: null, by: 'you' })
  expect(await code(port.patchTask(after.id, { when: timed }))).toEqual(no)
  // A task that has a time can't be passed to it either.
  const other = await make('reviewer', timed, 'd')
  expect(await code(port.patchTask(other.id, { assignee: 'claude' }))).toEqual(no)
  expect((await port.getTask(other.id)).assignee).toBe('reviewer')
  allow(true)
  expect((await port.patchTask(other.id, { assignee: 'claude' })).start?.at).toBe(at)
  expect((await port.patchTask(after.id, { when: timed })).start?.at).toBe(at)
  // Taken back later: what it has already stays editable in everything else but starts nothing (`originRefusal`).
  allow(false)
  const { title, start } = await port.patchTask(other.id, { title: 'Another title' })
  expect([title, start?.at]).toEqual(['Another title', at])
  expect(await code(port.patchTask(other.id, { when: timed }))).toEqual(no)
  expect(await code(port.taskAction({ taskId: other.id, action: 'start_now' }))).toBeNull()
})

test('what begins the first of a chain is asked of every task of it, before anything is stored', async () => {
  const no = [422, 'not_on_schedules']
  const make = (assignee: string, when?: Parameters<EnginePort['createTask']>[0]['when']) =>
    port.createTask({ title: 'Look', assignee, when }, `k${++key}`)
  const first = await make('reviewer', timed)
  const second = await make('reviewer', { kind: 'wait', after: [first.id] })
  // Two tasks away from the one with the time.
  await expect(make('claude', { kind: 'wait', after: [second.id] })).rejects.toThrow(
    'claude may not work on schedules, so it can’t go on after T-1, which starts by itself. Allow “May work on schedules” on its page, under Access, or start this yourself.',
  )
  expect(count()).toBe(2)
  // A task it already waits for gets a time later.
  const mine = await make('reviewer')
  const behind = await make('claude', { kind: 'wait', after: [mine.id] })
  await expect(port.patchTask(mine.id, { when: timed })).rejects.toThrow(/^T-4 waits for this task\. claude may not work/) // prettier-ignore
  expect((await port.getTask(mine.id)).start?.at).toBeNull()
  expect(await code(port.patchTask(behind.id, { when: { kind: 'wait', after: [first.id] } }))).toEqual(no) // prettier-ignore
  allow(true)
  expect((await port.patchTask(mine.id, { when: timed })).start?.at).toBe(at)
  // Taken back later: another time of the first is no new choice for the one behind it.
  allow(false)
  const later = new Date(NOW + 7_200_000).toISOString()
  expect((await port.patchTask(mine.id, { when: { kind: 'wait', at: later } })).start?.at).toBe(
    later,
  )
  allow(true)
  // From outside Score it never works, whatever its page allows.
  db.sqlite.prepare("UPDATE score_tasks SET began = 'outside' WHERE id = ?").run(first.id)
  await expect(make('claude', { kind: 'wait', after: [second.id] })).rejects.toThrow(
    'claude works only for you, so it can’t go on after T-1, which was started from outside Score. Choose another agent, or start this yourself.',
  )
  expect(count()).toBe(4)
})

test('a task that Hermes keeps gets no time, and the check for an old copy never reaches Hermes', async () => {
  expect(await code(port.patchTask('t_builder', { when: timed }))).toEqual([409, 'conflict'])
  expect(await code(port.taskAction({ taskId: 't_builder', action: 'start_now' }))).toEqual([409, 'conflict']) // prettier-ignore
  hermes.calls.length = 0
  expect((await port.patchTask('t_builder', { title: 'x', seen: at })).id).toBe('t_builder')
  const sent = hermes.calls.filter(({ method }) => method === 'patchTask').map(({ args }) => args)
  expect(sent).toEqual([['t_builder', { title: 'x' }]])
})

test('two windows: the second save is told, and nothing of the first is lost', async () => {
  const made = await port.createTask({ title: 'Look', assignee: 'reviewer' }, 'a')
  await port.patchTask(made.id, { when: timed, seen: made.updatedAt })
  expect(await code(port.patchTask(made.id, { title: 'Other', seen: made.updatedAt }))).toEqual([409, 'task_changed']) // prettier-ignore
  expect(await port.getTask(made.id)).toMatchObject({ title: 'Look', start: { at } })
})
