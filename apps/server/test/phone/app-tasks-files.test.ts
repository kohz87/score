import {
  AppAgentsSchema,
  AppChatsSchema,
  AppDeviceSchema,
  AppMessagesSchema,
  AppTaskDetailSchema,
  AppTasksSchema,
  APP_FILE_MAX,
  FIRST_PHONE_SETTINGS,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, until } from '../score/join-helpers.ts'
import { addWorker } from '../score/tools-join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function linked() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  return { score, phone }
}

test('a task from the phone: made once, done, its result, and a change that its agent is told', async () => {
  const { score, phone } = await linked()
  const { id: agentId } = await addWorker(score)
  const body = { key: randomUUID(), title: 'Look at the numbers', agentId, start: 'now' }
  const [one, two] = await Promise.all([phone.good('POST', '/tasks', body), phone.good('POST', '/tasks', body)]) // prettier-ignore
  expect(one.id).toBe(two.id)
  expect([one.again, two.again].sort()).toEqual([false, true])
  expect(rowsOf(score, "SELECT 1 FROM score_tasks WHERE title = 'Look at the numbers'")).toHaveLength(1) // prettier-ignore
  await until(() => rowsOf(score, "SELECT 1 FROM score_tasks WHERE id = ? AND status IN ('review', 'blocked', 'done')", one.id).length > 0) // prettier-ignore
  const read = async () => AppTaskDetailSchema.parse(await phone.good('GET', `/tasks/${one.id}`))
  const task = await read()
  expect(task).toMatchObject({ title: 'Look at the numbers', agentId, canChange: true })
  expect(task.result?.parts.length).toBeGreaterThan(0)
  const board = AppTasksSchema.parse(await phone.good('GET', '/tasks'))
  expect(board.items.find(({ id }) => id === one.id)?.column).toBe(task.column)

  const change = { text: 'Only of last month, please', seen: task.changedAt }
  expect((await phone.ask('POST', `/tasks/${one.id}/change`, change)).status).toBe(204)
  // Its answer was lost, so it is sent again: the task has moved on, and nothing begins twice.
  expect((await phone.ask('POST', `/tasks/${one.id}/change`, change)).status).toBe(409)
  await until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE input LIKE '%What should change now:%Only of last month, please%'").length > 0) // prettier-ignore
}, 60_000)

test('a task that nobody starts waits, and what can’t be is refused in words', async () => {
  const { score, phone } = await linked()
  const { id: agentId } = await addWorker(score)
  const made = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'Later', agentId, start: 'later' }) // prettier-ignore
  const after = await phone.good('POST', '/tasks', { key: randomUUID(), title: 'After it', agentId, start: 'now', after: [made.id] }) // prettier-ignore
  const { items } = AppTasksSchema.parse(await phone.good('GET', '/tasks'))
  const [first, second] = [made, after].map(({ id }) => items.find((task) => task.id === id)!)
  expect(first).toMatchObject({ column: 'todo', note: null })
  expect(second).toMatchObject({ column: 'todo', note: `Starts after ${first!.key}` })
  const change = await phone.ask('POST', `/tasks/${made.id}/change`, { text: 'a', seen: first!.changedAt }) // prettier-ignore
  expect(change.status).toBe(409)
  expect((await phone.ask('GET', '/tasks/st_nothing')).status).toBe(404)
  expect((await phone.ask('POST', '/tasks', { key: randomUUID(), title: 'x', agentId: 'nobody', start: 'now' })).status).toBeGreaterThanOrEqual(400) // prettier-ignore
})

