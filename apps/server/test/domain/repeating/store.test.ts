import { ENGINE_CAPABILITIES, type EngineCapabilities } from '@score/contract'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { jobsOf, removeRepeating, turnOffJobsOf } from '../../../src/domain/repeating/store.ts'
import { storeAgent, storeProfile } from '../../engines/engines-helpers.ts'
import { iso, MIN, repeatingWorld, T0, type RepeatingWorld } from './repeating-helpers.ts'

// RT.R5-3: making, changing and moving Score's own repeating jobs.

let r: RepeatingWorld
beforeEach(() => {
  r = repeatingWorld()
})
afterEach(() => r.close())

test('a new job is Score’s, has its next time, and no cap or model that nobody chose', () => {
  const job = r.make({ schedule: '0 9 * * 1', timezone: 'Asia/Singapore', deliverTo: 'team' })
  expect(job).toMatchObject({
    ...{ by: 'score', agentId: 'builder', enabled: true, description: 'Sum up yesterday.' },
    ...{ descriptionComplete: true, nextRunAt: '2026-12-28T01:00:00.000Z', lastRunAt: null },
    ...{ lastFire: null, pausedReason: null, model: null, provider: null, spendCapUsd: null },
    deliverTo: { roomId: 'team', roomName: '#team' },
  })
  expect(job.id).toMatch(/^rj_/)
  expect([jobsOf(r.db.sqlite, 'builder'), jobsOf(r.db.sqlite, 'lead')]).toEqual([[job], []])
})

test.each([
  ['0 9 * *', 'Write the schedule like'],
  ['30m', 'Write the schedule like'],
  ['0 9 31 2 *', 'This schedule never comes.'],
  ['at 2026-12-21T07:59:59.000Z', 'That time has already passed.'],
  ['every 4m', 'Score repeats a job at most every 5 minutes.'],
  ['*/2 9 * * *', 'Score repeats a job at most every 5 minutes.'],
])('the schedule %s is refused: %s', (schedule, why) => {
  expect(() => r.make({ schedule })).toThrow(why)
  const job = r.make()
  expect(() => r.patch(job.id, { schedule })).toThrow(why)
  expect(r.job(job.id)).toEqual(job)
})

test('who and where: an agent that can’t, a chat that isn’t there, a cap in a Direct chat, a time zone nobody knows', () => {
  storeAgent(r.db, 'coder', 'codex')
  expect(() => r.make({}, 'coder')).toThrow('This agent can’t have repeating jobs.')
  storeAgent(r.db, 'gone', 'codex', true)
  expect(() => r.make({}, 'gone')).toThrow('This agent was removed.')
  expect(() => r.make({ deliverTo: 'nowhere' })).toThrow('Couldn’t find that chat.')
  expect(() => r.make({ deliverTo: 'dm' }, 'lead')).toThrow('This agent isn’t in that chat.')
  expect(() => r.make({ timezone: 'Mars/Base' })).toThrow('Score doesn’t know that time zone.')
  for (const deliverTo of [null, 'dm'])
    expect(() => r.make({ deliverTo, spendCapUsd: 1 })).toThrow(
      'A spending limit needs a group chat.',
    )
  const job = r.make({ deliverTo: 'team', spendCapUsd: 1 })
  expect(() => r.patch(job.id, { deliverTo: null })).toThrow('A spending limit needs a group chat.')
  expect(r.patch(job.id, { deliverTo: null, spendCapUsd: null })).toMatchObject({
    ...{ deliverTo: null, spendCapUsd: null },
  })
  expect(jobsOf(r.db.sqlite)).toHaveLength(1)
})

test('an agent has at most 50 jobs, removed ones aside; moving one there counts too', () => {
  const ids = Array.from({ length: 50 }, () => r.make().id)
  const other = r.make({}, 'reviewer')
  expect(() => r.make()).toThrow('at most 50')
  expect(() => r.move(other.id, 'builder')).toThrow('at most 50')
  r.db.tx((sqlite) => removeRepeating(sqlite, ids[0]!, r.at()))
  expect(r.move(other.id, 'builder')).toMatchObject({ id: other.id, agentId: 'builder' })
  expect(() => r.patch(ids[0]!, { title: 'Back' })).toThrow('Couldn’t find that repeating job.')
})

