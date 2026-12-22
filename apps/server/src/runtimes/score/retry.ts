import { LIMITS, type ModelErrorCode } from './types.ts'

/** Where a turn stands when a call failed. */
export interface RetryState {
  /** Calls made to this target, the failed one included. A smaller request takes the place of the one it replaces. */
  tries: number
  /** Targets after this one. */
  targetsLeft: number
  /** The one smaller request of the turn was made. */
  smallerUsed: boolean
  /** Text a person can see. Thinking is not. */
  textShown: boolean
  /** The provider had accepted the failed call: the model was at work on it. */
  answered: boolean
}

export type RetryStep =
  { do: 'again'; afterMs: number } | { do: 'smaller' } | { do: 'fallback' } | { do: 'end' }

// RT-runtime.md 3.3. A `Record` without a default: a new code without a rule fails the typecheck.
const RULES: Record<ModelErrorCode, 'again' | 'fallback' | 'smaller' | 'end'> = {
  rate_limit: 'again',
  overloaded: 'again',
  network: 'again',
  timeout: 'again',
  incomplete: 'again',
  model_unavailable: 'fallback',
  context_full: 'smaller',
  auth: 'end',
  no_credit: 'end',
  bad_request: 'end',
  refused: 'end',
  protocol: 'end',
  redirected: 'end',
}

export function next(
  state: RetryState,
  code: ModelErrorCode,
  retryAfterMs: number | null,
): RetryStep {
  // Text in a chat can't be taken back, so a second try would say it twice.
  if (state.textShown) return { do: 'end' }
  const rule = RULES[code]
  if (rule === 'end') return { do: 'end' }
  if (rule === 'smaller') return state.smallerUsed ? { do: 'end' } : { do: 'smaller' }
  // A model that was too slow once is as slow again, and every try is paid for. Another model may be faster.
  const slow = code === 'timeout' && state.answered
  if (rule === 'again' && !slow) {
    const waitMs = LIMITS.retryWaitsMs[state.tries - 1]
    const askedMs = retryAfterMs ?? 0
    if (waitMs !== undefined && !(askedMs > LIMITS.retryAfterMaxMs))
      return { do: 'again', afterMs: askedMs > waitMs ? askedMs : waitMs }
  }
  return state.targetsLeft > 0 ? { do: 'fallback' } : { do: 'end' }
}

/** The state of the call that follows a step. It lives here so that the limit of 13 calls can be shown without the loop. */
export function advance(state: RetryState, step: Exclude<RetryStep['do'], 'end'>): RetryState {
  switch (step) {
    case 'again':
      return { ...state, tries: state.tries + 1 }
    case 'smaller':
      return { ...state, smallerUsed: true }
    case 'fallback':
      return { ...state, tries: 1, targetsLeft: state.targetsLeft - 1 }
  }
}
