import { AppAgentsSchema, AppTasksSchema, type AppTaskDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { asksStart, readTask } from './start-helpers.ts'

// What a press on the phone does to a task (PLAN RT.A4): the web's moves, for the task as it stood on the screen, once for its key.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { id: agentId } = await addWorker(score)
  const make = async (more: object) =>
    (await phone.good('POST', '/tasks', { key: randomUUID(), title: 'A task', agentId, ...more })).id as string // prettier-ignore
  const read = (id: string) => readTask(phone, id)
  const act = async (task: AppTaskDetail, action: string, more: object = {}) =>
    phone.ask('POST', `/tasks/${task.id}/act`, { key: randomUUID(), action, seen: task.changedAt, ...more }) // prettier-ignore
  const edit = async (task: AppTaskDetail, more: object) =>
    phone.ask('POST', `/tasks/${task.id}/edit`, { key: randomUUID(), seen: task.changedAt, ...more }) // prettier-ignore
  const status = (id: string) => rowsOf(score, 'SELECT status FROM score_tasks WHERE id = ?', id)[0]!['status'] // prettier-ignore
  return { score, phone, agentId, make, read, act, edit, status }
}
const actions = (task: AppTaskDetail) => task.moves!.map(({ action }) => action)

test('from To do to done and back, with what it took, and its result is new until it is opened', async () => {
  const { make, read, act, status } = await world()
  const id = await make({ start: 'later', check: false })
  const first = await read(id)
  expect(actions(first)).toEqual(['start', 'complete', 'archive'])
  expect(first).toMatchObject({ edits: ['who', 'when', 'check'], tookSec: null, cost: null })
  expect((await act(first, 'start')).status).toBe(200)
  await until(() => ['review', 'blocked', 'done'].includes(String(status(id))))
  const ended = await read(id)
  expect(ended.tookSec).toBeGreaterThanOrEqual(0)
  expect(ended.cost).not.toBeNull()
  // An old press, of the card in To do.
  expect((await act(first, 'start')).json.error.code).toBe('changed')
  if (ended.column !== 'done') expect((await act(ended, 'complete')).status).toBe(200)
  const done = await read(id)
  expect(actions(done)).toEqual(['request_changes', 'reopen', 'restart', 'archive'])
  expect((await act(done, 'opened')).status).toBe(200)
  expect((await read(id)).resultNew).toBe(false)
  const change = { key: randomUUID(), text: 'Shorter' }
  const now = await read(id)
  expect((await act(now, 'request_changes', change)).json).toEqual({ id, again: false })
  // Unlike `/change` it may be sent again when its answer was lost.
  expect((await act(now, 'request_changes', change)).json).toEqual({ id, again: true })
  await until(() => ['review', 'blocked', 'done'].includes(String(status(id))))
  if ((await read(id)).column !== 'done') await act(await read(id), 'complete')
  expect((await act(await read(id), 'reopen')).status).toBe(200)
  expect((await read(id)).column).toBe('todo')
  expect((await act(await read(id), 'archive')).status).toBe(200)
  expect(status(id)).toBe('archived')
}, 60_000)

test('a comment whose answer was lost is written once, and a key says one thing only', async () => {
  const { phone, make, read } = await world()
  const id = await make({ start: 'later' })
  const { changedAt: seen } = await read(id)
  const body = { key: randomUUID(), action: 'comment', text: 'Only of last month', seen }
  const say = (more = {}) => phone.ask('POST', `/tasks/${id}/act`, { ...body, ...more })
  const both = await Promise.all([say(), say()])
  expect(both.map(({ json }) => json.again).sort()).toEqual([false, true])
  expect((await say()).json).toEqual({ id, again: true })
  expect((await read(id)).history.filter(({ text }) => text === body.text)).toHaveLength(1)
  expect((await say({ text: 'Another' })).json.error.code).toBe('key_used')
  const other = await make({ start: 'later' })
  expect((await phone.ask('POST', `/tasks/${other}/act`, body)).json.error.code).toBe('key_used')
}, 60_000)

