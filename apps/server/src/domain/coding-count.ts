/** What one model used in a run (RT.U1-36). */
export interface TokenCount {
  /** Null: the program didn't say. */
  model: string | null
  /** All of it, with what was read from and written to the cache. */
  input: number
  /** Null, both: the program didn't say. */
  cached: number | null
  cacheWrite: number | null
  output: number
}

const whole = (value: number): number =>
  Number.isFinite(value) ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(value))) : 0

/** Counts that fit each other: the cached and the written share are never more than the input. */
export function fitting(count: TokenCount): TokenCount {
  const input = whole(count.input)
  const cached = count.cached === null ? null : Math.min(input, whole(count.cached))
  return {
    ...{ model: count.model, input, cached, output: whole(count.output) },
    cacheWrite: cached === null ? null : Math.min(input - cached, whole(count.cacheWrite ?? 0)),
  }
}
