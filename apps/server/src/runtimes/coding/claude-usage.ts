import { z } from 'zod'
import type { TokenCount } from '../../domain/coding-count.ts'

const Count = z.number().finite().nonnegative()
const ModelUsage = z.record(
  z.string().min(1).max(200),
  z.object({
    ...{ inputTokens: Count, outputTokens: Count },
    ...{ cacheReadInputTokens: Count, cacheCreationInputTokens: Count },
    canonicalModel: z.string().min(1).max(200).optional(),
  }),
)
/** More models than one turn uses. */
const MAX_MODELS = 20

/**
 * The tokens Claude Code says at the end of a turn (RT.U1-36). `modelUsage` has them for each model, those of sub-agents
 * included, as totals of the session so far. `usage` is of this turn, without its sub-agents (the capture
 * claude-subagent.jsonl); it counts when `modelUsage` is missing, for the model the turn began with.
 */
export function claudeCounts(result: {
  modelUsage?: unknown
  usage?:
    | {
        input_tokens?: number | undefined
        output_tokens?: number | undefined
        cache_creation_input_tokens?: number | undefined
        cache_read_input_tokens?: number | undefined
      }
    | undefined
}): { counts?: TokenCount[]; ofSession?: true } {
  const models = ModelUsage.safeParse(result.modelUsage)
  const each = models.success ? Object.entries(models.data) : []
  if (each.length > 0 && each.length <= MAX_MODELS) {
    const named = Map.groupBy(each, ([key, { canonicalModel }]) => canonicalModel ?? key)
    const counts = [...named].map(([model, mine]): TokenCount => {
      const sum = (of: (one: (typeof mine)[number][1]) => number) =>
        mine.reduce((total, [, one]) => total + of(one), 0)
      const cached = sum((one) => one.cacheReadInputTokens)
      const cacheWrite = sum((one) => one.cacheCreationInputTokens)
      const input = sum((one) => one.inputTokens) + cached + cacheWrite
      return { model, input, cached, cacheWrite, output: sum((one) => one.outputTokens) }
    })
    return { counts, ofSession: true }
  }
  const { usage } = result
  if (usage?.input_tokens === undefined || usage.output_tokens === undefined) return {}
  const read = usage.cache_read_input_tokens
  const written = usage.cache_creation_input_tokens
  const told = read !== undefined || written !== undefined
  return {
    counts: [
      {
        ...{ model: null, input: usage.input_tokens + (read ?? 0) + (written ?? 0) },
        ...{ cached: told ? (read ?? 0) : null, cacheWrite: told ? (written ?? 0) : null },
        output: usage.output_tokens,
      },
    ],
  }
}
