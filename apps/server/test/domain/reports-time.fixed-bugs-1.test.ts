import fc from 'fast-check'
import { expect, test } from 'vitest'
import { addDays, customRangeProblem, dayKey, startOfDay } from '../../src/domain/reports-time.ts'

const dateLike = fc
  .tuple(
    fc.integer({ min: 0, max: 9999 }),
    fc.integer({ min: 0, max: 99 }),
    fc.integer({ min: 0, max: 99 }),
  )
  .map(
    ([year, month, day]) =>
      `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
  )

test('a malformed calendar date is a problem, never an exception (property)', () => {
  const now = Date.parse('2026-10-09T12:00:00Z')
  fc.assert(
    fc.property(dateLike, dateLike, (from, to) => {
      expect(() => customRangeProblem({ from, to }, now, 'UTC')).not.toThrow()
    }),
    { numRuns: 50 },
  )
})

test('the first instant of a local day is on that day, including skipped midnights (property)', () => {
  const zones = ['UTC', 'Asia/Kolkata', 'America/Santiago', 'Pacific/Chatham']
  const key = fc
    .tuple(
      fc.integer({ min: 2024, max: 2028 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 28 }),
    )
    .map(
      ([year, month, day]) =>
        `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    )
  fc.assert(
    fc.property(key, fc.constantFrom(...zones), (date, zone) => {
      const start = startOfDay(date, zone)
      expect(dayKey(start, zone)).toBe(date)
      expect(dayKey(start - 1, zone)).toBe(addDays(date, -1))
    }),
    { numRuns: 60 },
  )
})

// audit4-a (12ec71b2): a date such as 2026-02-31 or 2026-13-01 used to pass the shape check and break the window.
test('a date that is not on the calendar is rejected, a real one is accepted (property)', () => {
  const now = Date.parse('2026-10-09T12:00:00Z')
  const parts = fc.tuple(
    fc.integer({ min: 2000, max: 2025 }),
    fc.integer({ min: 0, max: 14 }),
    fc.integer({ min: 0, max: 33 }),
  )
  fc.assert(
    fc.property(parts, ([year, month, day]) => {
      const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const real = new Date(Date.UTC(year, month - 1, day))
      const onCalendar =
        month >= 1 && day >= 1 && real.getUTCMonth() === month - 1 && real.getUTCDate() === day
      const problem = customRangeProblem({ from: key, to: key }, now, 'UTC')
      if (onCalendar) expect(problem).toBeNull()
      else expect(problem).toMatch(/real dates/)
    }),
    { numRuns: 200 },
  )
})
