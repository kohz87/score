import { FIRST_PHONE_SETTINGS, type StreamEvent } from '@score/contract'
import { afterEach, expect, test } from 'vitest'
import { isOver, lineOf, waitingRows } from '../../src/domain/what-waits.ts'
import { noticeOf } from '../../src/phone/api/notices.ts'
import { isChatShown } from '../../src/phone/api/shown-chats.ts'
import { otherNotices } from '../../src/phone/api/standing.ts'
import { ROOM } from '../goals/helpers.ts'
import { said, seen, world, type World } from '../goals/work-helpers.ts'

// Decision 241: a goal that waits for the person or has ended is told on the phone and in Telegram; one they stopped themselves isn't.

const settings = { ...FIRST_PHONE_SETTINGS, waits: true, done: true, hideDetails: false }
let w: World
afterEach(() => w.close())
function told() {
  const jobId = seen(w).view.jobId
  const event: StreamEvent = { seq: 1, ts: new Date(w.clock.at).toISOString(), type: 'goal.changed', data: { id: w.id, roomId: ROOM, jobId } } // prettier-ignore
  const one = noticeOf(w.sqlite, event, () => settings, w.clock.at)
  const waits = otherNotices(w.sqlite, { programOf: () => null }, event, () => settings, w.clock.at)
  const rows = waitingRows(w.sqlite, '').filter(({ id }) => id === w.id)
  return { phone: [...(one ? [one] : []), ...waits], rows }
}

test('stuck and waiting: once, with the same id however often it is told; “Go on” ends it', async () => {
  w = await world()
  expect(told()).toEqual({ phone: [], rows: [] })
  await w.end({ status: 'failed', error: 'Signed out', reply: '' })
  const first = told()
  expect(first.phone).toMatchObject([{ kind: 'waits', title: 'atlas’s goal is paused and waits for you' }]) // prettier-ignore
  expect(first.rows.map((row) => [isOver(row.what), lineOf(w.sqlite, row)])).toEqual([[false, 'atlas’s goal is paused and waits for you.']]) // prettier-ignore
  expect(told().phone.map(({ id }) => id)).toEqual(first.phone.map(({ id }) => id))
  // Nothing of the goal's own words.
  expect(JSON.stringify(first)).not.toContain('Tidy')
  await w.goOn()
  expect(told()).toEqual({ phone: [], rows: [] })
  await w.stop()
  expect(told()).toEqual({ phone: [], rows: [] })
})

test('ended by itself it is told as done, ended by the person it is not', async () => {
  w = await world({ end: { kind: 'rounds', rounds: 1 } })
  await w.end({ reply: said('All there.', { nothing_left: true }) })
  const { phone, rows } = told()
  expect(phone).toMatchObject([{ kind: 'done', title: 'atlas’s goal has ended', about: { what: 'chat', id: ROOM } }]) // prettier-ignore
  expect(rows.map((row) => lineOf(w.sqlite, row))).toEqual(['atlas’s goal has ended: all of it is done.']) // prettier-ignore
  await w.close()
  w = await world()
  await w.endGoal()
  expect(told()).toEqual({ phone: [], rows: [] })
})

test('the room where the agents work is no chat of the phone', async () => {
  w = await world()
  expect(isChatShown(w.sqlite, seen(w).work.chat!.roomId)).toBe(false)
  expect(isChatShown(w.sqlite, ROOM)).toBe(true)
})
