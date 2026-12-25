import fc from 'fast-check'
import { afterEach, expect, test } from 'vitest'
import type { TaskStart, TaskSummary } from '@score/contract'
import { onceSchedule } from '../repeating/once.ts'
import { blankStart, startFormOf, whenOf, withoutTime } from './start-form.ts'
import {
  cardStart,
  heldUp,
  nextDueFirst,
  shortCuts,
  startTimeWords,
  waitSentence,
} from './start-words.ts'

// Decision 229 in the person's own time: every zone, both changes of the clocks, and the days around them.

const home = process.env.TZ
afterEach(() => void (process.env.TZ = home))
/** Half hours, a change at midnight, one of 30 minutes, and zones without a change. */
const ZONES = ['Europe/Berlin', 'America/New_York', 'Asia/Singapore', 'Asia/Kolkata', 'Australia/Lord_Howe', 'America/Havana', 'Pacific/Auckland', 'UTC'] // prettier-ignore
const zone = fc.constantFrom(...ZONES)
const minute = 60_000
const from = Date.UTC(2026, 11, 25)
/** Any minute of two years, and often one within hours of a change of the clocks. */
const moment = fc
  .oneof(
    fc.integer({ min: 0, max: 2 * 365 * 24 * 60 }).map((n) => from + n * minute),
    fc
      .tuple(
        fc.constantFrom(Date.UTC(2027, 2, 28, 1), Date.UTC(2027, 9, 31, 1), Date.UTC(2027, 2, 14, 7), Date.UTC(2027, 10, 7, 6), Date.UTC(2027, 3, 3, 15), Date.UTC(2027, 9, 2, 15)), // prettier-ignore
        fc.oneof(
          fc.integer({ min: -36 * 60, max: 36 * 60 }),
          fc.integer({ min: -6 * 60, max: 6 * 60 }),
        ),
      )
      .map(([at, n]) => at + n * minute),
  )
  .map((at) => new Date(at))
const start = (change: Partial<TaskStart> = {}): TaskStart => ({
  ...{ wanted: true, at: null, timezone: null, by: 'you', rule: 'done', after: [], late: null },
  ...change,
})
const inZone = (timeZone: string, at: string) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    ...{ timeZone, year: 'numeric', month: '2-digit', day: '2-digit' },
    ...{ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  }).formatToParts(new Date(at))
  const of = (type: string) => parts.find((part) => part.type === type)!.value
  return {
    date: `${of('year')}-${of('month')}-${of('day')}`,
    time: `${of('hour')}:${of('minute')}`,
  }
}

/** A zone and a time on its wall; often one around the hour that its clocks skip or have twice. */
const wallIn = fc.oneof(
  fc.tuple(zone, moment),
  fc
    .tuple(
      fc.constantFrom(
        ...([
          ['Europe/Berlin', '2027-03-28T02:30'],
          ['Europe/Berlin', '2027-10-31T02:30'],
          ['America/New_York', '2027-03-14T02:30'],
          ['America/New_York', '2027-11-07T01:30'],
          ['America/Havana', '2027-03-14T00:30'],
          ['Australia/Lord_Howe', '2027-10-03T02:15'],
          ['Pacific/Auckland', '2027-09-26T02:30'],
        ] as const),
      ),
      fc.integer({ min: -90, max: 90 }),
    )
    .map(([[tz, wall], n]): [string, Date] => [tz, new Date(Date.parse(`${wall}Z`) + n * minute)]),
)

test('the time sent is the clock on the wall that was chosen, or it is refused: never another one', () => {
  let skipped = 0
  fc.assert(
    fc.property(wallIn, moment, ([tz, wall], now) => {
      process.env.TZ = tz
      const chosen = {
        date: wall.toISOString().slice(0, 10),
        time: wall.toISOString().slice(11, 16),
      }
      const made = whenOf({ ...blankStart('time'), ...chosen }, now)
      if ('problem' in made) {
        if (made.problem.includes('clocks change')) {
          skipped += 1
          expect(onceSchedule(chosen)).toBeNull()
          // Really no such time: no minute of that day and its neighbours reads like that.
          const day = Date.parse(`${chosen.date}T00:00:00Z`)
          for (let at = day - 15 * 60 * minute; at < day + 39 * 60 * minute; at += 5 * minute)
            expect(inZone(tz, new Date(at + (wall.getUTCMinutes() % 5) * minute).toISOString())).not.toEqual(chosen) // prettier-ignore
        } else expect(made.problem).toContain('passed')
        return
      }
      if (made.when.kind !== 'wait') throw new Error('not a wait')
      expect(inZone(tz, made.when.at!)).toEqual(chosen)
      // A zone may go by two names.
      expect(inZone(made.when.timezone!, made.when.at!)).toEqual(chosen)
      expect(new Date(made.when.at!) > now).toBe(true)
    }),
    { numRuns: 1500 },
  )
  expect(skipped).toBeGreaterThan(50)
})

test('an edit that touches nothing sends the same moment back, also in the hour that comes twice', () => {
  fc.assert(
    fc.property(zone, moment, (tz, at) => {
      process.env.TZ = tz
      const iso = at.toISOString()
      const now = new Date(at.getTime() - 90 * minute)
      const made = whenOf(startFormOf(start({ at: iso })), now, iso)
      expect('when' in made && made.when.kind === 'wait' && made.when.at).toBe(iso)
    }),
    { numRuns: 500 },
  )
})

