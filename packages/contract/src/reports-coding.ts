import { z } from 'zod'
import { CodingRuntimeSchema } from './coding.ts'
import { AgentIdSchema } from './types.ts'

// §9 Reports, the part of coding agents (RT.U1-36): their tokens times the API price of the model. A gauge: the person pays a
// plan, so none of it is ever in `spendUsd`.

const Usd = z.number().nonnegative()
/** Beside an amount at API prices: the cached share or its price isn't known, so it may be less. */
const atMost = z.literal(true).optional()

export const ApiPriceSchema = z.object({
  /** Null: nothing of it has a price, which is never 0. */
  usd: Usd.nullable(),
  atMost,
})
export type ApiPriceView = z.infer<typeof ApiPriceSchema>

export const CodingAgentsReportSchema = ApiPriceSchema.extend({
  /** One for each agent and program with a run in the range, the largest amount first. `usd` above is their sum. */
  rows: z
    .array(
      ApiPriceSchema.extend({
        agentId: AgentIdSchema,
        runtime: CodingRuntimeSchema,
        runs: z.int().positive(),
        /** All of the input, the cached share included. */
        tokensIn: z.int().nonnegative(),
        /** As far as the program said it; null when it never did. */
        tokensCached: z.int().nonnegative().nullable(),
        tokensOut: z.int().nonnegative(),
        /** Runs that ended without a word on tokens, and runs still open. */
        noTokenRuns: z.int().positive().optional(),
        openRuns: z.int().positive().optional(),
      }),
    )
    .min(1),
  /** Runs with tokens and no price: the model isn't in the price list, or (`model: null`) nothing says which one it was. */
  noPrice: z
    .array(z.object({ model: z.string().min(1).nullable(), runs: z.int().positive() }))
    .min(1)
    .optional(),
})
export type CodingAgentsReport = z.infer<typeof CodingAgentsReportSchema>

/** A day of the trend. */
export const codingDay = { codingUsd: Usd.optional(), codingAtMost: atMost }