test('a Stop is for the try that the person saw, and for no later one', async () => {
  const { score, make, read, act, status } = await world()
  const id = await make({ start: 'now', title: 'Go [fake:slow]' })
  await until(() => status(id) === 'running')
  const running = await read(id)
  expect(actions(running)).toEqual(['stop'])
  score.server.db.sqlite.prepare('UPDATE score_tasks SET started_at = ? WHERE id = ?').run(new Date(Date.now() + 60_000).toISOString(), id) // prettier-ignore
  expect((await act(running, 'stop')).json.error.code).toBe('changed')
  expect(status(id)).toBe('running')
  score.server.db.sqlite.prepare('UPDATE score_tasks SET started_at = ? WHERE id = ?').run(running.changedAt, id) // prettier-ignore
  expect((await act(running, 'stop')).status).toBe(200)
  await until(() => status(id) === 'todo')
}, 60_000)

test('who does it and when it starts change together or not at all', async () => {
  const { score, phone, make, read, edit } = await world()
  const { id: other } = await addWorker(score)
  const id = await make({ start: 'later' })
  const at = new Date(Date.now() + 7_200_000).toISOString()
  const first = await read(id)
  const past = await edit(first, { agentId: other, when: { kind: 'wait', at: '2020-01-01T00:00:00.000Z' } }) // prettier-ignore
  expect(past.status).toBe(400)
  expect((await read(id)).agentId).toBe(first.agentId)
  const nobody = await edit(first, { agentId: 'nobody-here', check: true })
  expect([nobody.status, nobody.json.error.code]).toEqual([400, 'bad_request'])
  expect((await read(id)).check).toBe(first.check)
  const both = await edit(first, { agentId: other, check: true, when: { kind: 'wait', at, timezone: 'UTC' } }) // prettier-ignore
  expect(both.status).toBe(200)
  const next = await read(id)
  expect(next).toMatchObject({ agentId: other, check: true, start: { at, wanted: true } })
  expect(actions(next)[0]).toBe('start_now')
  expect((await edit(first, { check: false })).json.error.code).toBe('changed')
  expect((await phone.ask('POST', `/tasks/${id}/edit`, { key: randomUUID(), seen: next.changedAt })).status).toBe(400) // prettier-ignore
}, 60_000)

test('what is signed can’t be started by another way: not by a press, an edit, or by leaving it first', async () => {
  const { score, agentId, read, act, edit } = await world()
  const id = asksStart(score, { assignee: agentId })
  const card = await read(id)
  expect(card.moves![0]).toEqual({ action: 'start', label: 'Start', asks: 'finger' })
  expect(card.edits).toEqual(['who', 'check'])
  for (const action of ['start', 'start_now', 'unblock'])
    expect((await act(card, action)).status, action).toBeGreaterThanOrEqual(400)
  expect((await act(card, 'start')).json.error.code).toBe('not_signed')
  for (const when of [
    { kind: 'now' },
    { kind: 'wait', at: new Date(Date.now() + 60_000).toISOString() },
  ])
    // prettier-ignore
    expect((await edit(card, { when })).json.error.code).toBe('not_signed')
  expect(rowsOf(score, 'SELECT wanted FROM score_tasks WHERE id = ?', id)[0]).toEqual({ wanted: 0 })
  score.server.db.sqlite.prepare("INSERT INTO outside_words (kind, id, source, at) VALUES ('task', ?, 'strangers', ?) ON CONFLICT DO NOTHING").run(id, new Date().toISOString()) // prettier-ignore
  expect((await act(card, 'leave')).status).toBe(200)
  const left = await read(id)
  expect(left.need).toBeNull()
  expect(actions(left)).toEqual(['complete', 'archive'])
  expect(left.onlyInScore).toMatch(/Nobody has started this task yet/)
  expect((await act(left, 'start')).json.error.code).toBe('only_in_score')
  expect((await edit(left, { when: { kind: 'now' } })).json.error.code).toBe('only_in_score')
}, 60_000)

