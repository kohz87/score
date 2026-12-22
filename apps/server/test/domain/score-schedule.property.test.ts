import { ScoreScheduleSchema, ScheduleTextSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseSchedule } from '../../src/domain/schedule-next.ts'

// RT.R5-1: the contract's schedule of Score's own jobs is what the server's `parseSchedule` reads, plus `at <UTC time>`.

const number = fc.integer({ min: 0, max: 70 }).map(String)
const part = fc.oneof(
  { weight: 3, arbitrary: fc.constant('*') },
  number,
  fc.tuple(number, number).map(([a, b]) => `${a}-${b}`),
  fc.tuple(fc.constantFrom('*', '0', '3', '1-5'), number).map(([a, step]) => `${a}/${step}`),
  fc.constantFrom('', 'mon', '-1', '1-', '/2', '1.5'),
)
const field = fc.oneof(
  { weight: 4, arbitrary: part },
  fc.array(part, { minLength: 1, maxLength: 3 }).map((parts) => parts.join(',')),
)
const cron = fc
  .tuple(fc.array(field, { minLength: 4, maxLength: 6 }), fc.constantFrom(' ', '  ', '\t'))
  .map(([fields, gap]) => fields.join(gap))
const likely = fc
  .tuple(
    fc.integer({ min: 0, max: 61 }),
    fc.integer({ min: 0, max: 25 }),
    fc.integer({ min: 0, max: 8 }),
  )
  .map(([m, h, d]) => `${m} ${h} * * ${d}`)
const every = fc
  .tuple(fc.integer({ min: 0, max: 10_001 }), fc.constantFrom('m', 'h', 'd', 's', ' h'))
  .map(([n, unit]) => `every ${n}${unit}`)

test('Score takes exactly the one-line schedules its scheduler can read', () => {
  const seen = { yes: 0, no: 0 }
  fc.assert(
    fc.property(fc.oneof(cron, likely, every, fc.string({ maxLength: 20 })), (text) => {
      const line = text.trim()
      fc.pre(line.length <= 100 && !/[\r\n]/.test(line) && !line.startsWith('at '))
      const read = parseSchedule(line) !== null
      seen[read ? 'yes' : 'no'] += 1
      expect(ScoreScheduleSchema.safeParse(text).success, JSON.stringify(text)).toBe(read)
    }),
    { numRuns: 1000 },
  )
  expect(seen.yes).toBeGreaterThan(100)
  expect(seen.no).toBeGreaterThan(100)
})

test('once: a real UTC time and nothing else', () => {
  fc.assert(
    fc.property(
      fc.date({ min: new Date(0), max: new Date('2100-01-01'), noInvalidDate: true }),
      (date) => {
        const text = `at ${date.toISOString()}`
        expect(ScoreScheduleSchema.parse(text)).toBe(text)
      },
    ),
    { numRuns: 100 },
  )
  for (const text of [
    'at 2027-02-30T09:00:00.000Z',
    'at 2027-01-04T09:00:00+08:00',
    'at 2027-01-04T09:00:00',
    'at 2027-01-04',
    'at 09:00',
    'at  2027-01-04T09:00:00.000Z',
    '2027-01-04T09:00:00.000Z',
    '30m',
  ])
    expect(ScoreScheduleSchema.safeParse(text).success, text).toBe(false)
})

test('a recipe’s schedule is not given the new form: its runner can’t read it', () => {
  const once = 'at 2027-01-04T01:00:00.000Z'
  expect(parseSchedule(once)).toBeNull()
  expect(ScheduleTextSchema.safeParse(once).success).toBe(false)
})