test('a new schedule, zone or "turned on" starts counting now; other changes, or the same values again, don’t', () => {
  const { id, nextRunAt } = r.make({ schedule: 'every 2h' })
  expect(nextRunAt).toBe(iso(T0 + 120 * MIN))
  r.now += 30 * MIN
  const same = { title: 'New name', prompt: 'New words.', schedule: 'every 2h', timezone: 'UTC' }
  expect(r.patch(id, { ...same, enabled: true })).toMatchObject({
    ...{ title: 'New name', description: 'New words.', nextRunAt },
  })
  expect(r.patch(id, { schedule: 'every 3h' }).nextRunAt).toBe(iso(T0 + 210 * MIN))
  expect(r.patch(id, { enabled: false })).toMatchObject({ enabled: false, nextRunAt: null })
  // Ten hours off: nothing is made up for.
  r.now += 600 * MIN
  expect(r.patch(id, { enabled: true }).nextRunAt).toBe(iso(r.now + 180 * MIN))
  expect(r.fires(id)).toEqual([])
})

test('a job for one time can’t be turned on again without a new time', () => {
  const { id } = r.make({ schedule: `at ${iso(T0 + 10 * MIN)}` })
  r.next(id)
  expect(() => r.patch(id, { enabled: true })).toThrow('That time has already passed.')
  const again = r.patch(id, { schedule: `at ${iso(T0 + 20 * MIN)}`, enabled: true })
  expect(again).toMatchObject({ enabled: true, pausedReason: null, nextRunAt: iso(T0 + 20 * MIN) })
})

test('moved to another agent it keeps its id, history and next time; a model the other can’t use is said', () => {
  const { id } = r.make({ deliverTo: 'team', model: { model: 'small', provider: 'vendor' } })
  r.next(id)
  const before = r.job(id)
  expect(r.move(id, 'reviewer')).toEqual({ ...before, agentId: 'reviewer' })
  storeProfile(r.db, 'scorer', 'score')
  expect(() => r.move(id, 'scorer')).toThrow('This agent can’t have repeating jobs.')
  // From the join of R5 on it can.
  const can = ENGINE_CAPABILITIES.score as EngineCapabilities
  can.schedules = true
  try {
    expect(() => r.move(id, 'scorer')).toThrow('a model the other agent can’t use')
    r.patch(id, { model: null })
    expect(() => r.move(id, 'scorer')).toThrow('This agent isn’t in that chat.')
    r.patch(id, { deliverTo: null })
    expect(r.move(id, 'scorer')).toMatchObject({ id, agentId: 'scorer' })
  } finally {
    can.schedules = false
  }
  // Out of the old agent's Direct chat, into the new one's own.
  const direct = r.make({ deliverTo: 'dm' })
  expect(r.move(direct.id, 'lead').deliverTo).toBeNull()
  r.db.sqlite.exec(`UPDATE rooms SET members = '["builder"]' WHERE id = 'other'`)
  const elsewhere = r.make({ deliverTo: 'other' })
  expect(() => r.move(elsewhere.id, 'designer')).toThrow('This agent isn’t in that chat.')
})

test('the jobs of an agent that is removed are turned off with the reason', () => {
  const [mine, off, other] = [r.make(), r.make(), r.make({}, 'lead')]
  r.patch(off.id, { enabled: false })
  r.db.tx((sqlite) => turnOffJobsOf(sqlite, 'builder', 'This agent was removed.', r.at()))
  expect(r.job(mine.id)).toMatchObject({ enabled: false, pausedReason: 'This agent was removed.' })
  expect(r.job(off.id)).toMatchObject({ enabled: false, pausedReason: null })
  expect(r.job(other.id).enabled).toBe(true)
})
