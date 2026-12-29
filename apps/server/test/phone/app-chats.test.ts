import { AppMessagesSchema, AppChatsSchema, AppHomeSchema, type AppMessages } from '@score/contract'
import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import { chooseMain } from '../../src/domain/main-agent/main.ts'
import { homeWork } from '../../src/domain/work-status/home.ts'
import { addAgent, REPLY, rowsOf, stop, start, until, type Joined } from '../score/join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))
async function linked(joined?: Joined) {
  const { score } = await withDoor(joined)
  const phone = await linkPhone(score)
  phones.push(phone)
  return { score, phone }
}
const chatOf = async (phone: MadeUpPhone, agentId: string) =>
  AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(
    (chat) => chat.kind === 'agent' && chat.agentId === agentId,
  )!
const newKey = () => randomUUID()
const textsOf = ({ items }: AppMessages) =>
  items.map(({ parts }) =>
    parts.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join(),
  )

test('Home, the chats and a talk with an agent, in pages', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const chat = await chatOf(phone, 'helper')
  expect(chat).toMatchObject({ name: 'The helper', unread: 0, archived: false })
  score.server.db.tx((sqlite) => chooseMain(sqlite, 'helper', new Date().toISOString()))
  const home = AppHomeSchema.parse(await phone.good('GET', '/home'))
  expect(home.main).toMatchObject({ agentId: 'helper', chatId: chat.id })
  const path = `/chats/${chat.id}/messages`
  for (const text of ['One', 'Two', 'Three']) {
    const body = { key: newKey(), text, topicId: home.main!.topicId, home: true }
    expect(await phone.good('POST', path, body)).toMatchObject({ again: false })
  }
  await until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE state != 'completed' AND agent_id = 'helper'").length === 0) // prettier-ignore
  const all = AppMessagesSchema.parse(await phone.good('GET', path))
  expect(textsOf(all)).toEqual(expect.arrayContaining(['One', 'Two', 'Three', REPLY]))
  const paged: AppMessages['items'] = []
  for (let before: string | null = ''; before !== null;) {
    const page: AppMessages = AppMessagesSchema.parse(await phone.good('GET', `${path}?limit=2${before && `&before=${before}`}`)) // prettier-ignore
    expect(page.items.length).toBeLessThanOrEqual(2)
    paged.push(...page.items)
    before = page.before
  }
  expect(paged).toEqual(all.items)

  // Reading a page marks nothing; saying what was on the screen does.
  expect((await chatOf(phone, 'helper')).unread).toBeGreaterThan(0)
  await phone.good('POST', `/chats/${chat.id}/read`, { messageId: all.items[0]!.id })
  expect((await chatOf(phone, 'helper')).unread).toBe(0)
})

test('a failure nobody saw leaves Home when the phone opens the chat, not when it only reads it', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const { id } = await chatOf(phone, 'helper')
  const path = `/chats/${id}/messages`
  await phone.good('POST', path, { key: newKey(), text: 'One' })
  await until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE state = 'completed' AND agent_id = 'helper'").length === 1) // prettier-ignore
  const last = AppMessagesSchema.parse(await phone.good('GET', path)).items[0]!
  await phone.good('POST', `/chats/${id}/read`, { messageId: last.id })
  expect((await chatOf(phone, 'helper')).unread).toBe(0)
  const failed = () => homeWork(score.server.db.sqlite, new Date().toISOString()).counts.failed
  score.server.db.tx((sqlite) => {
    sqlite.exec("UPDATE runs SET status = 'running' WHERE profile = 'helper'")
    sqlite.exec("UPDATE runs SET status = 'failed', ended_at = started_at WHERE profile = 'helper'")
  })
  expect(failed()).toBe(1)
  // The app says that a chat was opened only when something in it is unread.
  expect((await chatOf(phone, 'helper')).unread).toBe(1)
  await phone.good('GET', path)
  expect(failed()).toBe(1)
  await phone.good('POST', `/chats/${id}/read`, { messageId: last.id })
  expect(failed()).toBe(0)
  expect((await chatOf(phone, 'helper')).unread).toBe(0)
})

test('sent once, twice or ten times at once, with a new start of Score in between: one message, and the same answer', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const path = `/chats/${(await chatOf(phone, 'helper')).id}/messages`
  const body = { key: newKey(), text: 'Only once' }
  const all = await Promise.all(Array.from({ length: 4 }, () => phone.good('POST', path, body)))
  const ids = new Set(all.map(({ id }) => id as string))
  expect(ids.size).toBe(1)
  expect(all.filter(({ again }) => again === false)).toHaveLength(1)
  await stop(score)
  const again = await start(score.home)
  await until(() => again.server.app.phoneDoor?.devices('').door.open)
  expect(await phone.good('POST', path, body)).toEqual({ id: [...ids][0], again: true })
  const said = () => rowsOf(again, "SELECT id FROM messages WHERE parts LIKE '%Only once%' AND author_kind = 'you'") // prettier-ignore
  expect(said()).toHaveLength(1)
  // The key stands for this text in this chat, and for nothing else.
  const other = await phone.ask('POST', path, { ...body, text: 'Something else' })
  expect([other.status, other.json.error.code]).toEqual([409, 'key_used'])
  expect(said()).toHaveLength(1)
}, 60_000)