test('what waited on the phone too long isn’t made, and what was made is found by its key', async () => {
  const { score, phone, agentId } = await world()
  const count = () => rowsOf(score, "SELECT 1 FROM score_tasks WHERE title = 'Late'").length
  const past = new Date(Date.now() - 1000).toISOString()
  const late = { key: randomUUID(), title: 'Late', agentId, when: { kind: 'now' }, notAfter: past }
  const refused = await phone.ask('POST', '/tasks', late)
  expect([refused.status, refused.json.error.code]).toEqual([409, 'too_late'])
  const timed = { key: randomUUID(), title: 'Late', agentId, when: { kind: 'wait', at: past } }
  const over = await phone.ask('POST', '/tasks', timed)
  expect([over.status, over.json.error.code]).toEqual([409, 'too_late'])
  expect(count()).toBe(0)
  // It arrived in time and the answer was lost.
  const soon = new Date(Date.now() + 1500).toISOString()
  const intime = { ...late, key: randomUUID(), notAfter: soon }
  const { id } = await phone.good('POST', '/tasks', intime)
  await until(() => Date.now() > Date.parse(soon))
  expect(await phone.good('POST', '/tasks', intime)).toEqual({ id, again: true })
  // And when Score broke off between the task and its note of the key.
  score.server.db.sqlite.exec('DELETE FROM phone_sends')
  expect((await phone.good('POST', '/tasks', intime)).id).toBe(id)
  expect(count()).toBe(1)
}, 60_000)

test('the list of agents says who can’t take a task, and the board whether results are looked at', async () => {
  const { score, phone, agentId } = await world()
  const { items } = AppAgentsSchema.parse(await phone.good('GET', '/agents'))
  expect(items.find(({ id }) => id === agentId)!.noTasks).toBeNull()
  for (const { id, noTasks } of items) {
    const answer = await phone.ask('POST', '/tasks', { key: randomUUID(), title: 'x', agentId: id, start: 'later' }) // prettier-ignore
    expect(answer.status < 300, id).toBe(noTasks === null)
  }
  expect(AppTasksSchema.parse(await phone.good('GET', '/tasks')).check).toBe(false)
  await score.api('PUT', '/api/settings/tasks', { check: true })
  expect(AppTasksSchema.parse(await phone.good('GET', '/tasks')).check).toBe(true)
}, 60_000)

test('the files of a result come down by its task, and by no number or task that has none', async () => {
  const { score, phone, make, read, act, status } = await world()
  const id = await make({ start: 'now', title: 'Compare plans', check: false })
  await until(() => ['review', 'blocked', 'done'].includes(String(status(id))))
  // The made-up model hands over no file, so its answer gets one here.
  const up = await phone.good('POST', '/files?name=plans.html&type=text/html', Buffer.from('<h1>Plans</h1>')) // prettier-ignore
  const { id: said, parts } = rowsOf(score, "SELECT m.id, m.parts FROM messages m JOIN message_runs r ON r.message_id = m.id WHERE m.author_kind = 'agent' AND r.input LIKE '%Compare plans%'").at(-1)! // prettier-ignore
  const shown = {
    kind: 'document',
    mediaId: up.id,
    name: up.name,
    contentType: up.type,
    size: up.size,
  }
  score.server.db.sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify([...JSON.parse(String(parts)), shown]), String(said)) // prettier-ignore
  const task = await read(id)
  const file = task.result!.parts.find((part) => part.kind === 'file')!
  expect(file).toMatchObject({ name: 'plans.html', image: false })
  const down = await phone.ask('GET', `/tasks/${id}/files/${file.n}`)
  expect([down.status, down.bytes.length]).toEqual([200, file.size])
  // Only to be kept: no browser would ever run it from here.
  expect(down.headers['content-type']).toBe('application/octet-stream')
  expect(down.headers['content-disposition']).toMatch(/^attachment/)
  const other = await make({ start: 'later' })
  for (const path of [`/tasks/${id}/files/9`, `/tasks/${other}/files/0`, '/tasks/st_none/files/0'])
    expect((await phone.ask('GET', path)).status, path).toBe(404)
  // Off the board it can't be read any more, on the phone.
  if ((await read(id)).column !== 'done') await act(await read(id), 'complete')
  expect((await act(await read(id), 'archive')).status).toBe(200)
  expect((await phone.ask('GET', `/tasks/${id}`)).status).toBe(404)
  expect((await phone.ask('GET', `/tasks/${id}/files/${file.n}`)).status).toBe(404)
}, 60_000)
