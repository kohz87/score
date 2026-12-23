import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { expect, test } from 'vitest'
import { createRepeating, getJob } from '../../src/domain/repeating/store.ts'
import { deleteRoom } from '../../src/domain/room-delete.ts'
import { readTaskRow } from '../../src/domain/score-tasks/rows.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { startProblem } from '../../src/start-server-work.ts'
import { resetDatabaseHistory } from '../../src/history-reset.ts'
import { RESET } from '../../src/history-reset-work.ts'
import { TurnError } from '../../src/runtimes/score/types.ts'
import { storeProfile } from '../engines/engines-helpers.ts'
import { copyOf, engineSuite, rows, turnFor } from './engine-helpers.ts'
import {
  addTeam,
  DAY,
  iso,
  MIN,
  openings,
  rest,
  serve,
  T0,
  type Clock,
  type Served,
} from './r5-join-helpers.ts'

// Tasks and repeating jobs of Score agents in the running server (RT.R5-7), case by case. Hermes throws on every call here.

engineSuite()
const world = (now = T0) => {
  const disk = copyOf()
  addTeam(disk.db)
  return { disk, db: disk.db, clock: { now, hold: null } as Clock }
}
type World = ReturnType<typeof world>
const job = (
  { db }: World,
  over: { schedule?: string; deliverTo?: string } = {},
  agent = 'builder',
  at = T0,
) =>
  db.tx(
    (sqlite) =>
      createRepeating(
        sqlite,
        agent,
        { title: 'Job', prompt: 'Do work-1', schedule: 'every 30m', timezone: 'UTC', ...over },
        iso(at),
      ).id,
  )
const task = ({ db, clock }: World, over: object = {}) =>
  db.tx(
    (sqlite) =>
      createTask(
        sqlite,
        {
          ...{ title: 'Task', body: 'Do work-9', assignee: 'builder', wanted: true },
          ...{ createdBy: 'you', origin: 'person', ...over },
        },
        iso(clock.now),
      ).task.id,
  )
const outcomes = ({ db }: World, id: string) =>
  rows(db, 'SELECT outcome FROM score_fires WHERE repeating_id = ? ORDER BY due_at', id).map(
    (fire) => fire['outcome'],
  )
const none = async (at: Served, w: World) => {
  await at.tick()
  at.work.wake()
  await at.ingest.drain()
  expect(openings(w.db)).toEqual([])
}

test('in a group chat with nobody there, the second job and the next task start by themselves', async () => {
  const w = world()
  const [one, two] = [job(w, { deliverTo: 'team' }), job(w, { deliverTo: 'team' }, 'reviewer')]
  const first = task(w, { roomId: 'team', origin: 'plan' })
  const next = task(w, { roomId: 'team', dependsOn: [first], assignee: 'reviewer' })
  const at = await serve(w.disk, w.clock)
  w.clock.now += 30 * MIN
  // One look; from there on each start follows from the end before it.
  await at.tick()
  await rest(w.db, at)
  expect([outcomes(w, one), outcomes(w, two)]).toEqual([['started'], ['started']])
  expect(readTaskRow(w.db.sqlite, first)).toMatchObject({ status: 'done', note: 'Did work-9.' })
  expect(readTaskRow(w.db.sqlite, next)).toMatchObject({ status: 'review' })
  expect(openings(w.db)).toHaveLength(4)
  expect(at.errors).toEqual([])
})

test('ordinary talk in a Direct chat ends no task that waits there', async () => {
  const w = world()
  // The person asked first, so the task's turn waits behind it.
  turnFor(w.db, 'builder', 'Do work-5')
  const id = task(w)
  const at = await serve(w.disk, w.clock)
  await rest(w.db, at)
  expect(readTaskRow(w.db.sqlite, id)).toMatchObject({ status: 'review', note: 'Did work-9.' })
  expect(rows(w.db, "SELECT output FROM runs WHERE profile = 'builder'")).toHaveLength(2)
})

