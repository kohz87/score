import fc from 'fast-check'
import { expect, test } from 'vitest'
import { stepEnd } from './step-model.ts'

// How a step of a Score agent ended (RT.R3-16, part of R3-16c).

type Part = Parameters<typeof stepEnd>[0]
const step = (status: Part['status'], result: string | null = null) => ({ status, result }) as Part

test('a refused call and one that may have finished have their own ending', () => {
  for (const words of [
    "The person didn't allow this.",
    "Nobody answered within an hour, so this wasn't allowed.",
    "This is on the team's Never list.",
    'Score never runs this command.',
  ])
    expect(stepEnd(step('error', words), false, true)).toBe('refused')
  expect(stepEnd(step('error', 'Stopped. Whether this finished is unknown.'), false, true)).toBe(
    'unknown',
  )
  expect(stepEnd(step('error', 'exit 1'), false, true)).toBe('error')
})

test('a step of a Score agent reads "ok" only when the server said ok', () => {
  fc.assert(
    fc.property(
      fc.constantFrom<Part['status']>('running', 'ok', 'error'),
      fc.option(fc.string()),
      fc.boolean(),
      (status, result, live) => {
        expect(stepEnd(step(status, result), live, true) === 'ok').toBe(status === 'ok')
      },
    ),
    { numRuns: 100 },
  )
  // A program's step without a report counts as done, as before.
  expect(stepEnd(step('running'), false, false)).toBe('ok')
})

test('NEW R3-12j: a program’s step that was cut off with its turn may have finished; one that failed has failed', () => {
  for (const words of [
    'The turn ended; whether this finished is unknown',
    'Stopped; whether this finished is unknown',
    'Score restarted; whether this finished is unknown',
  ])
    expect(stepEnd(step('error', words), false, false)).toBe('unknown')
  expect(stepEnd(step('error', 'exit 1'), false, false)).toBe('error')
  expect(stepEnd(step('error', "The person didn't allow this."), false, false)).toBe('error')
})
