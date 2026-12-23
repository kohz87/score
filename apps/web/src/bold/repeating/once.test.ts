import * as fc from 'fast-check'
import { ScoreScheduleSchema } from '@score/contract'
import { expect, test } from 'vitest'
import { onceOf, onceSchedule, tomorrow } from './once.ts'
import { agoWords, scheduleWords } from './schedule-words.ts'

const pad = (n: number) => String(n).padStart(2, '0')

test('for any day and time that exists: words, line and back are the same, and the server takes the line', () => {
  fc.assert(
    fc.property(
      fc.date({ min: new Date(2026, 0, 1), max: new Date(2099, 0, 1), noInvalidDate: true }),
      (when) => {
        const form = {
          date: `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
          time: `${pad(when.getHours())}:${pad(when.getMinutes())}`,
        }
        const line = onceSchedule(form)
        expect(line).not.toBeNull()
        expect(onceOf(line!)).toEqual(form)
        expect(ScoreScheduleSchema.safeParse(line).success).toBe(true)
        expect(scheduleWords(line!)).toMatch(
          new RegExp(`^Once, \\w{3} ${when.getDate()}, ${form.time}$`),
        )
      },
    ),
    { numRuns: 300 },
  )
})

test('no day, no such day and no time make no line; other lines are no single time', () => {
  for (const [date, time] of [
    ['', '08:00'],
    ['2027-02-30', '08:00'],
    ['2027-02-03', ''],
    ['2027-02-03', '25:00'],
  ])
    expect(onceSchedule({ date: date!, time: time! })).toBeNull()
  for (const line of ['0 8 * * *', 'every 2h', 'at noon']) expect(onceOf(line)).toBeNull()
  expect(tomorrow(new Date(2026, 11, 31, 23, 0))).toBe('2027-01-01')
})

test('a time that is over is said as its own day, never as today', () => {
  const now = new Date(2026, 10, 11, 10, 0)
  expect(agoWords(new Date(2026, 10, 11, 8, 0), now)).toBe('today 08:00')
  expect(agoWords(new Date(2026, 10, 10, 8, 0), now)).toBe('yesterday 08:00')
  expect(agoWords(new Date(2026, 10, 9, 8, 0), now)).toBe('Mon 08:00')
  expect(agoWords(new Date(2026, 9, 1, 8, 0), now)).toBe('Oct 1 08:00')
})
