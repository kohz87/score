import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ApiError } from '../../data/api.ts'
import { tabFailure } from './tab-errors.ts'

// 2.0.2 (e24ed37a): an agent tab shows the server's own 409 reason, and the generic line only when it said nothing.
const reason = fc.string({ minLength: 1, maxLength: 60 }).filter((text) => text.trim() !== '')

test('a 409 shows what the server said, whatever it said', () => {
  fc.assert(
    fc.property(reason, fc.string({ maxLength: 12 }), (message, code) => {
      expect(tabFailure(new ApiError(409, code, message), 'save')).toBe(message.trim() || message)
    }),
    { numRuns: 60 },
  )
})

test('a 409 with a blank reason falls back to the generic line; other failures keep their own wording', () => {
  fc.assert(
    fc.property(fc.constantFrom('', ' ', '\n\t  '), (blank) => {
      expect(tabFailure(new ApiError(409, 'conflict', blank), 'save')).toBe(
        'Hermes rejected the change, so nothing was changed.',
      )
    }),
    { numRuns: 10 },
  )
  fc.assert(
    fc.property(
      fc.constantFrom(400, 404, 500, 502, 503),
      reason,
      fc.stringMatching(/^[a-z ]{3,12}$/u),
      (status, message, action) => {
        expect(tabFailure(new ApiError(status, 'x', message), action)).toBe(
          `Couldn’t ${action}. Try again.`,
        )
      },
    ),
    { numRuns: 30 },
  )
  expect(tabFailure(new ApiError(501, 'x', 'no tabs'), 'save')).toBe(
    'Hermes does not support this yet: no tabs',
  )
  expect(tabFailure(new ApiError(401, 'not_paired', 'x'), 'save')).toMatch(/^Pair this browser/u)
  expect(tabFailure(new Error('boom'), 'save')).toBe('Couldn’t save. Try again.')
})
