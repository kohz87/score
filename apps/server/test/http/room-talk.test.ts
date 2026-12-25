import { JobSchema, type Job } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { imageIds } from '../../src/domain/routing-admission.ts'
import { MessageRunSchema } from '../../src/domain/message-runs.ts'
import { openTalk, type Talk } from './room-talk-helpers.ts'

// RT.U3-17: which waiting turn reads a message of the person, by example. Any order: room-talk.property.test.ts.

let talk: Talk
let room: string
beforeEach(async () => {
  talk = await openTalk()
  room = await talk.room()
})
afterEach(() => talk.close())

/** The messages each turn answers, in the order the turns were made. */
const turns = () => {
  const rows = talk.db.sqlite
    .prepare(
      `SELECT t.turn_id AS turn, g.input FROM message_runs t JOIN turn_messages g ON g.turn_id = t.turn_id
       WHERE t.room_id = ? AND t.state != 'failed' ORDER BY t.created_at, t.rowid, g.rowid`,
    )
    .all(room) as { turn: string; input: string }[]
  return [...new Set(rows.map((row) => row.turn))].map((turn) =>
    rows.filter((row) => row.turn === turn).map((row) => row.input.split('\n')[0]!),
  )
}
const job = async (): Promise<Job> =>
  JobSchema.parse((await talk.request('GET', `/api/rooms/${room}/jobs`)).json().items[0])

test('what the owner met: written while a turn runs that fails, and while its question waits for the person, both are read at once after it', async () => {
  await talk.say(room, 'Begin')
  await talk.end('lead', {}, { action: 'ask', to: 'builder', question: 'Which one?' })
  await talk.say(room, 'While builder works')
  // The lead is free: it doesn't wait for the builder.
  expect(talk.at('lead')).toBeDefined()
  await talk.say(room, 'While both work')
  await talk.end('builder', { fail: true })
  await talk.end('lead', { fail: true })
  expect(talk.started.at(-1)).toMatchObject({ agentId: 'lead' })
  expect(talk.started.at(-1)!.input).toContain('While both work')
  expect(turns().at(-1)).toEqual(['While both work'])
})

test('the room says who reads a message next, for as long as it waits', async () => {
  await talk.say(room, '@lead @builder Begin')
  expect((await job()).waitingMessages).toEqual([])
  const id = await talk.say(room, '@lead @builder Then this')
  const both = ['lead', 'builder'].map((agentId) => ({ messageId: id, agentId }))
  expect((await job()).waitingMessages).toEqual(both)
  await talk.end('lead')
  expect((await job()).waitingMessages).toEqual(both.slice(1))
  await talk.end('builder')
  expect((await job()).waitingMessages).toEqual([])
})

test('another model, a plan first and a paused request are turns of their own, in their order', async () => {
  await talk.say(room, 'Begin')
  await talk.say(room, 'one')
  await talk.say(room, 'two', { model: 'fake-other' })
  await talk.say(room, 'three', { planFirst: true })
  await talk.say(room, 'four')
  await talk.say(room, 'five')
  expect(turns()).toEqual([['Begin'], ['one'], ['two'], ['three'], ['four', 'five']])
  talk.db.sqlite
    .prepare(
      `UPDATE briefs SET paused_at = '2026-01-01T12:00:00.000Z' WHERE id =
         (SELECT chain_id FROM message_runs WHERE input = 'four')`,
    )
    .run()
  await talk.say(room, 'six')
  expect(turns().at(-1)).toEqual(['six'])
})

test('the pictures of every message go with the turn, and tried again it leaves out what was deleted since', async () => {
  await talk.say(room, 'Begin')
  const ids = [await talk.say(room, 'one'), await talk.say(room, 'two')]
  for (const [i, id] of ids.entries())
    talk.db.sqlite.prepare('UPDATE messages SET parts = ? WHERE id = ?').run(
      JSON.stringify([
        { kind: 'text', text: 'Look' },
        { kind: 'image', mediaId: `m${i}`, alt: '' },
      ]),
      id,
    )
  const turn = MessageRunSchema.parse(
    talk.db.sqlite.prepare("SELECT * FROM message_runs WHERE input = 'one'").get(),
  )
  expect(imageIds(talk.db.sqlite, turn)).toEqual(['m0', 'm1'])
  await talk.end('lead')
  await talk.end('lead', { fail: true })
  const url = `/api/rooms/${room}/messages`
  expect((await talk.request('DELETE', `${url}/${ids[1]}`)).statusCode).toBe(204)
  const again = await talk.request('POST', `${url}/reply:${turn.turn_id}/retry`, { another: true })
  expect(again.statusCode).toBeLessThan(300)
  expect(turns().at(-1)).toEqual(['one'])
})
