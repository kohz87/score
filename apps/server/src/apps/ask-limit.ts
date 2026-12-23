import type { DatabaseSync } from 'node:sqlite'
import type { AppLimits, ModelChoice } from '@score/contract'
import type { PriceCall, Usage } from '../runtimes/score/types.ts'
import { usedOn } from './today.ts'

// What an app may use in a day, kept before each question (RT.U3-6). The only SQL that writes `app_calls`. All is called
// inside a transaction of the caller.

/** The most a question can use. `usd` is null when the price of the model isn't known. */
export interface Need {
  tokens: number
  usd: number | null
}
export interface Reservation {
  id: string
  appId: string
  /** The server's day, which the question counts for however long it takes. */
  day: string
  at: string
  model: ModelChoice
  need: Need
}
export type CallEnd =
  | { status: 'done'; tokens: number; usd: number | null }
  /** The provider turned it down before it began: it cost nothing. */
  | { status: 'failed' }
  /** Nobody can say what it used, so it counts as all that was kept for it. */
  | { status: 'unknown' }

/** By how much the estimate of a prompt's tokens may be too low. */
const ESTIMATE_MARGIN = 1.2
const AGAIN = 'It starts again at 00:00.'

/** What a question with so many estimated tokens can use at most, and cost at most. */
export function mostOf(
  priceCall: PriceCall,
  model: ModelChoice,
  estimatedInput: number,
  output: number,
): Need {
  const input = Math.ceil(estimatedInput * ESTIMATE_MARGIN)
  const usd = (cacheWrite: number): number | null => {
    const usage: Usage = { input, cachedInput: 0, cacheWrite, output, reasoning: 0, reportedUsd: null } // prettier-ignore
    const cost = priceCall({ ...model, usage })
    return cost.kind === 'unknown' ? null : cost.usd
  }
  const plain = usd(0)
  // Some vendors ask more for a prompt that they keep, and keep it without being asked.
  return {
    tokens: input + output,
    usd: plain === null ? null : Math.max(plain, usd(input) ?? 0),
  }
}

/** Keeps room for a question. Null: it may be asked now. Else a sentence, and nothing was stored. */
export function reserve(
  sqlite: DatabaseSync,
  { id, appId, day, at, model, need }: Reservation,
  { tokensPerDay, moneyPerDay }: AppLimits,
): string | null {
  const used = usedOn(sqlite, appId, day)
  const problem =
    problemWith(used.tokens, need.tokens, tokensPerDay) ??
    (moneyPerDay === null ? null : moneyProblem(used.cost, need.usd, moneyPerDay))
  if (problem !== null) return problem
  sqlite
    .prepare(
      `INSERT INTO app_calls (id, app_id, day, status, reserved_tokens, reserved_usd, provider, model, at)
       VALUES (?, ?, ?, 'reserved', ?, ?, ?, ?, ?)`,
    )
    .run(id, appId, day, need.tokens, need.usd, model.providerId, model.model, at)
  return null
}

function moneyProblem(used: number | null, need: number | null, limit: number): string | null {
  if (need === null) return 'The price of this model isn’t known.'
  // A sum with an unknown part is no sum: it could be over the amount already.
  if (used === null)
    return `What today’s questions cost isn’t known, so the amount for a day can’t be kept. ${AGAIN}`
  return problemWith(used, need, limit)
}

function problemWith(used: number, need: number, limit: number): string | null {
  if (used + need <= limit) return null
  if (used >= limit) return `The limit for today is used up. ${AGAIN}`
  if (need > limit) return 'This question could use more than the limit for a whole day.'
  return `Too little is left of the limit for today. ${AGAIN}`
}

/** Ends a question once: a later end of the same one changes nothing. */
export function settle(sqlite: DatabaseSync, id: string, end: CallEnd, at: string): void {
  const [tokens, usd] = end.status === 'done' ? [end.tokens, end.usd] : [null, null]
  sqlite
    .prepare(
      `UPDATE app_calls SET status = ?, tokens = ?, cost_usd = ?, ended_at = ? WHERE id = ? AND status = 'reserved'`,
    )
    .run(end.status, tokens, usd, at, id)
}

/** After a restart nobody waits for the open ones any more, and nobody knows what they used. */
export const settleOpen = (sqlite: DatabaseSync, at: string): number =>
  Number(
    sqlite
      .prepare(`UPDATE app_calls SET status = 'unknown', ended_at = ? WHERE status = 'reserved'`)
      .run(at).changes,
  )