test('500 jobs that missed three days: one row each that says how many, no turn, and the start waits for none of it', async () => {
  const w = world()
  for (let n = 0; n < 10; n += 1) {
    storeProfile(w.db, `agent-${n}`, 'score')
    for (let i = 0; i < 50; i += 1) job(w, { schedule: 'every 1h' }, `agent-${n}`)
  }
  w.clock.now += 3 * DAY + 10 * MIN
  const began = performance.now()
  const at = await serve(w.disk, w.clock, { every: 60 * MIN })
  const took = performance.now() - began
  expect(rows(w.db, 'SELECT 1 FROM score_fires').length, 'the start waits for none').toBeLessThan(
    500,
  )
  expect(took).toBeLessThan(5_000)
  for (let i = 0; i < 400 && rows(w.db, 'SELECT 1 FROM score_fires').length < 500; i += 1)
    await new Promise((done) => setTimeout(done, 20))
  const [count] = rows(
    w.db,
    `SELECT count(*) AS n, count(DISTINCT repeating_id) AS jobs, min(missed) AS least, max(missed) AS most,
       count(DISTINCT outcome) AS outcomes, min(reason) AS reason FROM score_fires`,
  )
  expect(count).toEqual({
    ...{ n: 500, jobs: 500, least: 72, most: 72, outcomes: 1 },
    reason: '72 runs were missed while Score wasn’t running.',
  })
  expect([openings(w.db), at.errors]).toEqual([[], []])
}, 30_000)

test('the clock of the computer jumps back a day between two starts: nothing runs again', async () => {
  const w = world()
  const id = job(w, { schedule: 'every 1h' })
  let at = await serve(w.disk, w.clock)
  for (let n = 0; n < 2; n += 1) {
    w.clock.now += 60 * MIN
    await at.tick()
    await rest(w.db, at)
  }
  await at.close()
  const next = getJob(w.db.sqlite, id)!.nextRunAt!
  w.clock.now -= DAY
  const disk = copyOf(w.db)
  at = await serve(disk, w.clock)
  const again = { ...w, db: disk.db }
  for (let n = 0; n < 24; n += 1) {
    await at.tick()
    expect(outcomes(again, id)).toEqual(['started', 'started'])
    w.clock.now += 60 * MIN
  }
  w.clock.now = Date.parse(next)
  await at.tick()
  await rest(disk.db, at)
  expect(outcomes(again, id)).toEqual(['started', 'started', 'started'])
  expect(openings(disk.db)).toHaveLength(3)
})

test('while Score holds all work nothing starts by itself; once it is over, what is ready does', async () => {
  const w = world()
  job(w)
  const id = task(w)
  w.clock.hold = 'This is a copy of another home.'
  w.clock.now += 30 * MIN
  const at = await serve(w.disk, w.clock)
  await none(at, w)
  expect(readTaskRow(w.db.sqlite, id)).toMatchObject({ status: 'ready' })
  w.clock.hold = null
  at.work.wake()
  await rest(w.db, at)
  expect(readTaskRow(w.db.sqlite, id)).toMatchObject({ status: 'review' })
})

test('after a shutdown began, no wake, no event and no tick starts anything', async () => {
  const w = world()
  const at = await serve(w.disk, w.clock)
  await at.work.close()
  job(w)
  const id = task(w)
  w.clock.now += 30 * MIN
  at.work.wake()
  await at.ingest.submit({
    ...{ source: 'task-actions', identity: 'late' },
    apply: ({ sqlite, now }) => createTask(sqlite, { ...LATE }, now).drafts,
  })
  await at.ingest.drain()
  expect(openings(w.db)).toEqual([])
  expect(readTaskRow(w.db.sqlite, id)).toMatchObject({ status: 'ready' })
})

