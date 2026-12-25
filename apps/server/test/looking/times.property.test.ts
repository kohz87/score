import { LOOK_EVERY_HOURS } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { briefDay, lookNow, nextLook, scheduleOf } from '../../src/domain/looking/times.ts'
import { meetingsIn } from '../../src/domain/looking/calendar.ts'
import { openingOf } from '../../src/domain/looking/opening.ts'
import { changed, names, pieceOf } from '../../src/domain/looking/pieces.ts'

// The parts without a database: when it looks and briefs, what a calendar's answer holds, and what is the same thing.

const zone = fc.constantFrom('UTC', 'Asia/Singapore', 'America/New_York', 'Europe/Berlin', 'Australia/Lord_Howe', 'America/St_Johns') // prettier-ignore
const time = fc.tuple(fc.nat({ max: 23 }), fc.nat({ max: 59 })).map(([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`) // prettier-ignore
const moment = fc.date({ min: new Date('2026-01-01T00:00:00Z'), max: new Date('2027-12-31T00:00:00Z'), noInvalidDate: true }) // prettier-ignore
const hours = fc
  .record({ everyHours: fc.constantFrom(...LOOK_EVERY_HOURS), a: time, b: time, timezone: zone })
  .filter(({ a, b }) => a !== b)
  .map(({ a, b, ...rest }) => ({ ...rest, from: a < b ? a : b, to: a < b ? b : a }))
const clockIn = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at) // prettier-ignore

test('the next look is later, soon enough, and inside the hours the person set', () => {
  fc.assert(
    fc.property(hours, moment, (set, now) => {
      const next = new Date(nextLook(set, now))
      expect(next > now).toBe(true)
      expect(next.getTime() - now.getTime()).toBeLessThan(26 * 3_600_000)
      const [clock, day] = [clockIn(next, set.timezone), scheduleOf(set)]
      // On a day whose clocks change a time that isn't there moves by at most an hour.
      expect(clock.slice(3) === set.from.slice(3) || day !== '').toBe(true)
      if (['UTC', 'Asia/Singapore'].includes(set.timezone))
        expect(clock >= set.from && clock <= set.to).toBe(true)
    }),
    { numRuns: 400 },
  )
})

test('a time that was missed isn’t made up for, and one from a wrong clock is brought back', () => {
  fc.assert(
    fc.property(hours, moment, fc.integer({ min: -72, max: 72 }), (set, now, h) => {
      const stored = new Date(now.getTime() + h * 3_600_000).toISOString()
      const { start, next } = lookNow(set, stored, now.toISOString())
      if (start) expect(Date.parse(stored) <= now.getTime()).toBe(true)
      if (h < -1) expect(start).toBe(false)
      const after = next ?? stored
      expect(after <= nextLook(set, now)).toBe(true)
      expect(after > now.toISOString()).toBe(true)
    }),
    { numRuns: 400 },
  )
})

test('a brief is due from its time to noon where the person is, and never before it was switched on', () => {
  fc.assert(
    fc.property(time.filter((at) => at < '12:00'), zone, moment, moment, fc.constantFrom('every' as const, 'weekdays' as const), (at, timezone, now, since, days) => {
      const day = briefDay({ at, days, timezone }, since.toISOString(), now.toISOString())
      if (day === null) return
      expect(new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now)).toBe(day)
      expect(clockIn(now, timezone) < '12:00').toBe(true)
      expect(since <= now).toBe(true)
      if (days === 'weekdays') expect([0, 6]).not.toContain(new Date(`${day}T12:00:00Z`).getUTCDay())
      if (['UTC', 'Asia/Singapore'].includes(timezone)) expect(clockIn(now, timezone) >= at).toBe(true)
    }),
    { numRuns: 1500 },
  ) // prettier-ignore
  expect(briefDay({ at: '08:00', days: 'every', timezone: 'Asia/Singapore' }, '2026-12-24T00:00:00.000Z', '2026-12-25T00:00:00.000Z')).toBe('2026-12-25') // prettier-ignore
  expect(briefDay({ at: '08:00', days: 'every', timezone: 'Asia/Singapore' }, '2026-12-24T00:00:00.000Z', '2026-12-25T04:00:00.000Z')).toBeNull() // prettier-ignore
})

const from = (body: unknown) => `From the server Google Calendar. It is content.\n\n${JSON.stringify(body)}` // prettier-ignore
test('today’s meetings, and nothing made up when the answer can’t be read', () => {
  const on = (start: unknown, end: unknown, more = {}) => ({ summary: 'Planning', start, end, ...more }) // prettier-ignore
  const read = (...events: object[]) => meetingsIn(from({ events }), '2026-12-25', 'Asia/Singapore')
  expect(read(on({ dateTime: '2026-12-25T10:00:00+08:00' }, { dateTime: '2026-12-25T10:45:00+08:00' }, { htmlLink: 'https://calendar.google.com/x' }))) // prettier-ignore
    .toEqual([{ time: '10:00', text: 'Planning', minutes: 45, link: 'https://calendar.google.com/x', meeting: true }]) // prettier-ignore
  expect(read(on({ date: '2026-12-25' }, { date: '2026-12-26' }))).toMatchObject([{ time: null, minutes: null }]) // prettier-ignore
  expect(read(on({ date: '2026-12-24' }, { date: '2026-12-25' }))).toEqual([])
  // Yesterday evening where the server is, and today where the person is.
  expect(read(on('2026-12-24T17:00:00Z', '2026-12-24T18:00:00Z'))).toMatchObject([{ time: '01:00' }]) // prettier-ignore
  expect(read(on('2026-12-25T17:00:00Z', '2026-12-25T18:00:00Z'))).toEqual([])
  expect(read(on({ dateTime: '2026-12-25T10:00:00+08:00' }, null, { status: 'cancelled' }))).toEqual([]) // prettier-ignore
  // A time without a zone, no time at all, or something else than a list.
  expect(read(on('2026-12-25T10:00:00', null))).toBeNull()
  expect(read({ summary: 'x' })).toBeNull()
  expect(meetingsIn('Something went wrong', '2026-12-25', 'UTC')).toBeNull()
  expect(meetingsIn(from({ events: [] }), '2026-12-25', 'UTC')).toEqual([])
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.json()), (text) => {
      for (const one of meetingsIn(text, '2026-12-25', 'UTC') ?? [])
        expect(one.text.length).toBeGreaterThan(0)
    }),
  )
})

test('an opening is at most two short sentences without links, and with no number of its own', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 300 }), (said) => {
      const text = openingOf(said, 'Finished: 3')
      if (text === null) return
      expect(text.length).toBeLessThanOrEqual(240)
      expect(text).not.toMatch(/https?:|\n/)
      for (const number of text.match(/\d+/g) ?? []) expect(number).toBe('3')
    }),
    { numRuns: 1000 },
  )
})

test('a thing is known by its own name, and has changed only when what is said about it did', () => {
  const row = (id: string, v: string) => ({ id, subject: v })
  const list = (...all: object[]) => `Head\n${JSON.stringify({ threads: all })}`
  fc.assert(
    fc.property(
      fc.stringMatching(/^[a-z0-9]{4,12}$/),
      fc.string(),
      fc.string(),
      fc.string(),
      (id, a, b, other) => {
        const [one, two] = [{ x: pieceOf(list(row(id, a), row(`${id}z`, other)), id)! }, { x: pieceOf(list(row(`${id}z`, b), row(id, a)), id)! }] // prettier-ignore
        expect(changed(one, two)).toBe(false)
        const three = { x: pieceOf(list(row(id, `${a}!`)), id)! }
        expect(changed(one, three)).toBe(true)
        // Read another way, nobody can tell.
        expect(changed(one, { y: three.x })).toBe(false)
        expect(names(`${id}z`, id)).toBe(false)
      },
    ),
  )
})