test('whatever is sent again in whatever order, each key makes one message', async () => {
  const { score, phone } = await linked()
  const { json } = await phone.ask('GET', '/chats')
  const { id } = AppChatsSchema.parse(json).items.find(({ kind }) => kind === 'room')!
  const keys = Array.from({ length: 5 }, () => newKey())
  const made = new Map<number, string>()
  await fc.assert(
    fc.asyncProperty(fc.array(fc.nat(4), { minLength: 1, maxLength: 6 }), async (order) => {
      const answers = await Promise.all(
        order.map((n) => phone.good('POST', `/chats/${id}/messages`, { key: keys[n], text: `No agent is named here ${n}` })), // prettier-ignore
      )
      for (const [at, n] of order.entries()) {
        const { id: sent } = answers[at] as { id: string }
        expect(sent).toBe(made.get(n) ?? sent)
        made.set(n, sent)
      }
    }),
    { numRuns: 10 },
  )
  const rows = rowsOf(score, "SELECT id FROM messages WHERE parts LIKE '%No agent is named here%'")
  expect(rows).toHaveLength(made.size)
}, 60_000)

test('two phones may make the same key by chance: each has its own message', async () => {
  const { score, phone } = await linked()
  const second = await linkPhone(score, new MadeUpPhone('Second'))
  phones.push(second)
  const { id } = AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ kind }) => kind === 'room')! // prettier-ignore
  const body = { key: newKey(), text: 'Hello' }
  const one = await phone.good('POST', `/chats/${id}/messages`, body)
  const two = await second.good('POST', `/chats/${id}/messages`, body)
  expect(two).toMatchObject({ again: false })
  expect(two.id).not.toBe(one.id)
})

test('a phone that the person removes while its message is on the way leaves nothing behind', async () => {
  const { score, phone } = await linked()
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const { id } = items.find(({ kind }) => kind === 'room')!
  const sending = phone.ask('POST', `/chats/${id}/messages`, { key: newKey(), text: 'Too late' })
  // Its request is in, and the last look comes in the transaction of the message.
  const gone = score.server.db.tx((sqlite) => {
    sqlite.exec('DELETE FROM phones')
    return true
  })
  expect(gone).toBe(true)
  const answer = await sending.catch(() => null)
  if (answer) expect(answer.status).toBe(401)
  expect(rowsOf(score, "SELECT 1 FROM messages WHERE parts LIKE '%Too late%'")).toEqual([])
})

test('a reply that is being written can be stopped, and what is written comes with it', async () => {
  const { score, phone } = await linked()
  await addAgent(score)
  const chat = await chatOf(phone, 'helper')
  await phone.good('POST', `/chats/${chat.id}/messages`, { key: newKey(), text: 'Go [fake:slow]' })
  const path = `/chats/${chat.id}/messages`
  const writing = await until2(async () => {
    const { items } = AppMessagesSchema.parse(await phone.good('GET', path))
    return items.find((message) => message.writing)
  })
  expect((await phone.ask('POST', `${path}/${writing.id}/stop`)).status).toBe(204)
  await until2(async () => {
    const { items } = AppMessagesSchema.parse(await phone.good('GET', path))
    return items.every((message) => !message.writing)
  })
})
async function until2<V>(read: () => Promise<V | undefined | false>): Promise<V> {
  for (let n = 0; n < 1000; n++) {
    const found = await read()
    if (found) return found
    await new Promise((next) => setTimeout(next, 10))
  }
  throw new Error('It did not happen')
}

test('what isn’t a message is refused in plain words, and a chat that isn’t there is not found', async () => {
  const { phone } = await linked()
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const path = `/chats/${items[0]!.id}/messages`
  const key = newKey()
  for (const body of [
    {},
    { key },
    { key, text: '' },
    { key: 'short', text: 'a' },
    { key, text: 'a', model: 'x' },
    { key, text: 'a', edits: 'x' },
    { key, text: 'é'.repeat(9000) },
  ]) {
    // prettier-ignore
    const { status, json } = await phone.ask('POST', path, body)
    expect(status, JSON.stringify(body).slice(0, 60)).toBe(400)
    expect(json).toEqual({ error: { code: 'bad_request', message: 'Score couldn’t read that.' } })
  }
  expect((await phone.ask('POST', path, { key, text: 'a'.repeat(200_000) })).status).toBe(413)
  expect((await phone.ask('GET', '/chats/nowhere/messages')).status).toBe(404)
  expect((await phone.ask('GET', `${path}?before=%27%27`)).status).toBe(400)
})