test('a file goes up, with a message to an agent, and down again by that message only', async () => {
  const { score, phone } = await linked()
  const chat = AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ kind }) => kind === 'room')! // prettier-ignore
  const bytes = Buffer.from('Some notes\nof mine\n')
  const file = await phone.good('POST', '/files?name=notes.txt&type=text/plain', bytes)
  expect(file).toMatchObject({ name: 'notes.txt', size: bytes.length, type: 'text/plain' })
  const send = { key: randomUUID(), text: 'Here', files: [file.id] }
  const { id } = await phone.good('POST', `/chats/${chat.id}/messages`, send)
  const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${chat.id}/messages`))
  const parts = items.find((message) => message.id === id)!.parts
  expect(parts).toContainEqual({ kind: 'file', n: 0, name: 'notes.txt', image: false, size: bytes.length }) // prettier-ignore
  const down = await phone.ask('GET', `/chats/${chat.id}/messages/${id}/files/0`)
  expect(down.bytes.equals(bytes)).toBe(true)
  expect(down.headers['content-type']).toBe('application/octet-stream')
  for (const path of [
    `/chats/${chat.id}/messages/${id}/files/1`,
    `/chats/other/messages/${id}/files/0`,
    `/chats/${chat.id}/messages/other/files/0`,
  ])
    // prettier-ignore
    expect((await phone.ask('GET', path)).status, path).toBe(404)

  // Only what this phone brought: not a file of the web, and not one of another phone.
  const second = await linkPhone(score, new MadeUpPhone('Second'))
  phones.push(second)
  const stolen = await second.ask('POST', `/chats/${chat.id}/messages`, { ...send, key: randomUUID() }) // prettier-ignore
  expect(stolen.status).toBe(400)
})
test('a file that is too large, empty, of an unknown kind or with an odd name isn’t taken', async () => {
  const { score, phone } = await linked()
  const before = rowsOf(score, 'SELECT id FROM media').length
  const text = Buffer.from('a')
  const tries: [number, string, Buffer][] = [
    [413, 'name=a.txt', Buffer.alloc(APP_FILE_MAX + 1, 0x61)],
    [400, 'name=a.txt', Buffer.alloc(0)],
    [415, 'name=a.exe', Buffer.from([0x4d, 0x5a, 0, 0])],
    [400, 'name=..%2F..%2Fa.txt', text],
    [400, 'name=a%00.txt', text],
    [400, '', text],
    [400, 'name=a.txt&path=/etc', text],
  ]
  for (const [status, query, bytes] of tries) {
    const answer = await phone.ask('POST', `/files?${query}`, bytes).catch(() => null)
    // The connection may end while the rest of it is still coming.
    if (answer) expect(answer.status, query).toBe(status)
  }
  expect(rowsOf(score, 'SELECT id FROM media')).toHaveLength(before)
})
test('a file with a key in it stays in Score', async () => {
  const { phone } = await linked()
  const chat = AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ kind }) => kind === 'room')! // prettier-ignore
  const file = await phone.good('POST', '/files?name=env.txt&type=text/plain', Buffer.from(`API_KEY=sk-${'aB3'.repeat(16)}\n`)) // prettier-ignore
  const { id } = await phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text: 'Here', files: [file.id] }) // prettier-ignore
  const down = await phone.ask('GET', `/chats/${chat.id}/messages/${id}/files/0`)
  expect([down.status, down.json.error.code]).toEqual([409, 'only_in_score'])
  expect(down.json.error.message).toMatch(/looks like a key, so it stays in Score/)
})

test('agents with their colour and shape, and the settings of this phone only', async () => {
  const { score, phone } = await linked()
  const { items } = AppAgentsSchema.parse(await phone.good('GET', '/agents'))
  expect(items.length).toBeGreaterThan(2)
  expect(items[0]).toMatchObject({ color: expect.stringMatching(/^#/), shape: expect.any(String) })
  const second = await linkPhone(score, new MadeUpPhone('Second'))
  phones.push(second)
  const settings = { ...FIRST_PHONE_SETTINGS, messages: true, quiet: { on: true, from: '23:00', to: '06:30', timezone: 'Asia/Singapore' } } // prettier-ignore
  await phone.good('PUT', '/device/settings', settings)
  expect(AppDeviceSchema.parse(await phone.good('GET', '/device')).settings).toEqual(settings)
  expect((await second.good('GET', '/device')).settings).toEqual(FIRST_PHONE_SETTINGS)
  for (const bad of [
    { ...settings, more: 1 },
    { ...settings, quiet: { ...settings.quiet, timezone: 'Mars/Base' } },
    { ...settings, quiet: { ...settings.quiet, from: '24:00' } },
  ])
    // prettier-ignore
    expect((await phone.ask('PUT', '/device/settings', bad)).status).toBe(400)
})
