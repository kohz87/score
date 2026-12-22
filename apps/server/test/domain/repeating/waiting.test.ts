import { afterEach, beforeEach, expect, test } from 'vitest'
import { listQueue } from '../../../src/domain/work/queue.ts'
import { setTeamPaused } from '../../../src/domain/team-pause.ts'
import { MIN, repeatingWorld, type RepeatingWorld } from './repeating-helpers.ts'

// Review R45 B, 2 and 5: what happens to a run that waits in "Next up" while its job, or its agent, is changed.

let r: RepeatingWorld
let id: string
beforeEach(() => {
  r = repeatingWorld()
  // Its chat is busy with another agent's work, so the run waits.
  r.runNow(r.make({ schedule: 'every 1h', deliverTo: 'team' }, 'lead').id)
  id = r.make({ schedule: 'every 1h', deliverTo: 'team' }).id
  expect(r.next(id).outcome).toBe('waiting')
})
afterEach(() => r.close())
const queue = () => listQueue(r.db.sqlite, 'team')
const free = () => r.turn('completed', 'lead')

test.each([
  [
    'the agent',
    () => r.db.sqlite.prepare("INSERT INTO agent_pauses VALUES ('builder', ?)").run(r.at()),
  ],
  ['the team', () => r.db.tx((sqlite) => setTeamPaused(sqlite, r.at()))],
])('%s is paused while it waits: it doesn’t start, and holds no chat', (_, pause) => {
  pause()
  free()
  expect(r.last(id)).toMatchObject({ outcome: 'skipped', reason: 'Paused from Score.' })
  expect(r.h.pending()).toEqual([])
  expect(r.count("jobs WHERE is_default = 0 AND state NOT IN ('done', 'closed')")).toBe(0)
  expect(r.job(id).enabled).toBe(true)
})

test('its agent is being set up again when its turn comes: skipped, and no failure of the job', () => {
  r.db.sqlite.exec("UPDATE agent_lifecycle SET state = 'setting_up' WHERE agent_id = 'builder'")
  free()
  expect(r.last(id)).toMatchObject({ outcome: 'skipped', reason: 'This agent isn’t ready yet.' })
})

test('new words while it waits: the list and the agent get them', () => {
  r.patch(id, { title: 'Evening summary', prompt: 'Sum up today.' })
  expect(queue()).toMatchObject([
    { title: 'Evening summary', source: { title: 'Evening summary' } },
  ])
  free()
  expect(r.last(id).outcome).toBe('started')
  expect(r.h.pending()).toMatchObject([
    {
      input: expect.stringMatching(
        /^Sum up today\.\n\nThis runs by itself: every hour\./,
      ) as string,
    },
  ])
})

test.each([
  ['a new schedule', { schedule: 'every 3h' }, 'Its schedule was changed.'],
  ['another time zone', { timezone: 'Asia/Tokyo' }, 'Its schedule was changed.'],
  ['turned off', { enabled: false }, 'This job was turned off.'],
])('%s while it waits: the run of the old one goes', (_, change, reason) => {
  r.patch(id, change)
  expect([queue(), r.last(id).outcome, r.last(id).reason]).toEqual([[], 'skipped', reason])
  // On again before the chat is free: nothing comes back.
  r.now += MIN
  r.patch(id, { enabled: true })
  free()
  expect(r.h.pending()).toEqual([])
})

test('a run by hand isn’t the schedule’s: it waits on, with the new words', () => {
  r.patch(id, { enabled: false })
  expect(r.runNow(id).outcome).toBe('waiting')
  r.patch(id, { schedule: '0 7 * * *' })
  expect(queue()).toHaveLength(1)
  free()
  expect(r.last(id)).toMatchObject({ outcome: 'started', by_hand: 1 })
  expect(r.h.pending()[0]!.input).toContain('every day at 07:00')
})
