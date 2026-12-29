import { randomUUID } from 'node:crypto'
import { AppChatsSchema } from '@score/contract'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { signWebhook } from '../../src/domain/triggers/signature.ts'
import { linkPhone, withDoor } from '../phone/door-helpers.ts'
import { rowsOf } from '../score/join-helpers.ts'
import { withPassword } from '../score/r6-helpers.ts'
import { connect, link, ME, ROOT, said, there } from '../telegram/telegram-helpers.ts'
import {
  goalAtWork,
  quiet,
  soon,
  stateOf,
  turnsIn,
  wayIn,
  write,
  type Way,
} from './ways-helpers.ts'

// Decision 257, by the real ways in from outside of Score: Telegram, a linked phone, a trigger and its report back.

let way: Way
beforeEach(async () => {
  vi.setConfig({ testTimeout: 60_000 })
  way = await wayIn()
})
afterEach(() => void vi.unstubAllEnvs())
const goals = () => rowsOf(way.joined, 'SELECT id FROM goals').length

test('Telegram: what is written there reaches neither the goal nor an agent, and makes no card', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way)
  const before = stateOf(way, goal)
  await connect(joined)
  await link(joined)
  await joined.api('PUT', ROOT, { roomId: room })
  there(joined).write(ME, 'Make them short.')
  await said(joined, ({ text }) => text.includes('Write to it in Score.'))
  const sent = there(joined).sent.length
  there(joined).write(ME, '/goal Another one')
  there(joined).write(ME, '@guest /goal Another one')
  await soon(() => (there(joined).sent.length >= sent + 2 ? true : null))
  expect([stateOf(way, goal), turnsIn(way, goal.jobId), goals()]).toEqual([before, [], 1])
})

test('a phone: the person’s words reach the goal and start nobody; it makes no card, and shows no work room', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way)
  const before = stateOf(way, goal)
  await withPassword(joined)
  await withDoor(joined)
  const phone = await linkPhone(joined)
  const send = (text: string, chat = room) => phone.ask('POST', `/chats/${chat}/messages`, { key: randomUUID(), text }) // prettier-ignore
  const sent = await send('@guest Make them short.')
  expect(sent.status, JSON.stringify(sent.json)).toBeLessThan(300)
  expect(stateOf(way, goal)).toEqual({ ...before, words: [{ text: '@guest Make them short.' }] })
  expect((await send('@guest /goal Another one')).status).toBe(403)
  const work = String(rowsOf(joined, 'SELECT room_id FROM goal_rooms')[0]!['room_id'])
  expect((await send('Hello', work)).status).toBeGreaterThanOrEqual(400)
  const chats = AppChatsSchema.parse(await phone.good('GET', '/chats'))
  expect(JSON.stringify(chats)).not.toContain(work)
  expect([turnsIn(way, goal.jobId), goals()]).toEqual([[], 1])
  phone.leave()
})

test('a trigger: its call is a chat of its own beside the goal; a goal made there holds its report back', async () => {
  const { joined, room } = way
  const goal = await goalAtWork(way)
  const before = stateOf(way, goal)
  const { trigger, secret } = await joined.api<{ trigger: { id: string }; secret: string }>('POST', '/api/triggers', {
    ...{ name: 'Tickets', app: 'Tickets', mapping: { ref: 'id' }, template: 'Look at {{id}}.', teamRoomId: room },
    reportBack: { mode: 'fixed', tool: 'add_comment', args: '{"ticket":"{{source.ref}}"}' },
  }) // prettier-ignore
  const body = JSON.stringify({ id: 'T-1', text: '@guest /goal Do it' })
  const at = Math.floor(Date.now() / 1000)
  const headers = { 'content-type': 'application/json', 'webhook-id': 'one', 'webhook-timestamp': String(at), 'webhook-signature': signWebhook(secret, 'one', at, body) } // prettier-ignore
  const called = await joined.server.app.inject({ method: 'POST', url: `/hooks/${trigger.id}`, headers, payload: body }) // prettier-ignore
  expect(called.statusCode, called.body).toBe(200)
  const { jobId } = called.json<{ jobId: string }>()
  expect(jobId).not.toBe(goal.jobId)
  await quiet(way, jobId)
  expect(turnsIn(way, jobId)).toMatchObject([{ agent_id: 'helper', state: 'completed' }])
  expect([stateOf(way, goal), turnsIn(way, goal.jobId), goals()]).toEqual([before, [], 1])

  await joined.api('POST', `/api/goals/${goal.id}/end`)
  await soon(() =>
    rowsOf(joined, "SELECT 1 FROM goals WHERE state = 'ended'").length ? true : null,
  )
  const own = await goalAtWork(way, 'Never ends. [slow]', { jobId })
  const held = stateOf(way, own)
  await joined.request('POST', `/api/jobs/${jobId}/report-back`, {})
  await quiet(way, jobId)
  // Whatever became of the report, no agent worked beside the goal for it.
  expect(
    turnsIn(way, jobId)
      .slice(1)
      .filter(({ run_id }) => run_id !== null),
  ).toEqual([])
  expect(stateOf(way, own)).toEqual(held)
  expect((await write(way, 'Go on', { jobId })).json()).toMatchObject({ routedTo: [] })
})