test('R5-7d: a shutdown while a tick is half done: the tick is told, and the shutdown waits for it', async () => {
  const w = world()
  const at = await serve(w.disk, w.clock, { every: 10 })
  let stopped: (() => boolean) | undefined
  let goOn = () => {}
  at.app.repeating!.tick = (asked) => {
    stopped ??= asked
    return new Promise((resolve) => (goOn = resolve))
  }
  // The server's own timer.
  for (let i = 0; i < 400 && !stopped; i += 1) await wait(5)
  expect(stopped!()).toBe(false)
  let over = false
  const closing = at.work.close().then(() => (over = true))
  expect(stopped!()).toBe(true)
  await wait(20)
  expect(over).toBe(false)
  goOn()
  await closing
})
const LATE = {
  ...{ title: 'Late', assignee: 'builder', wanted: true, createdBy: 'you' },
  origin: 'person' as const,
}

test('the server starts in this order, and its shutdown stops this work first', () => {
  const source = (name: string) =>
    readFileSync(new URL(`../../src/${name}`, import.meta.url), 'utf8')
  const start = source('start-server.ts')
  const steps = [
    'score.engine.recover()',
    'work.recover()',
    'app = buildApp(',
    'executor.start()',
    'startHoldRecovery(',
    'startBackgroundServices(',
    'work.start(app)',
  ].map((step) => start.lastIndexOf(step))
  expect(steps).not.toContain(-1)
  expect(steps).toEqual([...steps].sort((a, b) => a - b))
  const stop = source('start-server-lifecycle.ts')
  const closing = stop.slice(stop.indexOf('this.stopping = true'))
  expect(closing.indexOf('.close()')).toBe(
    closing.indexOf('this.work.close()') + 'this.work'.length,
  )
})

test('an agent without a model it can ask can’t start, and says what to do; one usable fallback is enough', () => {
  const { db } = world()
  const guarded = { engines: { offReason: () => null } } as never
  const problem = (provider: () => never) =>
    startProblem(db.sqlite, 'builder', { guarded, provider })
  const failing = (code: 'no_key' | 'provider_removed') => () => {
    throw new TurnError(code)
  }
  expect(problem(failing('no_key'))).toContain('no usable key')
  expect(problem(failing('provider_removed'))).toContain('was removed')
  expect(problem((() => ({})) as never)).toBeNull()
})

test('a chat that is deleted leaves its tasks, without the chat', () => {
  const w = world()
  const id = task(w, { roomId: 'team', wanted: false })
  w.db.tx((sqlite) => deleteRoom(sqlite, 'team', '#team', iso(T0)))
  expect(readTaskRow(w.db.sqlite, id)).toMatchObject({ room_id: null, status: 'todo' })
})

test('after a history reset, running tasks are blocked and repeating jobs go on from now', async () => {
  const w = world()
  const hourly = job(w, { deliverTo: 'team' })
  const id = task(w, { roomId: 'team' })
  // The computer goes off in the middle of the task, while the job's time waits for the chat.
  let cut: ReturnType<typeof copyOf> | undefined
  const at = await serve(w.disk, w.clock)
  at.ingest.onCommitted(() => {
    if (!cut && readTaskRow(w.db.sqlite, id)!.status === 'running') {
      w.clock.now = T0 + 30 * MIN
      void at.tick()
    }
    if (!cut && rows(w.db, 'SELECT 1 FROM room_queue').length) cut = copyOf(w.db)
  })
  at.work.wake()
  await rest(w.db, at)
  await at.close()
  const disk = cut!
  expect(readTaskRow(disk.db.sqlite, id)).toMatchObject({ status: 'running' })
  const now = T0 + 2 * DAY + 10 * MIN
  resetDatabaseHistory(disk.db.sqlite, iso(now))
  const again = await serve(disk, { now, hold: null })
  await again.tick()
  await rest(disk.db, again)
  expect(readTaskRow(disk.db.sqlite, id)).toMatchObject({ status: 'blocked', note: RESET })
  expect(rows(disk.db, 'SELECT outcome, reason FROM score_fires')).toEqual([
    { outcome: 'skipped', reason: RESET },
  ])
  expect(getJob(disk.db.sqlite, hourly)).toMatchObject({
    enabled: true,
    nextRunAt: iso(T0 + 2 * DAY + 30 * MIN),
  })
  expect(openings(disk.db)).toHaveLength(1)
})
