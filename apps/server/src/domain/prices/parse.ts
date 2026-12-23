import { ModelNameSchema } from '@score/contract'
import { z } from 'zod'

/** USD per million tokens. A price that is null is not known, which is never the same as 0. */
export interface PriceRow {
  provider: string
  model: string
  inputUsd: number
  outputUsd: number
  cacheReadUsd: number | null
  cacheWriteUsd: number | null
  /** Input above this many tokens has another price, which Score doesn't keep: the cost of such a call is unknown. */
  tierAboveTokens: number | null
  contextTokens: number | null
  /** Whether it takes pictures. Left out: not known, and nobody counts that as a yes. */
  pictures?: boolean
}
export type ParsedPriceList =
  { ok: true; rows: PriceRow[]; skipped: number } | { ok: false; reason: string }

export const UNREADABLE_LIST = "The price list has values Score can't read."

// (unverified) Every field name of models.dev in this file is written from memory: no list could be downloaded yet.
const ListSchema = z.record(z.string(), z.object({ models: z.record(z.string(), z.unknown()) }))
// `+ 0` makes -0 a plain 0.
const Usd = z
  .number()
  .min(0)
  .max(100_000)
  .transform((usd) => usd + 0)
const Tokens = z.int().positive()
const CostSchema = z.looseObject({
  input: Usd,
  output: Usd,
  cache_read: Usd.nullish(),
  cache_write: Usd.nullish(),
  tiers: z.array(z.object({ tier: z.object({ size: Tokens }) })).nullish(),
})
const LimitSchema = z.object({ limit: z.object({ context: Tokens }) })
const KindsSchema = z.object({ modalities: z.object({ input: z.array(z.string()) }) })
const TIER_FIELD = /^context_over_/
const TIER_NAME = /^context_over_(\d{1,9})(k?)$/

/**
 * A models.dev list as rows. A model without a cost, with a price that can't be right, or with one for reasoning that isn't
 * its output price (Score doesn't keep that, so a cost worked out would be wrong) is left out and counted. When
 * more than 5% of the models with a cost are left out for their values, the format has changed and nothing of it is used.
 */
export function parsePriceList(text: string): ParsedPriceList {
  const list = ListSchema.safeParse(json(text))
  if (!list.success) return { ok: false, reason: UNREADABLE_LIST }
  const rows: PriceRow[] = []
  let withoutCost = 0
  let bad = 0
  for (const [provider, { models }] of Object.entries(list.data))
    for (const [model, entry] of Object.entries(models)) {
      const cost = isObject(entry) ? entry.cost : entry
      if (isObject(entry) && (cost === undefined || cost === null || pricesReasoning(cost))) {
        withoutCost++
        continue
      }
      const row = rowOf(provider, model, cost, entry)
      if (row) rows.push(row)
      else bad++
    }
  if (rows.length === 0 || bad * 20 > rows.length + bad)
    return { ok: false, reason: UNREADABLE_LIST }
  return { ok: true, rows, skipped: withoutCost + bad }
}

/** (unverified) `reasoning` is the price of thinking tokens, which `CostSchema` lets through unread. */
function pricesReasoning(cost: unknown): boolean {
  if (!isObject(cost)) return false
  const { reasoning, output } = cost
  return reasoning !== undefined && reasoning !== null && reasoning !== output
}

function rowOf(provider: string, model: string, value: unknown, entry: unknown): PriceRow | null {
  // The names go into SQLite and back: half a surrogate pair or a NUL would come back as another name.
  if (!ModelNameSchema.safeParse(provider).success || !ModelNameSchema.safeParse(model).success)
    return null
  const cost = CostSchema.safeParse(value)
  if (!cost.success) return null
  const limits = (cost.data.tiers ?? []).map(({ tier }) => tier.size)
  for (const [field, tier] of Object.entries(cost.data)) {
    if (!TIER_FIELD.test(field) || tier === null || tier === undefined) continue
    const name = TIER_NAME.exec(field)
    const limit = name ? Number(name[1]) * (name[2] ? 1000 : 1) : 0
    // Another price applies somewhere, and Score can't tell where.
    if (limit === 0) return null
    limits.push(limit)
  }
  const window = LimitSchema.safeParse(entry)
  const kinds = KindsSchema.safeParse(entry)
  return {
    provider,
    model,
    inputUsd: cost.data.input,
    outputUsd: cost.data.output,
    cacheReadUsd: cost.data.cache_read ?? null,
    cacheWriteUsd: cost.data.cache_write ?? null,
    tierAboveTokens: limits.length > 0 ? Math.min(...limits) : null,
    contextTokens: window.success ? window.data.limit.context : null,
    ...(kinds.success ? { pictures: kinds.data.modalities.input.includes('image') } : {}),
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