test('each short cut lies ahead and says its own day and hour', () => {
  fc.assert(
    fc.property(zone, moment, (tz, now) => {
      process.env.TZ = tz
      const cuts = shortCuts(now)
      expect(cuts.map(({ label }) => label)).toEqual(expect.arrayContaining(['In 1 hour', 'Tomorrow 9:00'])) // prettier-ignore
      for (const { label, form } of cuts) {
        const made = whenOf({ ...blankStart('time'), ...form }, now)
        // At night the hour after next may be one the clocks repeat; then the first is behind or before the hour.
        if (!('when' in made)) {
          expect(label).toBe('In 1 hour')
          continue
        }
        const { at } = made.when as { at: string }
        const words = startTimeWords(at, now)
        if (label.endsWith('9:00')) expect(words.replace(/^.* /, '')).toBe('9:00')
        if (label === 'Tomorrow 9:00') expect(words).toBe('Tomorrow 9:00')
        if (label === 'Monday 9:00') {
          expect(new Date(at).getDay()).toBe(1)
          expect(words).toMatch(/^(Monday|\d+ [A-Z][a-z]{2}) 9:00$/)
        }
        if (label === 'This evening') expect(words).toBe('Today 18:00')
      }
    }),
    { numRuns: 800 },
  )
})

test('words of a day are never those of another day, and one of another year names it', () => {
  fc.assert(
    fc.property(zone, moment, moment, (tz, now, at) => {
      process.env.TZ = tz
      const words = startTimeWords(at.toISOString(), now)
      const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).toDateString() // prettier-ignore
      expect(words.startsWith('Today ')).toBe(at.toDateString() === day(0))
      expect(words.startsWith('Tomorrow ')).toBe(at.toDateString() === day(1))
      if (at.getFullYear() > now.getFullYear() + 1)
        expect(words).toContain(String(at.getFullYear()))
    }),
    { numRuns: 1000 },
  )
})

const NOW = new Date('2026-12-25T10:00:00Z')
const after = (...keys: string[]) =>
  keys.map((key) => ({ id: key.toLowerCase(), key, state: 'open' as const }))
const task = (id: string, change: Partial<TaskSummary> = {}) =>
  ({ id, hermesStatus: 'todo', by: 'score', column: 'planned', ...change }) as TaskSummary

test('one plain sentence for a time, for tasks and for both', () => {
  process.env.TZ = 'UTC'
  const at = '2026-12-28T09:00:00.000Z'
  const say = (change: Partial<TaskStart>) => waitSentence(start(change), NOW)
  expect(say({ at })).toBe('Monday 9:00')
  expect(say({ at, after: after('T-12') })).toBe('After T-12, not before Monday 9:00')
  expect(say({ at: '2026-12-26T09:00:00.000Z', after: after('T-12') })).toBe('After T-12, not before tomorrow 9:00') // prettier-ignore
  expect(say({ after: after('T-1', 'T-2') })).toBe('After T-1 and T-2')
  expect(say({ after: after('T-1', 'T-2', 'T-3', 'T-4'), rule: 'ended' })).toBe('After T-1, T-2 and 2 more end') // prettier-ignore
  expect(say({})).toBeNull()
  expect(startTimeWords('2028-01-05T09:00:00.000Z', NOW)).toBe('5 Jan 2028, 9:00')
  expect(cardStart(task('a', { start: start({ wanted: false }) }), NOW)).toBe('You start it')
  expect(cardStart(task('a', { start: start({ at }), hermesStatus: 'scheduled' }), NOW)).toBe('Paused. Monday 9:00') // prettier-ignore
})

test('what holds it up is named with the first thing the person can do about it', () => {
  const states = ['open', 'idle', 'look', 'stuck'] as const
  const all = states.map((state, n) => ({ id: `t${n}`, key: `T-${n}`, state }))
  expect(heldUp(start({ after: all }))).toEqual({ id: 't3', text: 'T-3 needs you before this can start.' }) // prettier-ignore
  expect(heldUp(start({ after: all.slice(0, 3) }))?.text).toBe(
    'T-2 waits for you to look at it first.',
  )
  expect(heldUp(start({ after: all.slice(0, 2) }))?.text).toBe('Nobody has started T-1 yet.')
  expect(heldUp(start({ after: all.slice(0, 1) }))).toBeNull()
})

test('the next one due stands first, and the others keep their order', () => {
  const due = (id: string, at: string, wanted = true) => task(id, { start: start({ at, wanted }) })
  const list = [task('x'), due('late', '2026-12-30T09:00:00.000Z'), task('y'), due('soon', '2026-12-26T09:00:00.000Z'), due('idle', '2026-12-25T11:00:00.000Z', false)] // prettier-ignore
  expect(nextDueFirst(list).map(({ id }) => id)).toEqual(['soon', 'late', 'x', 'y', 'idle'])
})

test('the time comes off alone: other tasks stay, and without any the person starts it', () => {
  expect(withoutTime(start({ at: NOW.toISOString(), after: after('T-1'), rule: 'ended' }))).toEqual(
    {
      ...{ kind: 'wait', after: ['t-1'], rule: 'ended' },
    },
  )
  expect(withoutTime(start({ at: NOW.toISOString() }))).toEqual({ kind: 'myself' })
})
