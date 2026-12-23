import { z } from 'zod'
import { ModelNameSchema } from './model-providers.ts'

// What models cost (RT-runtime.md 6; contract section 23). USD per million tokens throughout.

const Usd = z.number().min(0).max(100_000)

export const PriceStatusSchema = z.object({
  updateDaily: z.boolean(),
  source: z.string(),
  /** Null until a price list is held. */
  fetchedAt: z.iso.datetime().nullable(),
  stale: z.boolean(),
  /** Prices kept at their old value because the new one was odd. */
  held: z.int().nonnegative(),
  lastProblem: z.string().nullable(),
})
export type PriceStatus = z.infer<typeof PriceStatusSchema>
export const PutPriceSettingsSchema = z.strictObject({ updateDaily: z.boolean() })
export type PutPriceSettings = z.infer<typeof PutPriceSettingsSchema>
/** A person's own price for a model of a provider with `pricing: 'person'`. Null: not known, so a run that uses it has no cost. */
export const PersonPriceRequestSchema = z.strictObject({
  model: ModelNameSchema,
  inputUsd: Usd,
  outputUsd: Usd,
  cacheReadUsd: Usd.nullable(),
  cacheWriteUsd: Usd.nullable(),
})
export type PersonPriceRequest = z.infer<typeof PersonPriceRequestSchema>
/** `pictures`: whether the model takes them, in the person's word. Left out: what they said before stays. */
export const PutPersonPriceRequestSchema = PersonPriceRequestSchema.extend({
  pictures: z.boolean().optional(),
})
export type PutPersonPriceRequest = z.infer<typeof PutPersonPriceRequestSchema>
/** The prices in use that a person entered for one provider: the newest of each model, as it was sent. */
export const PersonPricesResponseSchema = z.object({
  items: z.array(PersonPriceRequestSchema),
  /** The models of `items` that take pictures, by the person's word. */
  pictures: z.array(ModelNameSchema).optional(),
})
export type PersonPricesResponse = z.infer<typeof PersonPricesResponseSchema>
