import { afterEach, beforeEach, expect, test } from 'vitest'
import { jobsOf, removeRepeating } from '../../../src/domain/repeating/store.ts'
import { someUnlinked } from '../../../src/domain/score-tasks/rows.ts'
import { queuedTurns } from '../../../src/domain/routing-queue.ts'
import { repeatingRunner } from '../../../src/domain/repeating-runner.ts'
import { Troubles } from '../../../src/db/row-by-row.ts'
import { listQueue, skipQueued } from '../../../src/domain/work/queue.ts'
import { createIngest, type Ingest } from '../../../src/hub/ingest.ts'
import { MIN, repeatingWorld, type RepeatingWorld } from './repeating-helpers.ts'

// One repeating job, waiting call or queued turn that can't be read keeps none of the others waiting, and is told of once.

let r: RepeatingWorld
let ingest: Ingest
let errors: string[]
beforeEach(() => {
  r = repeatingWorld()
  ingest = createIngest(r.db, { clock: () => r.now })
  errors = []
})
afterEach(async () => {
  await ingest.close()
  r.close()
})
const runner = () =>
  repeatingRunner({
    ...{ db: r.db, ingest, clock: () => r.now },
    orchestrator: { createWorkflowRun: () => Promise.reject(new Error('no recipes here')) },
    port: {
      ...{ engines: {} as never, readRoutineOutputs: async () => [] },
      executionHold: () => null,
    },
    onError: (message) => errors.push(message),
  })
const set = (table: string, id: string, change: string) =>
  r.db.sqlite.prepare(`UPDATE ${table} SET ${change} WHERE ${id}`).run()
const outcomes = (id: string) => r.fires(id).map((line) => line.outcome)

test.each([
  ['its model', "model = '{}'"],
  ['its time zone', "timezone = 'Nowhere/Nothing'"],
])('a job with %s damaged stops no other, whichever is first', async (_what, change) => {
  const [a, bad, b] = ['team', 'other', 'dm'].map((deliverTo) => r.make({ deliverTo }).id) as [
    string,
    string,
    string,
  ]
  set('score_repeating', `id = '${bad}'`, change)
  r.now += 60 * MIN
  const { tick } = runner()
  for (let n = 0; n < 3; n++) await tick()
  expect([outcomes(a), outcomes(b), outcomes(bad)]).toEqual([['started'], ['started'], []])
  expect(new Set(errors).size).toBe(errors.length)
  expect(errors.length).toBeGreaterThan(0)
  for (const said of errors) expect(said).toContain(bad)
})

test.each([
  ['its model', "model = '{}'", 'It can’t be read'],
  ['its time zone', "timezone = 'Nowhere/Nothing'", 'Its time zone isn’t known'],
  ['its last run', "next_run_at = '2026-99-99T00:00:00.000Z'", 'It can’t be read'],
])('a job with %s damaged is listed as off, says why and can be deleted', (_what, change, why) => {
  const [good, bad] = ['team', 'other'].map((deliverTo) => r.make({ deliverTo }).id)
  set('score_repeating', `id = '${bad!}'`, change)
  const { sqlite } = r.db
  // Made at the same moment, they come in the order of their ids.
  const listed = (id?: string) => jobsOf(sqlite).find((job) => job.id === id)
  expect([listed(good), listed(bad)]).toMatchObject([
    { id: good, enabled: true, pausedReason: null },
    { id: bad, enabled: false, nextRunAt: null, pausedReason: expect.stringContaining(why) },
  ])
  r.db.tx((tx) => removeRepeating(tx, bad!, r.at()))
  expect(jobsOf(sqlite).map(({ id }) => id)).toEqual([good])
  expect(() => r.db.tx((tx) => removeRepeating(tx, bad!, r.at()))).toThrow('Couldn’t find')
})

test('a waiting call that can’t be read lets the next one start, and can be seen and skipped', () => {
  const jobs = [1, 2, 3].map(() => r.make({ schedule: 'every 1h', deliverTo: 'team' }).id)
  for (const id of jobs) r.runNow(id)
  const [bad, next] = listQueue(r.db.sqlite, 'team')
  set('room_queue', `id = '${bad!.id}'`, "source = '{}'")

  r.turn()
  expect(listQueue(r.db.sqlite, 'team').map((item) => [item.id, item.source.app])).toEqual([
    [bad!.id, 'Can’t be read'],
  ])
  expect(r.last(next!.source.triggerId).outcome).toBe('started')
  r.db.tx((sqlite) => skipQueued(sqlite, 'team', bad!.id, r.at()))
  expect(listQueue(r.db.sqlite, 'team')).toEqual([])
})

test('a queued turn that can’t be read holds up neither other chats nor those behind it', () => {
  for (const deliverTo of ['team', 'other']) r.runNow(r.make({ deliverTo }).id)
  const said: string[] = []
  const troubles = new Troubles((error) => said.push(error.message))
  const ready = () => queuedTurns(r.db.sqlite, r.at(), troubles).map((turn) => turn.room_id)
  expect(ready()).toEqual(['team', 'other'])
  set('message_runs', "room_id = 'team'", "agents = '{}'")
  expect(ready()).toEqual(['other'])
  expect(ready()).toEqual(['other'])
  expect(said).toHaveLength(1)
})

test('whether a task’s run is still to be stored is asked without reading the task', () => {
  expect(someUnlinked(r.db.sqlite)).toBe(false)
})
