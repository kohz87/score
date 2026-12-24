import type { TokenCount } from '../../domain/coding-count.ts'

const count = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

/**
 * The tokens of an Antigravity session so far (RT.U1-36). Its events don't name the model. No capture has a cached share above 0 yet;
 * where the total is larger than input and output by just that share, it wasn't in the input.
 */
export function antigravityCounts(usage: {
  input_tokens?: number | undefined
  output_tokens?: number | undefined
  cache_read_tokens?: unknown
  total_tokens?: unknown
}): { counts?: TokenCount[]; ofSession?: true } {
  const { input_tokens: input, output_tokens: output } = usage
  if (input === undefined || output === undefined) return {}
  const cached = count(usage.cache_read_tokens)
  const apart = cached !== null && count(usage.total_tokens) === input + output + cached
  return {
    ofSession: true,
    counts: [
      {
        ...{ model: null, input: input + (apart ? cached : 0), cached },
        ...{ cacheWrite: cached === null ? null : 0, output },
      },
    ],
  }
}
