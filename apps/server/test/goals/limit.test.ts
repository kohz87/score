import { afterEach, expect, test } from 'vitest'
import { reportsLimit } from '../../src/domain/goals/work/limit.ts'
import { saveCodingQuota } from '../../src/runtimes/coding/store.ts'
import { seen, world, type World } from './work-helpers.ts'

// Decision 244: a plan's limit ends a turn, and the goal goes on once it resets.

let w: World
afterEach(async () => {
  expect(w.errors).toEqual([])
  await w.close()
})
const HOUR = 3_600_000
const isoIn = (ms: number) => new Date(w.clock.at + ms).toISOString()
/** The program of who is at work told this. */
const told = (usedPercent: number, resetsAt: string | null, seenAt = isoIn(0)) =>
  saveCodingQuota(w.sqlite, w.now()!.agent, {
    ...{ runtime: 'codex', source: 'log', seenAt },
    windows: [
      { name: '5 hours', usedPercent, resetsAt },
      { name: 'week', usedPercent: 20, resetsAt: isoIn(100 * HOUR) },
    ],
  })
const LIMIT = { status: 'failed', reply: '', error: 'You’ve hit your usage limit.' }
const goes = { end: { kind: 'rounds' as const, rounds: 3 }, goOnAfterReset: true }

test('it waits until the reset that the program told, counts no round, and gives the step again', async () => {
  w = await world(goes)
  const resets = isoIn(2 * HOUR)
  told(100, resets)
  await w.end(LIMIT)
  expect(seen(w).view).toMatchObject({ state: 'running', round: 1 })
  expect(seen(w).work.waitsUntil).toBe(resets)
  // Neither time nor a restart of Score starts it before.
  w.clock.at += HOUR
  await w.restart()
  expect([seen(w).view.state, w.now(), w.begun.length]).toEqual(['running', null, 1])
  w.clock.at += HOUR + 61_000
  await w.look()
  expect(w.now()?.agent).toBe('atlas')
  expect(seen(w)).toMatchObject({ view: { round: 1 }, work: { waitsUntil: null } })
  expect(w.notes()).toEqual([])
})

test('Stop works meanwhile, and "Go on" tries at once', async () => {
  w = await world(goes)
  told(100, isoIn(HOUR))
  await w.end(LIMIT)
  await w.stop()
  expect(seen(w)).toMatchObject({ view: { paused: { reason: 'you' } }, work: { waitsUntil: null } })
  w.clock.at += 2 * HOUR
  await w.restart()
  expect([seen(w).view.state, w.now()]).toEqual(['paused', null])
  await w.goOn()
  expect(w.now()?.agent).toBe('atlas')
})

test('without a time, or without the person’s wish, it pauses and asks', async () => {
  w = await world(goes)
  // A reading from before this turn is no answer.
  told(100, isoIn(HOUR), new Date(0).toISOString())
  await w.end(LIMIT)
  expect(seen(w).view.paused).toMatchObject({ reason: 'limit', note: expect.stringContaining('didn’t say when') }) // prettier-ignore
  await w.close()
  w = await world({ ...goes, goOnAfterReset: false })
  told(100, isoIn(HOUR))
  await w.end(LIMIT)
  expect(seen(w).view.paused).toMatchObject({ reason: 'limit', note: null })
  expect(seen(w).work.waitsUntil).toBe(isoIn(HOUR))
})

test('the wish taken back while it waits pauses it', async () => {
  w = await world(goes)
  told(100, isoIn(HOUR))
  await w.end(LIMIT)
  w.change({ goOnAfterReset: false })
  await w.restart()
  expect(seen(w).view.paused?.reason).toBe('limit')
})

test('another failure is no limit, also when the plan is used up', async () => {
  w = await world(goes)
  told(100, isoIn(HOUR))
  expect(reportsLimit(w.sqlite, 'atlas')).toBe(true)
  expect(reportsLimit(w.sqlite, 'birch')).toBe(false)
  await w.end({ status: 'failed', reply: '', error: 'Broken' })
  expect(seen(w).view.paused?.reason).toBe('asks')
})
