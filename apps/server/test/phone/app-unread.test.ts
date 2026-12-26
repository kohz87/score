import type { AppTaskDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { rowsOf } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { asksStart, readTask } from './start-helpers.ts'

// Work that nobody has read starts by no way round, on the phone's door and on the web's (`score-tasks/read-first.ts`).

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { id: agentId } = await addWorker(score)
  const read = (id: string) => readTask(phone, id)
  const act = (task: AppTaskDetail, action: string, more: object = {}) =>
    phone.ask('POST', `/tasks/${task.id}/act`, { key: randomUUID(), action, seen: task.changedAt, ...more }) // prettier-ignore
  const edit = (task: AppTaskDetail, more: object) =>
    phone.ask('POST', `/tasks/${task.id}/edit`, { key: randomUUID(), seen: task.changedAt, ...more }) // prettier-ignore
  const row = (id: string) =>
    rowsOf(score, 'SELECT status, wanted, tries FROM score_tasks WHERE id = ?', id)[0]!
  const mark = (id: string) =>
    score.server.db.sqlite.prepare("INSERT INTO outside_words (kind, id, source, at) VALUES ('task', ?, 'strangers', ?) ON CONFLICT DO NOTHING").run(id, new Date().toISOString()) // prettier-ignore
  return { score, phone, agentId, read, act, edit, row, mark }
}
const actions = ({ moves }: AppTaskDetail) => moves!.map(({ action }) => action)

test.each(['outside', 'rule', 'chain', 'origin'] as const)(
  'work that asks for its start (%s) and was left goes on by no press, not through Done either',
  async (asks) => {
    const { score, phone, agentId, read, act, edit, row, mark } = await world()
    const id = asksStart(score, { assignee: agentId, asksStart: asks })
    if (asks === 'outside') mark(id)
    expect((await act(await read(id), 'leave')).status).toBe(200)
    const left = await read(id)
    expect(actions(left)).toEqual(['complete', 'archive'])
    expect(left.onlyInScore).toMatch(/^Nobody has started this task yet/)
    expect((await act(left, 'start')).json.error.code).toBe('only_in_score')
    expect((await edit(left, { when: { kind: 'now' } })).json.error.code).toBe('only_in_score')

    expect((await act(left, 'complete')).status).toBe(200)
    const done = await read(id)
    expect([actions(done), done.canChange]).toEqual([['reopen', 'archive'], false])
    expect((await act(done, 'restart')).json.error.code).toBe('only_in_score')
    expect((await act(done, 'request_changes', { text: 'Go on' })).json.error.code).toBe('only_in_score') // prettier-ignore
    const change = { text: 'Go on', seen: done.changedAt }
    expect((await phone.ask('POST', `/tasks/${id}/change`, change)).status).toBe(409)
    expect((await act(done, 'reopen')).status).toBe(200)
    expect(actions(await read(id))).toEqual(['complete', 'archive'])
    expect(row(id)).toEqual({ status: 'todo', wanted: 0, tries: 0 })
  },
  60_000,
)

test('one that stopped before it ever began offers no Try again and no other agent', async () => {
  const { score, agentId, read, act, edit, row, mark } = await world()
  const at = new Date(Date.now() + 3_600_000).toISOString()
  const id = asksStart(score, { assignee: agentId, asksStart: undefined, wanted: true, when: { at } }) // prettier-ignore
  mark(id)
  score.server.db.tx((sqlite) => moveTask(sqlite, id, 'block', new Date().toISOString(), { text: 'T-1 was archived.' })) // prettier-ignore
  const task = await read(id)
  expect(task.need!.buttons.map(({ action }) => action)).not.toContain('unblock')
  for (const action of ['unblock', 'give', 'answer', 'restart'])
    expect(actions(task), action).not.toContain(action)
  expect((await act(task, 'unblock')).json.error.code).toBe('only_in_score')
  const { id: other } = await addWorker(score)
  expect((await edit(task, { agentId: other, when: { kind: 'now' } })).status).toBe(403)
  expect(row(id)).toMatchObject({ status: 'blocked', tries: 0 })
}, 60_000)

test('on the web it starts only for the version whose text was read, and by no way round', async () => {
  const { score, agentId, read, act, row, mark } = await world()
  const id = asksStart(score, { assignee: agentId })
  mark(id)
  await act(await read(id), 'leave')
  const press = (action: string, more: object = {}) =>
    score.request('POST', `/api/tasks/${id}/actions`, { action, ...more })
  const shown = async () => (await read(id)).changedAt
  expect((await press('start')).statusCode).toBe(409)
  expect(
    (await score.request('PATCH', `/api/tasks/${id}`, { when: { kind: 'now' } })).statusCode,
  ).toBe(409)
  expect((await press('complete')).statusCode).toBeLessThan(300)
  expect((await press('restart', { seen: await shown() })).statusCode).toBe(409)
  expect((await press('request_changes', { text: 'Go on', seen: await shown() })).statusCode).toBe(
    409,
  )
  expect((await press('reopen')).statusCode).toBeLessThan(300)
  expect(row(id)).toEqual({ status: 'todo', wanted: 0, tries: 0 })
  expect((await press('start', { seen: await shown() })).statusCode).toBeLessThan(300)
  expect(row(id)['wanted']).toBe(1)
}, 60_000)
