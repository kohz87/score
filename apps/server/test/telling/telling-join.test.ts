import type { Message, TelegramSetting } from '@score/contract'
import { expect, test } from 'vitest'
import { addAgent, rowsOf, start, until, type Joined } from '../score/join-helpers.ts'
import { ME, ready, ROOT, said, setting, there } from '../telegram/telegram-helpers.ts'

// Decision 231 on a whole server: asked in Score, told in Telegram, answered there. The model and Telegram are made up.

const post = (joined: Joined, roomId: string, text: string) =>
  joined.api<{ message: Message }>('POST', `/api/rooms/${roomId}/messages`, { text })
/** A message of an agent, once it is there. */
const wrote = (joined: Joined, roomId: string, isIt: (parts: string) => boolean) =>
  until(() =>
    rowsOf(
      joined,
      "SELECT * FROM messages WHERE room_id = ? AND author_kind = 'agent' AND streaming = 0",
      roomId,
    ).find(({ parts }) => isIt(String(parts))),
  )
const put = (joined: Joined, body: object) => joined.api<TelegramSetting>('PUT', ROOT, body)

test('asked in Score it is told in Telegram, stands in the chat as sent, and an answer goes to the same agent there', async () => {
  const { joined } = await ready()
  await addAgent(joined, 'second')
  const room = await joined.api<{ id: string }>('POST', '/api/rooms', {
    ...{ name: 'garden', leadAgentId: 'second', members: ['second', 'helper'] },
  })
  await put(joined, { writer: { agentId: 'helper', may: true } })
  await post(joined, room.id, '@helper [fake:telegram The page is ready]')
  const sent = await said(joined, ({ text }) => text.includes('The page is ready'))
  expect(sent).toMatchObject({ chat: ME.id, text: 'The helper in #garden:\n\nThe page is ready' })
  // The agent hears how it went, and the chat shows it.
  await wrote(joined, room.id, (parts) => parts.includes('On its way to your phone: sent.'))
  const shown = await wrote(joined, room.id, (parts) => parts.includes('"toTelegram":"sent"'))
  expect(JSON.parse(String(shown['parts']))).toEqual([
    { kind: 'text', text: 'The page is ready', toTelegram: 'sent' },
  ])
  expect(shown['author_agent_id']).toBe('helper')
  // The room is led by `second`, and the chat picked for Telegram is another one.
  there(joined).write(ME, 'Make it blue', { more: { reply_to_message: { message_id: sent.id } } })
  const row = await until(
    () => rowsOf(joined, `SELECT * FROM messages WHERE author_kind = 'you' AND parts LIKE '%Make it blue%'`)[0], // prettier-ignore
  )
  expect(row).toMatchObject({ room_id: room.id, job_id: shown['job_id'], to: '["helper"]' })
  expect(
    rowsOf(
      joined,
      'SELECT agent_id FROM message_runs WHERE parent_message_id = ?',
      String(row['id']),
    ),
  ).toEqual([{ agent_id: 'helper' }])
})

test('without the switch, off the list and with nobody linked the agent hears why, and nothing goes', async () => {
  const { joined, roomId } = await ready()
  const before = there(joined).sent.length
  const why = async (word: string, reason: string) => {
    await post(joined, roomId, `[fake:telegram ${word}]`)
    await wrote(
      joined,
      roomId,
      (parts) => parts.includes('It did not go') && parts.includes(reason),
    )
  }
  await why('One', 'aren’t on the list')
  await put(joined, { writer: { agentId: 'helper', may: true }, agentsWrite: false })
  await why('Two', 'switched off that agents write')
  await joined.api('DELETE', `${ROOT}/link`)
  await why('Three', 'link it in Settings › Connections › Telegram')
  expect(there(joined).sent.length).toBe(before)
  expect(rowsOf(joined, 'SELECT * FROM telegram_tells')).toEqual([])
})

test('the card: on with the link, the main agent alone at first, and the choices are kept', async () => {
  const { joined } = await ready()
  await addAgent(joined, 'second')
  const mayOf = ({ writers }: TelegramSetting) =>
    Object.fromEntries(writers.map(({ agentId, may }) => [agentId, may]))
  const first = await setting(joined)
  expect(first.agentsWrite).toBe(true)
  expect(mayOf(first)).toMatchObject({ helper: false, second: false })
  await joined.api('PUT', '/api/home/main', { agentId: 'helper' })
  expect(mayOf(await setting(joined))).toMatchObject({ helper: true, second: false })
  const changed = await put(joined, { writer: { agentId: 'second', may: true } })
  expect(mayOf(changed)).toMatchObject({ helper: true, second: true })
  expect((await put(joined, { agentsWrite: false })).agentsWrite).toBe(false)
  const wrong = await joined.request('PUT', ROOT, { writer: { agentId: 'nobody', may: true } })
  expect(wrong.statusCode).toBe(404)
})

test('a server without a linked person offers the tool all the same, so that the agent can say where', async () => {
  const joined = await start()
  await addAgent(joined)
  await joined.api('PUT', '/api/home/main', { agentId: 'helper' })
  const { main } = await joined.api<{ main: { roomId: string } }>('GET', '/api/home')
  await post(joined, main.roomId, '[fake:telegram Hello]')
  await wrote(joined, main.roomId, (text) => text.includes('Telegram isn’t linked'))
})
