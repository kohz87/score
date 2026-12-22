import { expect, test } from 'vitest'
import { advance, next, type RetryState } from '../../src/runtimes/score/retry.ts'
import { MODEL_ERROR_CODES, type ModelErrorCode } from '../../src/runtimes/score/types.ts'

const AGAIN: ModelErrorCode[] = ['rate_limit', 'overloaded', 'network', 'timeout', 'incomplete']
const ASKED = [null, 0, 1000, 1001, 4001, 60_000, 60_001, 61_000]
const states = [1, 2, 3].flatMap((tries) =>
  [0, 1, 2, 3].flatMap((targetsLeft) =>
    [false, true].flatMap((smallerUsed) =>
      [false, true].flatMap((textShown) =>
        [false, true].map((answered): RetryState => ({
          tries,
          targetsLeft,
          smallerUsed,
          textShown,
          answered,
        })),
      ),
    ),
  ),
)

test('the whole table: code, tries, targets left, smaller used, text shown, answered, Retry-After', () => {
  for (const state of states)
    for (const code of MODEL_ERROR_CODES)
      for (const asked of ASKED) {
        const step = next(state, code, asked)
        const other = { do: state.targetsLeft > 0 ? 'fallback' : 'end' }
        if (state.textShown) expect(step).toEqual({ do: 'end' })
        // The model was at work and is as slow the next time: only another one is asked.
        else if (code === 'timeout' && state.answered) expect(step).toEqual(other)
        else if (AGAIN.includes(code)) {
          const waits = state.tries < 3 && (asked ?? 0) <= 60_000
          const own = state.tries === 1 ? 1000 : 4000
          expect(step).toEqual(waits ? { do: 'again', afterMs: Math.max(own, asked ?? 0) } : other)
        } else if (code === 'model_unavailable') expect(step).toEqual(other)
        else if (code === 'context_full')
          expect(step).toEqual({ do: state.smallerUsed ? 'end' : 'smaller' })
        else expect(step).toEqual({ do: 'end' })
      }
})

test('a turn makes at most 13 calls (R2-4b): every path through the table', () => {
  // Each state is worked out once: the paths are far too many to walk one by one.
  const known = new Map<string, number>()
  const most = (state: RetryState): number => {
    const key = JSON.stringify(state)
    const before = known.get(key)
    if (before !== undefined) return before
    let calls = 1
    for (const code of MODEL_ERROR_CODES)
      for (const [asked, answered] of ASKED.flatMap((ms) => [
        [ms, false] as const,
        [ms, true] as const,
      ])) {
        const step = next({ ...state, answered }, code, asked)
        if (step.do !== 'end') calls = Math.max(calls, 1 + most(advance(state, step.do)))
      }
    known.set(key, calls)
    return calls
  }
  const start = { tries: 1, smallerUsed: false, textShown: false, answered: false }
  expect([0, 1, 2, 3].map((targetsLeft) => most({ ...start, targetsLeft }))).toEqual([4, 7, 10, 13])
})
