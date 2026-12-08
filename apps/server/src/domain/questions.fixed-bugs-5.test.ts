import fc from 'fast-check'
import { describe, expect, test } from 'vitest'
import { HttpError } from '../errors.ts'
import { answerText, type QuestionRow } from './questions.ts'

// Fixed bug (a47ca596, 2.3.0 review): a multi-select answer longer than Hermes' 16 384 characters must be refused,
// and an answer must be one of the offered options (no duplicates, nothing else).
const row = (options: string[], multi: boolean): QuestionRow => ({
  id: 'q1',
  profile: 'builder',
  run_id: 'r1',
  prompt_id: 'p1',
  generation: null,
  room_id: null,
  job_id: null,
  question: 'Which?',
  options: JSON.stringify(options),
  multi_select: multi ? 1 : 0,
  status: 'pending',
  answer: null,
  answered_by: null,
  delivery: 'none',
  created_at: '2026-10-25T00:00:00.000Z',
  expires_at: null,
  answered_at: null,
  updated_at: '2026-10-25T00:00:00.000Z',
})

const optionList = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 20 }), {
  minLength: 1,
  maxLength: 12,
})

describe('answerText', () => {
  test('a multi-select answer is the JSON array of the picks, whenever the picks are offered and distinct', () => {
    fc.assert(
      fc.property(
        optionList.chain((options) =>
          fc.tuple(fc.constant(options), fc.shuffledSubarray(options, { minLength: 1 })),
        ),
        ([options, picked]) => {
          expect(JSON.parse(answerText(row(options, true), picked))).toEqual(picked)
        },
      ),
      { numRuns: 80 },
    )
  })

  test('a multi-select answer whose JSON passes 16 384 characters is refused', () => {
    const big = Array.from({ length: 50 }, (_, index) => `${index}`.padEnd(400, 'x'))
    expect(() => answerText(row(big, true), big)).toThrow(HttpError)
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), (count) => {
        const picked = big.slice(0, count)
        const long = JSON.stringify(picked).length > 16384
        const run = () => answerText(row(big, true), picked)
        if (long) expect(run).toThrow(/too many options/)
        else expect(JSON.parse(run())).toEqual(picked)
      }),
      { numRuns: 50 },
    )
  })

  test('duplicates and strangers are refused for multi-select and single-select alike', () => {
    fc.assert(
      fc.property(optionList, fc.string({ minLength: 1, maxLength: 20 }), (options, stranger) => {
        const first = options[0]!
        expect(() => answerText(row(options, true), [first, first])).toThrow(HttpError)
        if (!options.includes(stranger)) {
          expect(() => answerText(row(options, true), [stranger])).toThrow(HttpError)
          expect(() => answerText(row(options, false), stranger)).toThrow(HttpError)
        }
        expect(answerText(row(options, false), first)).toBe(first)
      }),
      { numRuns: 80 },
    )
  })
})
