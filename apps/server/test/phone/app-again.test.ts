import type { AppTaskDetail } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { moveTask } from '../../src/domain/score-tasks/store.ts'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'
import { readTask } from './start-helpers.ts'

// What is sent again after something broke off, and what a result says of the files of its work (PLAN RT.A4, after its review).

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function world() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const { id: agentId } = await addWorker(score)
  const { sqlite } = score.server.db
  const status = (id: string) =>
    String(rowsOf(score, 'SELECT status FROM score_tasks WHERE id = ?', id)[0]!['status'])
  const ended = (id: string) => until(() => ['review', 'blocked', 'done'].includes(status(id)))
  const make = async (more: object) =>
    (await phone.good('POST', '/tasks', { key: randomUUID(), title: 'A task', agentId, ...more })).id as string // prettier-ignore
  return { score, phone, agentId, sqlite, status, ended, make }
}
const reply = (task: AppTaskDetail) => task.result!
const onlyThere = (task: AppTaskDetail) =>
  reply(task).parts.flatMap((part) => part.kind === 'other' && /only in Score/.test(part.text) ? [part.text] : []) // prettier-ignore

test('a new task whose key Score had no time to note isn’t started by a late second try', async () => {
  const { score, phone, agentId, sqlite } = await world()
  const notAfter = new Date(Date.now() + 1500).toISOString()
  const body = { key: randomUUID(), title: 'Late', agentId, when: { kind: 'now' }, notAfter }
  const { id } = await phone.good('POST', '/tasks', body)
  const row = () => rowsOf(score, 'SELECT status, wanted FROM score_tasks WHERE id = ?', id)[0]!
  await until(() => ['review', 'blocked', 'done'].includes(String(row()['status'])))
  // As it stands when Score ends right after making it.
  score.server.db.tx((tx) => moveTask(tx, id, 'reopen', new Date().toISOString(), { author: 'you' })) // prettier-ignore
  sqlite.exec('DELETE FROM phone_sends')
  await until(() => Date.now() > Date.parse(notAfter))
  expect(await phone.good('POST', '/tasks', body)).toEqual({ id, again: false, notStarted: true })
  expect(row()).toEqual({ status: 'todo', wanted: 0 })
  expect((await phone.good('POST', '/tasks', body)).again).toBe(true)
}, 60_000)

test('a Stop that its engine didn’t take reaches it when it is pressed again', async () => {
  const { phone, sqlite, status, make } = await world()
  const id = await make({ start: 'now', title: 'Go [fake:slow]' })
  // Its run is stored a moment after its turn.
  const runs = () => sqlite.prepare("SELECT m.run_id FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE m.state = 'active' AND r.status = 'running'").all() // prettier-ignore
  await until(() => status(id) === 'running' && runs().length > 0)
  const runId = String(runs()[0]!['run_id'])
  const engine = (name: string) =>
    sqlite.prepare('UPDATE runs SET runtime = ? WHERE id = ?').run(name, runId)
  const body = { key: randomUUID(), action: 'stop', seen: (await readTask(phone, id)).changedAt }
  const press = () => phone.ask('POST', `/tasks/${id}/act`, body)
  engine('one-that-is-gone')
  expect((await press()).status).toBeGreaterThanOrEqual(400)
  engine('score')
  expect(status(id)).toBe('running')
  expect((await press()).json).toEqual({ id, again: false })
  await until(() => status(id) === 'todo')
}, 60_000)

test('a file is of the result that the phone read, and of no later one', async () => {
  const { phone, ended, make } = await world()
  const id = await make({ start: 'now', check: false })
  await ended(id)
  const { id: said } = reply(await readTask(phone, id))
  const get = (message: string) => phone.ask('GET', `/tasks/${id}/files/0?message=${message}`)
  // It has none, which is another answer than that it is another result.
  expect((await get(said)).status).toBe(404)
  const other = await get('msg_other')
  expect([other.status, other.json.error.code]).toEqual([409, 'changed'])
}, 60_000)

test('a result says how many files of the work it doesn’t show, once each', async () => {
  const { score, phone, agentId, sqlite, ended, make } = await world()
  const id = await make({ start: 'now', check: false })
  await ended(id)
  expect(onlyThere(await readTask(phone, id))).toEqual([])
  const { id: said } = reply(await readTask(phone, id))
  const { run_id: runId, parts } = rowsOf(score, 'SELECT r.run_id, m.parts FROM messages m JOIN message_runs r ON r.message_id = m.id WHERE m.id = ?', said)[0]! // prettier-ignore
  const wrote = (seq: number, path: string) =>
    sqlite.prepare("INSERT INTO tool_calls (run_id, seq, tool, preview, status, started_at, ended_at) SELECT ?, ?, 'write_file', ?, 'ok', started_at, started_at FROM score_tasks WHERE id = ?").run(String(runId), seq, path, id) // prettier-ignore
  wrote(901, 'notes/one.md')
  expect(onlyThere(await readTask(phone, id))).toEqual(['1 file is only in Score.'])
  wrote(902, 'two.md')
  wrote(903, 'two.md')
  expect(onlyThere(await readTask(phone, id))).toEqual(['2 files are only in Score.'])
  // One of them is handed over too: it stands in the message itself.
  const handed = { kind: 'workspace', agentId, path: 'two.md', name: 'two.md' }
  sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(JSON.stringify([...JSON.parse(String(parts)), handed]), said) // prettier-ignore
  const shown = await readTask(phone, id)
  expect(reply(shown).parts.filter(({ kind }) => kind === 'file')).toHaveLength(1)
  expect(onlyThere(shown)).toEqual(['1 file is only in Score.'])
}, 60_000)
