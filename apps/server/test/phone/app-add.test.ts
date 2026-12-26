import { AppMessagesSchema, type AppMessage } from '@score/contract'
import { randomUUID } from 'node:crypto'
import { afterEach, expect, test } from 'vitest'
import { rowsOf, until } from '../score/join-helpers.ts'
import { linkPhone, withDoor } from './door-helpers.ts'
import { MadeUpPhone } from './made-up-phone.ts'

// "Designer isn't in this room", with "Add", on a linked phone (decision 233). What the press does is in `test/http/add-mentioned.test.ts`.

const phones: MadeUpPhone[] = []
afterEach(() => phones.splice(0).forEach((phone) => phone.leave()))

async function room() {
  const { score } = await withDoor()
  const phone = await linkPhone(score)
  phones.push(phone)
  const members = ['lead', 'builder']
  const { id: roomId } = await score.api<{ id: string }>('POST', '/api/rooms', { name: 'small', members }) // prettier-ignore
  const path = `/chats/${roomId}/messages`
  const { id } = await phone.good('POST', path, {
    key: randomUUID(),
    text: '@designer look at this',
  })
  const message = async (): Promise<AppMessage> =>
    AppMessagesSchema.parse(await phone.good('GET', path)).items.find((one) => one.id === id)!
  const turns = () =>
    rowsOf(score, "SELECT 1 FROM message_runs WHERE room_id = ? AND agent_id = 'designer'", roomId).length // prettier-ignore
  const now = () => rowsOf(score, 'SELECT members FROM rooms WHERE id = ?', roomId)[0]!['members']
  return { score, phone, roomId, url: `${path}/${id}/add`, message, turns, now }
}
const lineOf = ({ parts }: AppMessage) =>
  parts.find((part) => part.kind === 'other' && part.add !== undefined)

test('the line and its press: the agent joins and answers, once, however often it is pressed', async () => {
  const { phone, url, message, turns, now } = await room()
  expect(lineOf(await message())).toMatchObject({
    ...{ kind: 'other', text: expect.stringMatching(/isn’t in this room/) },
    add: { agentId: 'designer', state: 'open' },
  })
  expect([turns(), now()]).toEqual([0, '["lead","builder"]'])
  const press = () => phone.ask('POST', url, { agentId: 'designer' })
  const answers = await Promise.all([press(), press()])
  expect(answers.map(({ status }) => status)).toEqual([204, 204])
  expect((await press()).status).toBe(204)
  expect(lineOf(await message())).toMatchObject({ add: { agentId: 'designer', state: 'added' } })
  await until(() => turns() > 0)
  expect([turns(), now()]).toEqual([1, '["lead","builder","designer"]'])
})

test('only who the line names can be added, and only where the line is', async () => {
  const { phone, roomId, url, now, turns } = await room()
  const tries: [number, string, object][] = [
    [404, url, { agentId: 'reviewer' }],
    [404, url, { agentId: 'nobody' }],
    [400, url, {}],
    [400, url, { agentId: 'designer', also: 'x' }],
    [404, `/chats/${roomId}/messages/another/add`, { agentId: 'designer' }],
    [404, '/chats/another/messages/another/add', { agentId: 'designer' }],
  ]
  for (const [status, path, body] of tries)
    expect((await phone.ask('POST', path, body)).status, `${path} ${JSON.stringify(body)}`).toBe(status) // prettier-ignore
  expect([turns(), now()]).toEqual([0, '["lead","builder"]'])
})
