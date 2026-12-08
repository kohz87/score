import { afterEach, expect, test } from 'vitest'
import { customRangeError, specDays, viewerToday, type ReportSpec } from './reports-queries.ts'

// EG.8: day arithmetic of the Reports screen is calendar arithmetic, and "today" follows the viewer's zone.
const DAY = 86_400_000
const parse = (day: string) => Date.parse(`${day}T00:00:00Z`)
afterEach(() => {
  process.env['TZ'] = 'UTC'
})

test('specDays covers exactly 1, 7 and 30 days ending today, for every day from 2024-01-01 to 2028-12-31 (leap days included)', () => {
  const backs = { today: 0, '7d': 6, '30d': 29 } as const
  for (let ms = parse('2024-01-01'); ms <= parse('2028-12-31'); ms += DAY) {
    const today = new Date(ms).toISOString().slice(0, 10)
    for (const [range, back] of Object.entries(backs)) {
      const days = specDays({ range } as ReportSpec, today)
      expect(days.to, today).toBe(today)
      expect(days.from, `${range} ${today}`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect((parse(days.to) - parse(days.from)) / DAY, `${range} ${today}`).toBe(back)
    }
  }
})

test('a custom range is reported as it is given, and an inverted range is refused, for every pair of days in a 40-day window', () => {
  const base = parse('2026-02-10')
  for (let a = 0; a < 40; a++)
    for (let b = 0; b < 40; b++) {
      const from = new Date(base + a * DAY).toISOString().slice(0, 10)
      const to = new Date(base + b * DAY).toISOString().slice(0, 10)
      expect(specDays({ range: 'custom', from, to } as ReportSpec)).toEqual({ from, to })
      if (b < a) expect(customRangeError(from, to, '2026-12-31'), `${from}..${to}`).not.toBeNull()
      else expect(customRangeError(from, to, '2026-12-31'), `${from}..${to}`).toBeNull()
    }
})

test('viewerToday is the calendar date in the viewer zone: for every hour of a day in three zones it matches the zone offset', () => {
  const offsets: Record<string, number> = { UTC: 0, 'Asia/Singapore': 8, 'America/Los_Angeles': -8 }
  for (const [zone, offset] of Object.entries(offsets)) {
    process.env['TZ'] = zone
    // The runtime must honour the change, or this test would pass for the wrong reason.
    expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    for (let hour = 0; hour < 24; hour++) {
      const now = Date.parse('2026-12-07T00:00:00Z') + hour * 3_600_000
      const expected = new Date(now + offset * 3_600_000).toISOString().slice(0, 10)
      expect(viewerToday(now), `${zone} ${hour}h`).toBe(expected)
    }
  }
})
