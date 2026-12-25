import { z } from 'zod'
import { ModelNameSchema, ModelProviderIdSchema } from './model-providers.ts'

// Web search for Score's own agents (RT.R3-13, RT.R3-14, RT.R3-30; contract section 24).

/**
 * Search services of the person's own. Tavily and SearXNG are asked directly: no model reads the pages in between. `chatgpt`
 * is Codex on this computer, signed in with ChatGPT: it searches on the person's plan and sums up what it found.
 */
export const WebSearchServiceIdSchema = z.enum(['tavily', 'searxng', 'chatgpt'])
export type WebSearchServiceId = z.infer<typeof WebSearchServiceIdSchema>

/** `auto`: on with the one connection that can search, off with none or several. A service is never chosen by it. */
export const WebSearchChoiceSchema = z.discriminatedUnion('use', [
  z.strictObject({ use: z.literal('auto') }),
  z.strictObject({ use: z.literal('off') }),
  /** Null: the cheapest model of that connection. */
  z.strictObject({
    use: z.literal('on'),
    providerId: ModelProviderIdSchema,
    model: ModelNameSchema.nullable(),
  }),
  z.strictObject({ use: z.literal('service'), service: WebSearchServiceIdSchema }),
])
export type WebSearchChoice = z.infer<typeof WebSearchChoiceSchema>

export const WebSearchConnectionSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** What a search costs there, as a sentence. */
  cost: z.string(),
})
export type WebSearchConnection = z.infer<typeof WebSearchConnectionSchema>

/** Whether Codex can search now: installed, new enough, one Score can hold to searching, and signed in with ChatGPT. */
export const ChatgptSearchStateSchema = z.enum([
  'ready',
  'not_installed',
  'too_old',
  /** Score can't switch off everything else in this version, or can't start it itself. */
  'cant_limit',
  'signed_out',
  /** With a key or an access of another kind: then a search could cost money. */
  'other_sign_in',
  /** It gave no answer that Score knows. */
  'unknown',
])
export type ChatgptSearchState = z.infer<typeof ChatgptSearchStateSchema>

/** What a search service has of the person. No answer holds the key itself. */
export const WebSearchServicesSchema = z.object({
  tavily: z.object({
    label: z.string(),
    cost: z.string(),
    /** Null: no key, or one that can't be opened any more (`keyLost`). */
    last4: z.string().length(4).nullable(),
    keyLost: z.boolean(),
  }),
  searxng: z.object({
    label: z.string(),
    cost: z.string(),
    address: z.string().nullable(),
    local: z.boolean(),
  }),
  chatgpt: z.object({ label: z.string(), cost: z.string(), state: ChatgptSearchStateSchema }),
})
export type WebSearchServices = z.infer<typeof WebSearchServicesSchema>

export const WebSearchSettingSchema = z.object({
  choice: WebSearchChoiceSchema,
  /** What is used now, a connection or a service; null: web search is off. */
  now: WebSearchConnectionSchema.nullable(),
  /** The model a search would use now; null: off, a service, or nobody can say yet. */
  model: z.string().nullable(),
  /** Those with a key whose kind can search. */
  connections: z.array(WebSearchConnectionSchema),
  services: WebSearchServicesSchema,
})
export type WebSearchSetting = z.infer<typeof WebSearchSettingSchema>

/** `local`: it runs on this computer or in the person's own network; only then may the address begin with http. */
export const PutSearxngRequestSchema = z.strictObject({
  address: z.url().max(500),
  local: z.boolean(),
})
export type PutSearxngRequest = z.infer<typeof PutSearxngRequestSchema>

/** How the saved SearXNG answered one search. `json_off`: it refuses JSON, which its settings have to allow. */
export const SearxngTestSchema = z.object({
  result: z.enum([
    'works',
    'no_answer',
    'json_off',
    'not_searxng',
    'moved',
    'sign_in',
    'busy',
    'trouble',
  ]),
})
export type SearxngTest = z.infer<typeof SearxngTestSchema>
