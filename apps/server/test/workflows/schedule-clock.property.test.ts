import fc from 'fast-check'
import { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { correctSchedule, schedulesAhead } from '../../src/domain/recipe-schedule-clock.ts'
import { nextFire } from '../../src/domain/schedule-next.ts'

// R5-3g: a schedule of a recipe that was set, or moved on, while the computer's clock was wrong.

const MIN = 60_000
const DAY = 24 * 60 * MIN
const NOW = Date.parse('2026-12-23T12:00:30.000Z')
const iso = (at: number) => new Date(at).toISOString()

interface Row {
  schedule: string
  anchor_at: string
  next_run_at: string
  last_at: string | null
  last_outcome: string | null
  set_at: string
}
function table(row: Row & { timezone: string }) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(`CREATE TABLE recipe_schedules (workflow_id TEXT, schedule TEXT, timezone TEXT, enabled INTEGER,
    anchor_at TEXT, next_run_at TEXT, last_at TEXT, last_outcome TEXT, last_brief_id TEXT, last_reason TEXT, set_at TEXT)`)
  const { schedule, timezone, anchor_at, next_run_at, last_at, last_outcome, set_at } = row
  sqlite
    .prepare(`INSERT INTO recipe_schedules VALUES ('w', ?, ?, 1, ?, ?, ?, ?, NULL, NULL, ?)`)
    .run(schedule, timezone, anchor_at, next_run_at, last_at, last_outcome, set_at)
  const read = () => sqlite.prepare('SELECT * FROM recipe_schedules').get() as unknown as Row
  const correct = (now: number) => {
    const found = schedulesAhead(sqlite, iso(now))
    for (const one of found) correctSchedule(sqlite, one, iso(now))
    return found.length
  }
  return { read, correct }
}
const schedule = fc.constantFrom('*/10 * * * *', '30 2 * * *', '0 9 * * 1', 'every 7m', 'every 3h')
const timezone = fc.constantFrom('UTC', 'America/New_York', 'Australia/Lord_Howe')
const next = (s: string, zone: string, from: number, anchor: number) =>
  iso(nextFire(s, zone, new Date(from), new Date(anchor))!.getTime())

test('set or moved on with the clock days to years ahead: it runs again at its next real time', () => {
  fc.assert(
    fc.property(
      ...[schedule, timezone, fc.integer({ min: 2 * DAY, max: 3650 * DAY })],
      fc.constantFrom('set', 'started', 'missed'),
      (s, zone, ahead, how) => {
        const wrong = NOW + ahead
        const { read, correct } = table({
          ...{ schedule: s, timezone: zone, set_at: iso(wrong) },
          // Only setting it moves the anchor.
          anchor_at: iso(how === 'set' ? wrong : NOW - DAY),
          next_run_at: next(s, zone, wrong, how === 'set' ? wrong : NOW - DAY),
          last_at: how === 'set' ? null : iso(wrong - MIN),
          last_outcome: how === 'set' ? null : how,
        })
        // A weekly one can have the same next time by both clocks: then nothing is wrong.
        const real = next(s, zone, NOW, how === 'set' ? NOW : NOW - DAY)
        const right = read().next_run_at === real
        expect(correct(NOW)).toBe(right ? 0 : 1)
        const row = read()
        expect(row.next_run_at).toBe(real)
        if (right) return
        const anchor = Date.parse(row.anchor_at)
        expect(anchor).toBeLessThanOrEqual(NOW)
        expect(row.next_run_at).toBe(next(s, zone, NOW, anchor))
        expect(row.set_at).toBe(iso(NOW))
        // No run stands in the future; one that was never missed isn't said to be.
        expect(row.last_at === null || row.last_at <= iso(NOW)).toBe(true)
        expect(row.last_outcome).toBe(how === 'started' ? 'started' : null)
        expect(correct(NOW)).toBe(0)
      },
    ),
    { numRuns: 300 },
  )
})

test('a right schedule is never touched, nor one after a small step back of the clock that ran already', () => {
  fc.assert(
    fc.property(
      ...[schedule, timezone, fc.integer({ min: 0, max: 400 * DAY })],
      fc.integer({ min: 0, max: 3 * 60 * MIN }),
      (s, zone, age, back) => {
        const set = NOW - age
        // Its last time was run at NOW, and then the clock went back a little.
        const fire = next(s, zone, NOW, set)
        const { read, correct } = table({
          ...{ schedule: s, timezone: zone, anchor_at: iso(set), set_at: iso(NOW) },
          ...{ next_run_at: fire, last_at: iso(NOW), last_outcome: 'started' },
        })
        const before = read()
        expect(correct(NOW - back)).toBe(0)
        expect(read()).toEqual(before)
      },
    ),
    { numRuns: 300 },
  )
})
