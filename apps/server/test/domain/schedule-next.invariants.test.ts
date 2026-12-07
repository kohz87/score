import fc from 'fast-check'
import { expect, test } from 'vitest'
import { nextFire, parseSchedule } from '../../src/domain/schedule-next.ts'

const zones = ['UTC', 'Asia/Singapore', 'America/New_York', 'Australia/Lord_Howe']
const DAY = 86_400_000

function localParts(zone: string, date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(date)
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  return { hour: get('hour'), minute: get('minute') }
}

// Exhaustive over every day of 2026-2028, every listed zone (daylight-saving changes included) and each schedule.
const schedules = [
  '0 8 * * *',
  '30 2 * * *',
  '0 0 29 2 *',
  '15 9 * * 1-5',
  '0 */6 * * *',
  '45 23 31 * *',
]
const days = Array.from({ length: 1096 }, (_, index) => Date.UTC(2026, 0, 1) + index * DAY)

test('a cron fire is strictly after `after`, within eight years, and fires chain strictly forward (every day, 4 zones)', () => {
  for (const text of schedules) {
    expect(parseSchedule(text), text).not.toBeNull()
    for (const zone of zones) {
      for (const day of days) {
        for (const offset of [0, 11 * 3_600_000 + 17 * 60_000]) {
          const after = new Date(day + offset)
          const first = nextFire(text, zone, after)
          if (first === null) continue
          expect(first.getTime(), `${text} ${zone} ${after.toISOString()}`).toBeGreaterThan(
            after.getTime(),
          )
          expect(first.getTime() - after.getTime()).toBeLessThanOrEqual(366 * 8 * DAY)
          const second = nextFire(text, zone, first)
          expect(
            second === null || second.getTime() > first.getTime(),
            `${text} ${zone} chain ${first.toISOString()}`,
          ).toBe(true)
        }
      }
    }
  }
})

test('a daily schedule fires at its wall-clock time in the zone, every day (a skipped hour is the only exception)', () => {
  for (const zone of zones) {
    for (const day of days) {
      const fire = nextFire('0 8 * * *', zone, new Date(day))
      expect(fire).not.toBeNull()
      expect(localParts(zone, fire!), `${zone} ${new Date(day).toISOString()}`).toEqual({
        hour: 8,
        minute: 0,
      })
      expect(fire!.getTime() - day).toBeLessThanOrEqual(DAY + 3_600_000)
    }
  }
})

test('"every N unit" fires on the anchor grid, strictly after `after`, at most one period later (after the anchor)', () => {
  const anchor = new Date('2026-03-01T00:07:00Z')
  fc.assert(
    fc.property(
      fc.constantFrom('every 1m', 'every 7m', 'every 90m', 'every 3h', 'every 1d'),
      fc.integer({ min: 0, max: 30 * 1440 }),
      (text, minute) => {
        const { ms } = parseSchedule(text) as { ms: number }
        const after = new Date(anchor.getTime() + minute * 60_000)
        const fire = nextFire(text, 'UTC', after, anchor)!
        expect(fire.getTime()).toBeGreaterThan(after.getTime())
        expect(fire.getTime() - after.getTime()).toBeLessThanOrEqual(ms)
        expect((fire.getTime() - anchor.getTime()) % ms).toBe(0)
      },
    ),
    { numRuns: 300 },
  )
})

test.each([
  '',
  'every 0m',
  'every 5x',
  '* * * *',
  '60 * * * *',
  '* 24 * * *',
  '* * 0 * *',
  '* * * 13 *',
  'every 10000m',
])('unreadable schedule %j gives null, never a throw', (text) => {
  expect(nextFire(text, 'UTC', new Date('2026-01-01T00:00:00Z'))).toBeNull()
})
