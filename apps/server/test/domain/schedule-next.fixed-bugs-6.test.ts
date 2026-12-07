import fc from 'fast-check'
import { expect, test } from 'vitest'
import { nextFire, parseSchedule } from '../../src/domain/schedule-next.ts'

// Fixed bugs (96f29fc2): 7 and 0 both mean Sunday and `1-7` runs to Sunday; clock changes never fire twice or fall
// before `after`; leap days are found years ahead.

const instant = fc
  .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 11, 31) })
  .map((ms) => new Date(ms))

test('7 and 0 are the same Sunday', () => {
  fc.assert(
    fc.property(
      instant,
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 0, max: 59 }),
      (after, h, m) => {
        const a = nextFire(`${m} ${h} * * 7`, 'Asia/Singapore', after)
        const b = nextFire(`${m} ${h} * * 0`, 'Asia/Singapore', after)
        expect(a?.getTime()).toBe(b?.getTime())
      },
    ),
    { numRuns: 60 },
  )
})

test('1-7 is every day of the week, Monday to Sunday', () => {
  fc.assert(
    fc.property(
      instant,
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 0, max: 59 }),
      (after, h, m) => {
        const range = nextFire(`${m} ${h} * * 1-7`, 'Asia/Singapore', after)
        const daily = nextFire(`${m} ${h} * * *`, 'Asia/Singapore', after)
        expect(range?.getTime()).toBe(daily?.getTime())
      },
    ),
    { numRuns: 60 },
  )
})

test('a daily time fires after `after`, within a day, at its wall-clock time in a fixed-offset zone', () => {
  fc.assert(
    fc.property(
      instant,
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 0, max: 59 }),
      (after, h, m) => {
        const next = nextFire(`${m} ${h} * * *`, 'Asia/Singapore', after)!
        expect(next.getTime()).toBeGreaterThan(after.getTime())
        expect(next.getTime() - after.getTime()).toBeLessThanOrEqual(86_400_000)
        const local = new Date(next.getTime() + 8 * 3_600_000)
        expect([local.getUTCHours(), local.getUTCMinutes()]).toEqual([h, m])
      },
    ),
    { numRuns: 60 },
  )
})

test('in a daylight-saving zone a daily time fires once a local day, at its wall time or just after a skipped hour', () => {
  const local = (d: Date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(d)
    const get = (type: string) => parts.find((p) => p.type === type)!.value
    return {
      day: `${get('year')}-${get('month')}-${get('day')}`,
      h: Number(get('hour')),
      m: Number(get('minute')),
    }
  }
  // Around the 2026 clock changes (8 Mar spring forward, 1 Nov fall back), with the hours the changes touch included.
  const around = fc
    .constantFrom(Date.UTC(2026, 2, 6), Date.UTC(2026, 9, 30))
    .chain((base) =>
      fc.integer({ min: 0, max: 5 * 24 * 60 }).map((min) => new Date(base + min * 60_000)),
    )
  fc.assert(
    fc.property(
      around,
      fc.integer({ min: 0, max: 4 }),
      fc.integer({ min: 0, max: 59 }),
      (after, h, m) => {
        let from = after
        const days: string[] = []
        for (let i = 0; i < 4; i += 1) {
          const next = nextFire(`${m} ${h} * * *`, 'America/New_York', from)!
          expect(next.getTime()).toBeGreaterThan(from.getTime())
          const wall = local(next)
          // 02:xx does not exist on 8 Mar: it lands at 03:xx the same minutes. Every other time reads as asked.
          const skipped = wall.day === '2026-03-08' && h === 2
          expect([wall.h, wall.m]).toEqual([skipped ? 3 : h, m])
          days.push(wall.day)
          from = next
        }
        // Once per local day: a repeated hour in the fall must not fire twice, a skipped one must not fire early.
        expect(new Set(days).size).toBe(4)
      },
    ),
    { numRuns: 80 },
  )
})

test('every n units fires within one step; garbage never parses to a schedule', () => {
  fc.assert(
    fc.property(
      instant,
      fc.integer({ min: 1, max: 9999 }),
      fc.constantFrom('m', 'h', 'd'),
      (after, n, unit) => {
        const ms = n * { m: 60_000, h: 3_600_000, d: 86_400_000 }[unit as 'm' | 'h' | 'd']
        const next = nextFire(`every ${n}${unit}`, 'UTC', after)!
        expect(next.getTime()).toBeGreaterThan(after.getTime())
        expect(next.getTime() - after.getTime()).toBeLessThanOrEqual(ms)
      },
    ),
    { numRuns: 40 },
  )
  fc.assert(
    fc.property(
      fc.string({ maxLength: 20 }).filter((s) => !/^[\d*,/\-\s]+$|^every/.test(s.trim())),
      (text) => {
        expect(parseSchedule(text)).toBeNull()
      },
    ),
    { numRuns: 60 },
  )
})

test('29 February is found years ahead', () => {
  const next = nextFire('0 0 29 2 *', 'UTC', new Date('2029-03-01T00:00:00Z'))
  expect(next?.toISOString()).toBe('2032-02-29T00:00:00.000Z')
})

test('any day-of-week range up to 7 parses, and 7 lands on Sunday', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 7 }), fc.integer({ min: 0, max: 7 }), (a, b) => {
      const [from, to] = a <= b ? [a, b] : [b, a]
      const parsed = parseSchedule(`0 0 * * ${from}-${to}`)
      expect(parsed).not.toBeNull()
      if (parsed?.kind === 'cron' && to === 7) expect(parsed.weekdays.has(0)).toBe(true)
    }),
    { numRuns: 40 },
  )
})
