import {
  AppChatsSchema,
  AppMessagesSchema,
  FIRST_PHONE_SETTINGS,
  TO_TELEGRAM,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, until, type Joined } from '../score/join-helpers.ts'
import { ready, ROOT, said, there } from '../telegram/telegram-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { atEnd, endStreams, listen, notices } from './stream-helpers.ts'

// What an agent writes to the person because they asked for it (decision 231), on a linked phone.
afterEach(endStreams)

async function world() {
  const { joined: score, roomId } = await ready()
  await withDoor(score)
  const phone = await linkPhone(score)
  atEnd(() => phone.leave())
  const chat = AppChatsSchema.parse(await phone.good('GET', '/chats')).items.find(({ agentId }) => agentId === 'helper')! // prettier-ignore
  expect(chat.id).toBe(roomId)
  const may = (writes: boolean) => score.api('PUT', ROOT, { writer: { agentId: 'helper', may: writes } }) // prettier-ignore
  const write = (text: string) =>
    phone.good('POST', `/chats/${chat.id}/messages`, { key: randomUUID(), text })
  return { score, phone, chat, may, write }
}
const settled = (score: Joined, roomId: string) =>
  until(() => rowsOf(score, "SELECT 1 FROM message_runs WHERE room_id = ? AND state IN ('pending', 'active')", roomId).length === 0) // prettier-ignore

test('it is a notice of its own kind, without its words while details are hidden, and the chat says where it went', async () => {
  const { score, phone, chat, may, write } = await world()
  await may(true)
  // Messages have no notices on this phone; what the person asked to be told has.
  const settings = { ...FIRST_PHONE_SETTINGS, waits: false, done: false, messages: false }
  await phone.good('PUT', '/device/settings', settings)
  const pocket = await listen(phone, '?notices=1')
  // Written on the phone, the person's own words count as they do on the page: that is what lets the agent write there.
  await write('Tell me on Telegram [fake:telegram The page is ready]')
  await said(score, ({ text }) => text.includes('The page is ready'))
  const told = await until(() => notices(pocket.frames).find(({ kind }) => kind === 'told'))
  expect(told).toMatchObject({ title: 'The helper wrote to you', text: null, about: { what: 'chat', id: chat.id } }) // prettier-ignore
  await settled(score, chat.id)
  expect(JSON.stringify(pocket.frames)).not.toContain('The page is ready')
  expect(notices(pocket.frames).map(({ kind }) => kind)).toEqual(['told'])
  // First it waits for Telegram, and a moment later it was sent.
  await until(
    () => rowsOf(score, `SELECT 1 FROM messages WHERE parts LIKE '%"toTelegram":"sent"%'`)[0],
  )
  const { items } = AppMessagesSchema.parse(await phone.good('GET', `/chats/${chat.id}/messages`))
  const shown = items.find(({ parts }) => parts.some((part) => part.kind === 'text' && part.text === 'The page is ready'))! // prettier-ignore
  expect(shown.parts.at(-1)).toEqual({ kind: 'other', text: `${TO_TELEGRAM.sent}.` })

  await phone.good('PUT', '/device/settings', { ...settings, hideDetails: false })
  const query = `?notices=1&since=${pocket.seq}&epoch=${encodeURIComponent(pocket.epoch)}`
  const open = await listen(phone, query)
  const again = await until(() => notices(open.frames).find(({ kind }) => kind === 'told'))
  expect(again).toMatchObject({ id: told.id, title: 'The helper in The helper', text: 'The page is ready' }) // prettier-ignore
}, 60_000)

test('an agent that may not write to the person makes no such notice, whatever it says', async () => {
  const { score, phone, chat, write } = await world()
  const on = { ...FIRST_PHONE_SETTINGS, messages: true, hideDetails: false }
  await phone.good('PUT', '/device/settings', on)
  const before = there(score).sent.length
  const pocket = await listen(phone, '?notices=1')
  await write('Tell me on Telegram [fake:telegram The page is ready]')
  await until(() => notices(pocket.frames).some(({ about, kind }) => about.id === chat.id && kind === 'message')) // prettier-ignore
  await settled(score, chat.id)
  expect(notices(pocket.frames).filter(({ kind }) => kind === 'told')).toEqual([])
  expect(there(score).sent.length).toBe(before)
}, 60_000)
