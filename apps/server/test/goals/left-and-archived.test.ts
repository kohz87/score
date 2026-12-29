import { expect, test } from 'vitest'
import { db, request, setupCodingRuntime } from '../runtimes/coding-runtime-helpers.ts'
import { errorOf, newGoal, press, read, roomWithOutsider } from './room-helpers.ts'

// NEW GR-7 to GR-9: who left, by which name, and a room that is put away.

setupCodingRuntime()
const patch = (room: string, body: object) => request('PATCH', `/api/rooms/${room}`, body)

test('when all of the card left before Start, nobody can start it until the person adds one', async () => {
  const room = await roomWithOutsider()
  const { id } = await newGoal(room)
  expect((await patch(room, { members: ['lead', 'coder'] })).statusCode).toBe(200)
  expect(await read(id)).toMatchObject({ orders: { starts: 'coder', added: [] } })
  expect((await patch(room, { members: ['lead'] })).statusCode).toBe(200)
  const card = await read(id)
  const nobody = 'Nobody on the card can start it. Add an agent.'
  expect(card).toMatchObject({ agents: [], room: { left: null } })
  const refused = await press(id, 'start', { version: card.version })
  expect([refused.statusCode, errorOf(refused)]).toEqual([422, nobody])
  // Their name among those added puts back who had left.
  const orders = { ...card.orders, starts: 'coder', added: ['coder'] }
  const saved = await request('PUT', `/api/goals/${id}`, { version: card.version, orders })
  expect(saved.statusCode, saved.body).toBe(200)
  const now = await read(id)
  expect(now).toMatchObject({ agents: [{ agentId: 'coder', starts: true }] })
  expect((await press(id, 'start', { version: now.version })).statusCode).toBe(200)
})

test('who was removed from the team is still called by the name they had', async () => {
  const room = await roomWithOutsider()
  const { id } = await newGoal(room)
  await press(id, 'start', { version: 1 })
  const gone = await request('DELETE', '/api/coding-agents/coder')
  expect(gone.statusCode, gone.body).toBeLessThan(300)
  expect(await read(id)).toMatchObject({
    state: 'paused',
    room: { left: { agentId: 'coder', name: 'Coder', from: 'team' } },
  })
  expect(errorOf(await press(id, 'go-on'))).toMatch(/^Coder was removed from the team\./)
})

test('a room with a goal at work isn’t archived, and a card in an archived room doesn’t start', async () => {
  const room = await roomWithOutsider()
  const { id, message } = await newGoal(room)
  expect((await patch(room, { archived: true })).statusCode).toBe(200)
  const refused = await press(id, 'start', { version: 1 })
  expect([refused.statusCode, errorOf(refused)]).toEqual([409, 'This room is archived. Unarchive it, then press Start.']) // prettier-ignore
  expect((await patch(room, { archived: false })).statusCode).toBe(200)
  expect((await press(id, 'start', { version: 1 })).statusCode).toBe(200)
  const kept = await patch(room, { archived: true })
  expect(kept.statusCode).toBe(409)
  expect(kept.json()).toMatchObject({
    error: {
      code: 'room_busy',
      message: 'A goal is at work in this room. End it first, then archive the room.',
      details: { goal: { messageId: message.id } },
    },
  })
  expect(db.sqlite.prepare('SELECT archived FROM rooms WHERE id = ?').get(room)).toEqual({
    archived: 0,
  })
  // Whatever else is changed goes through.
  expect((await patch(room, { name: 'another' })).statusCode).toBe(200)
  await press(id, 'end')
  expect((await patch(room, { archived: true })).statusCode).toBe(200)
})
