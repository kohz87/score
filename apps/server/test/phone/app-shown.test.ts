import { APP_ROOT, AppChatsSchema, FIRST_PHONE_SETTINGS } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { request } from 'node:http'
import { expect, test } from 'vitest'
import { addAgent, REPLY, rowsOf, until, type Joined } from '../score/join-helpers.ts'
import { newGoalRoomId } from '../../src/domain/goals/work/room-id.ts'
import { insertRow } from '../db-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import type { MadeUpPhone } from './made-up-phone.ts'

// A chat that the phone's list doesn't show is no chat for it in any other way either (review of A0): the chat of a board, and that
// of an agent who left.

/** Everything the stream says from here on. */
async function hear(phone: MadeUpPhone) {
  const socket = await phone.connect(phone.door!.port, phone.door!.key)
  const all = { text: '' }
  const asked = request({
    ...{ createConnection: () => socket, path: `${APP_ROOT}/stream`, host: 'score' },
    headers: { 'x-score-app': '1' },
  })
  asked.on('error', () => undefined)
  asked.on('response', (response) => response.on('data', (part) => (all.text += String(part))))
  asked.end()
  await until(() => all.text.includes('event: hello'))
  return { all, end: () => socket.destroy() }
}
const nothingRuns = (score: Joined, chatId: string) =>
  until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE room_id = ? AND state != 'completed'", chatId).length === 0 && rowsOf(score, "SELECT 1 FROM messages WHERE room_id = ? AND author_kind = 'agent'", chatId).length > 0) // prettier-ignore

/** Each way there is to a chat and its messages. */
async function expectHidden(phone: MadeUpPhone, chatId: string, messageId: string) {
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  expect(items.map(({ id }) => id)).not.toContain(chatId)
  const path = `/chats/${chatId}`
  const tries: [string, string, object?][] = [
    ['GET', `${path}/messages`],
    ['POST', `${path}/messages`, { key: randomUUID(), text: 'From the phone' }],
    ['POST', `${path}/read`, { messageId }],
    ['POST', `${path}/messages/${messageId}/stop`],
    ['GET', `${path}/messages/${messageId}/files/0`],
  ]
  for (const [method, url, body] of tries) {
    const { status, json } = await phone.ask(method, url, body)
    expect([status, json.error.message], `${method} ${url}`).toEqual([404, 'Couldn’t find that chat.']) // prettier-ignore
  }
}

test('the chat of a board is no chat of the phone: not in its list, not by its id, not in the stream', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await addAgent(score)
  await phone.good('PUT', '/device/settings', { ...FIRST_PHONE_SETTINGS, messages: true, hideDetails: false }) // prettier-ignore
  const { all, end } = await hear(phone)
  const board = await score.api<{ id: string }>('POST', '/api/boards', { name: 'Plans' })
  const { id: chatId } = await score.api<{ id: string }>('POST', `/api/boards/${board.id}/chats`, { agentId: 'helper' }) // prettier-ignore
  const { message } = await score.api<{ message: { id: string } }>('POST', `/api/rooms/${chatId}/messages`, { text: 'Words for the board' }) // prettier-ignore
  await nothingRuns(score, chatId)
  await expectHidden(phone, chatId, message.id)
  expect(rowsOf(score, "SELECT 1 FROM messages WHERE parts LIKE '%From the phone%'")).toEqual([])

  // The stream has passed all of that when it tells of a chat that the phone does see.
  const own = AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ agentId }) => agentId === 'helper')! // prettier-ignore
  await phone.good('POST', `/chats/${own.id}/messages`, { key: randomUUID(), text: 'Hello' })
  // The whole notice of that very chat: the made-up team writes in a room of its own meanwhile.
  await until(() =>
    new RegExp(`"about":\\{"what":"chat","id":"${own.id}"\\}.*\\n\\n`).test(all.text),
  )
  expect(all.text).toContain(REPLY.slice(0, 7))
  expect(all.text).not.toContain(chatId)
  expect(all.text).not.toMatch(/Words for the board|Plans/)
  end()
  phone.leave()
})

test('the chat of an agent who left goes with them', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await addAgent(score)
  const { items } = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  const { id } = items.find(({ agentId }) => agentId === 'helper')!
  const sent = await phone.good('POST', `/chats/${id}/messages`, { key: randomUUID(), text: 'Hello' }) // prettier-ignore
  await nothingRuns(score, id)
  await score.api('DELETE', '/api/score-agents/helper')
  await expectHidden(phone, id, sent.id)
  phone.leave()
})

test('the room where agents work on a goal is no chat of the phone (decision 241)', async () => {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  await addAgent(score)
  const id = newGoalRoomId()
  const at = new Date().toISOString()
  insertRow(score.server.db.sqlite, 'rooms', { id, name: 'Goals of helper', kind: 'room', members: '["helper"]', created_at: at, updated_at: at }) // prettier-ignore
  insertRow(score.server.db.sqlite, 'messages', { id: 'in-goal', room_id: id, author_kind: 'agent', author_agent_id: 'helper', to: '[]', parts: '[]', refs: '[]', streaming: 0, created_at: at, updated_at: at }) // prettier-ignore
  await expectHidden(phone, id, 'in-goal')
  phone.leave()
})
