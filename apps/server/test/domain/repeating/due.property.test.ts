import fc from 'fast-check'
import { expect, test } from 'vitest'
import { dueFires } from '../../../src/domain/recipe-schedules.ts'
import { dueJobs, nextTime, tooOften } from '../../../src/domain/repeating/due.ts'
import { parseSchedule } from '../../../src/domain/schedule-next.ts'
import { iso, repeatingWorld } from './repeating-helpers.ts'

// RT.R5-3: what is due follows the rules of a recipe's schedule, and how often a schedule may come.

const start = Date.UTC(2026, 0, 1)
const time = fc.integer({ min: 0, max: 400 * 1440 }).map((minutes) => start + minutes * 60_000)
const schedule = fc.constantFrom(
  ...['0 9 * * 1', '30 2 * * *', '*/20 * * * *', '0 0 31 * *', 'every 7m', 'every 3h', 'every 2d'],
)
const zone = fc.constantFrom('UTC', 'America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe')

test('a job of Score and a recipe with the same row are due, late and missed alike', () => {
  const r = repeatingWorld()
  const { sqlite } = r.db
  sqlite.exec('PRAGMA foreign_keys = OFF')
  const met = { late: 0, soon: 0, notYet: 0 }
  try {
    const row = fc.record({ schedule, timezone: zone, anchor: time, on: fc.boolean() })
    fc.assert(
      fc.property(
        fc.array(row, { minLength: 1, maxLength: 5 }),
        time,
        fc.integer({ min: -200, max: 200 }),
        (rows, base, seconds) => {
          sqlite.exec('DELETE FROM recipe_schedules')
          const timed = rows.map(({ anchor, on, ...rest }, index) => {
            const own = { id: `w${index}`, ...rest, anchor_at: iso(anchor) }
            const next = nextTime(own, new Date(Math.max(anchor, base)))
            return { ...own, on, next_run_at: next && iso(next.getTime()) }
          })
          for (const one of timed)
            sqlite
              .prepare(
                `INSERT INTO recipe_schedules (workflow_id, schedule, timezone, room_id, enabled, agent_map, anchor_at, next_run_at, set_at)
                 VALUES (?, ?, ?, 'team', ?, '[]', ?, ?, ?)`,
              )
              .run(
                ...[one.id, one.schedule, one.timezone, Number(one.on)],
                ...[one.anchor_at, one.next_run_at, one.anchor_at],
              )
          // Around the time one of them comes, or long after.
          const near = Date.parse(timed[0]!.next_run_at ?? iso(base)) + seconds * 1000
          for (const now of [near, near + 3 * 86_400_000].map(iso)) {
            const own = dueJobs(
              timed.filter((one) => one.on),
              now,
            )
            const recipes = dueFires(sqlite, now).map(({ workflowId, at, late, missed }) => ({
              ...{ id: workflowId, dueAt: at, late, missed },
            }))
            const order = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1)
            expect(own.sort(order)).toEqual(recipes.sort(order))
            met.notYet += Number(own.length === 0)
            for (const one of own) met[one.late ? 'late' : 'soon'] += 1
          }
        },
      ),
      { numRuns: 150 },
    )
  } finally {
    r.close()
  }
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
})

test('too often: exactly the schedules that come twice within 5 minutes on some day', () => {
  const list = (max: number, min = 0) =>
    fc.oneof(
      { weight: 2, arbitrary: fc.constant('*') },
      { weight: 1, arbitrary: fc.integer({ min: 2, max: 30 }).map((step) => `*/${step}`) },
      {
        weight: 4,
        arbitrary: fc
          .array(fc.oneof(fc.integer({ min, max }), fc.constantFrom(min, max)), {
            minLength: 1,
            maxLength: 3,
          })
          .map((values) => values.join(',')),
      },
    )
  const minute = fc.oneof(list(59), fc.constantFrom('0,57', '58', '0', '1,59'))
  const hour = fc.oneof(list(23), fc.constantFrom('0,23'))
  const cron = fc
    .tuple(minute, hour, list(31, 1), fc.constantFrom('*', '2', '1,3'), list(6))
    .map((fields) => fields.join(' '))
  const seen = { yes: 0, no: 0 }
  fc.assert(
    fc.property(cron, (text) => {
      const parsed = parseSchedule(text)
      if (parsed?.kind !== 'cron') throw new Error(text)
      const times = parsed.hours.flatMap((h) => parsed.minutes.map((m) => h * 60 + m))
      let close = times.some((at) => times.some((other) => at < other && other - at < 5))
      // The other way a pair can be close: the last time of a day and the first of the next, on any day of 28 years.
      const midnight = times.some((at) => times.some((other) => 24 * 60 + other - at < 5))
      let dayBefore = false
      for (let day = Date.UTC(2001, 0, 1); midnight && !close && day < Date.UTC(2029, 0, 2);) {
        const date = new Date(day)
        const [inMonth, inWeek] = [
          parsed.days.has(date.getUTCDate()),
          parsed.weekdays.has(date.getUTCDay()),
        ]
        const either = parsed.daysSet && parsed.weekdaysSet
        const on =
          parsed.months.has(date.getUTCMonth() + 1) &&
          (either
            ? inMonth || inWeek
            : (!parsed.daysSet || inMonth) && (!parsed.weekdaysSet || inWeek))
        close = on && dayBefore
        dayBefore = on
        day += 86_400_000
      }
      seen[close ? 'yes' : 'no'] += 1
      expect(tooOften(text), text).toBe(close)
    }),
    { numRuns: 200 },
  )
  expect(Math.min(seen.yes, seen.no)).toBeGreaterThan(20)
  // On 28 February and the 29th after it only when that 28th is a Wednesday: once in 28 years.
  expect(tooOften('0,59 0,23 29 2 3')).toBe(true)
  expect(['every 4m', 'every 5m', 'every 1h', '*/5 * * * *', '*/7 * * * *'].map(tooOften)).toEqual([
    ...[true, false, false, false, true],
  ])
})
