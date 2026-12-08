import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  addDays,
  dayKey,
  MAX_CUSTOM_DAYS,
  reportWindow,
  startOfDay,
} from '../../src/domain/reports-time.ts'

const zones = ['UTC', 'Asia/Kolkata', 'America/Santiago', 'Pacific/Chatham', 'America/New_York']

// audit4-a (12ec71b2): a long custom range was slow and its days could skip or repeat across a DST change.
test('a custom window lists every calendar day once, in order, and starts on the first local midnight (property)', () => {
  const now = Date.parse('2027-01-15T12:00:00Z')
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 300 }),
      fc.integer({ min: 0, max: MAX_CUSTOM_DAYS - 1 }),
      fc.constantFrom(...zones),
      (back, length, tz) => {
        const to = addDays(dayKey(now, tz), -back)
        const from = addDays(to, -length)
        const window = reportWindow('custom', now, tz, { from, to })
        expect(window.days).toHaveLength(length + 1)
        expect(window.days[0]).toBe(from)
        expect(window.days.at(-1)).toBe(to)
        window.days
          .slice(1)
          .forEach((day, index) => expect(day).toBe(addDays(window.days[index]!, 1)))
        expect(window.from).toBe(startOfDay(from, tz))
        expect(window.to).toBeLessThanOrEqual(now)
        expect(window.from).toBeLessThanOrEqual(window.to)
      },
    ),
    { numRuns: 40 },
  )
})
