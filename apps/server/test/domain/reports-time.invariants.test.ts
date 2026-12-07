import { expect, test } from 'vitest'
import { addDays, dayKey, reportWindow, startOfDay } from '../../src/domain/reports-time.ts'

const DAY = 86_400_000
const zones = [
  'UTC',
  'Asia/Singapore',
  'America/New_York',
  'Australia/Lord_Howe',
  'Pacific/Kiritimati',
]
const keys = Array.from({ length: 1096 }, (_, index) => addDays('2026-01-01', index))

// Exhaustive over every calendar day of 2026-2028 in five zones (daylight-saving changes included).
test('local days tile time: each day starts after the one before, holds its own instants, and starts where dayKey says', () => {
  for (const zone of zones) {
    let previous = -Infinity
    for (const key of keys) {
      const start = startOfDay(key, zone)
      expect(start, `${zone} ${key}`).toBeGreaterThan(previous)
      expect(dayKey(start, zone), `${zone} ${key}`).toBe(key)
      expect(dayKey(start - 1, zone), `${zone} ${key}`).toBe(addDays(key, -1))
      const end = startOfDay(addDays(key, 1), zone)
      // A local day lasts between 23 and 25 hours (30-minute changes included).
      expect(end - start).toBeGreaterThanOrEqual(22.5 * 3_600_000)
      expect(end - start).toBeLessThanOrEqual(25 * 3_600_000)
      previous = start
    }
  }
})

test('addDays is exact on calendar keys: it inverts itself and moves one day at a time', () => {
  for (const key of keys) {
    expect(addDays(addDays(key, 5), -5)).toBe(key)
    expect(Date.parse(addDays(key, 1)) - Date.parse(key)).toBe(DAY)
  }
})

test('a report window never runs backwards and lists consecutive days ending today, for every day and range', () => {
  for (const zone of zones) {
    for (const range of ['today', '7d', '30d'] as const) {
      for (const key of keys) {
        const now = startOfDay(key, zone) + 13 * 3_600_000 + 5 * 60_000
        const window = reportWindow(range, now, zone)
        expect(window.from, `${zone} ${range} ${key}`).toBeLessThanOrEqual(window.to)
        expect(window.days.at(-1)).toBe(dayKey(now, zone))
        window.days
          .slice(1)
          .forEach((day, index) => expect(day).toBe(addDays(window.days[index]!, 1)))
        expect(window.from).toBe(startOfDay(window.days[0]!, zone))
      }
    }
  }
})
