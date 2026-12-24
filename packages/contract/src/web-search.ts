import { z } from 'zod'
import { ModelNameSchema, ModelProviderIdSchema } from './model-providers.ts'

// Web search for Score's own agents (RT.R3-13; contract section 24).

/** `auto`: on with the one connection that can search, off with none or several. */
export const WebSearchChoiceSchema = z.discriminatedUnion('use', [
  z.strictObject({ use: z.literal('auto') }),
  z.strictObject({ use: z.literal('off') }),
  /** Null: the cheapest model of that connection. */
  z.strictObject({
    use: z.literal('on'),
    providerId: ModelProviderIdSchema,
    model: ModelNameSchema.nullable(),
  }),
])
export type WebSearchChoice = z.infer<typeof WebSearchChoiceSchema>

export const WebSearchConnectionSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** What a search costs there, as a sentence. */
  cost: z.string(),
})
export type WebSearchConnection = z.infer<typeof WebSearchConnectionSchema>

export const WebSearchSettingSchema = z.object({
  choice: WebSearchChoiceSchema,
  /** The connection that is used now; null: web search is off. */
  now: WebSearchConnectionSchema.nullable(),
  /** The model a search would use now; null: off, or nobody can say yet. */
  model: z.string().nullable(),
  /** Those with a key whose kind can search. */
  connections: z.array(WebSearchConnectionSchema),
})
export type WebSearchSetting = z.infer<typeof WebSearchSettingSchema>
