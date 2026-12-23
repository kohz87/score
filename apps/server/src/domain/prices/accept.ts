import type { PriceRow } from './parse.ts'

/** `held`: the new price was odd, and this is the row from before. */
export type AcceptedRow = PriceRow & { held: boolean }
export type AcceptedPrices = { ok: true; rows: AcceptedRow[] } | { ok: false; reason: string }

/**
 * Judges a new list against the prices in use (RT-runtime.md 6.2). `previous` includes held prices, so an odd price is held
 * until it is normal again. A model that wasn't in `previous` has nothing to be compared with. `hold: false` is for a list
 * that came with a Score release: somebody looked at it, so it is how a price that really moved gets through.
 */
export function acceptPrices(
  previous: PriceRow[] | null,
  next: PriceRow[],
  { hold = true }: { hold?: boolean } = {},
): AcceptedPrices {
  const before = new Map((previous ?? []).map((row) => [keyOf(row), row]))
  const now = new Set(next.map(keyOf))
  const missing = [...before.keys()].filter((key) => !now.has(key)).length
  if (missing * 5 > before.size)
    return {
      ok: false,
      reason: `The new price list lacks ${missing} of ${before.size} models Score knew.`,
    }
  return {
    ok: true,
    rows: next.map((row) => {
      const old = before.get(keyOf(row))
      if (!hold || !old || !isOdd(old, row)) return { ...row, held: false }
      // Only its price is odd. What the model takes is the new list's word.
      return {
        ...old,
        ...(row.pictures === undefined ? {} : { pictures: row.pictures }),
        held: true,
      }
    }),
  }
}

// No name holds a line break (parse.ts), so two models never share a key.
const keyOf = (row: PriceRow): string => `${row.provider}\n${row.model}`

/** Whether a price moved so far that Score doesn't believe it at once. */
export function isOdd(old: PriceRow, next: PriceRow): boolean {
  return (
    movedTooFar(old.inputUsd, next.inputUsd) ||
    movedTooFar(old.outputUsd, next.outputUsd) ||
    movedTooFar(old.cacheReadUsd, next.cacheReadUsd) ||
    movedTooFar(old.cacheWriteUsd, next.cacheWriteUsd)
  )
}

// Exactly 10 times is accepted, and 0.57 x 10 is a hair under 5.7 in floating point.
const LIMIT = 10 * (1 + 1e-9)

function movedTooFar(old: number | null, next: number | null): boolean {
  // From free to paid has no ratio. Holding it would book every later call at $0.
  if (old === null || next === null || old === 0) return false
  return next > old * LIMIT || next * LIMIT < old
}
