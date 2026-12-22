import { z } from 'zod'
import { EngineSchema } from './run-kinds.ts'
import { AgentIdSchema } from './types.ts'

// Model providers of Score's own agents (RT-runtime.md 5 and 12.2; contract section 23). No answer ever holds a key: a request
// carries one once, and afterwards only its last four characters are said.

/** `-origin` is kept free: SCORE_KEY_<ID>_ORIGIN names the address of an environment key. */
export const ModelProviderIdSchema = z
  .string()
  .regex(/^(?!.*-origin$)[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(32)
export const ModelProviderKindSchema = z.enum([
  'openai-compatible',
  'anthropic',
  'openai',
  'google',
])
export type ModelProviderKind = z.infer<typeof ModelProviderKindSchema>
/** Where its prices come from: the daily list, the person, nothing to pay, or not known. */
export const ModelPricingSchema = z.enum(['list', 'person', 'free', 'none'])
export type ModelPricing = z.infer<typeof ModelPricingSchema>
/** Why a key that exists is not used. */
export const ModelKeyProblemSchema = z.enum(['unreadable', 'env_no_origin', 'env_other_origin'])
export type ModelKeyProblem = z.infer<typeof ModelKeyProblemSchema>

const Label = z.string().min(1).max(80)
const BaseUrl = z.url().max(500)
const Password = z.string().min(1).max(1024)

export const ModelProviderSchema = z.object({
  id: ModelProviderIdSchema,
  kind: ModelProviderKindSchema,
  label: Label,
  baseUrl: BaseUrl,
  local: z.boolean(),
  pricing: ModelPricingSchema,
  key: z
    .object({ source: z.enum(['stored', 'environment']), last4: z.string().length(4) })
    .nullable(),
  /** Set only while `key` is null. */
  keyProblem: ModelKeyProblemSchema.nullable(),
  /** Agents whose model or fallback it is: it can't be removed while there are any. */
  inUseBy: z.array(AgentIdSchema),
})
export type ModelProvider = z.infer<typeof ModelProviderSchema>
export const ModelProvidersResponseSchema = z.object({ items: z.array(ModelProviderSchema) })
export type ModelProvidersResponse = z.infer<typeof ModelProvidersResponseSchema>

export const CreateModelProviderRequestSchema = z.strictObject({
  id: ModelProviderIdSchema,
  kind: ModelProviderKindSchema,
  label: Label,
  baseUrl: BaseUrl,
  local: z.boolean(),
  pricing: ModelPricingSchema,
})
export type CreateModelProviderRequest = z.infer<typeof CreateModelProviderRequestSchema>
export const PatchModelProviderRequestSchema = z
  .strictObject({
    label: Label.optional(),
    baseUrl: BaseUrl.optional(),
    local: z.boolean().optional(),
    pricing: ModelPricingSchema.optional(),
    /** Needed for a new address only: it decides where the key goes. */
    password: Password.optional(),
  })
  // The password alone changes nothing.
  .refine((body) =>
    Object.entries(body).some(([field, value]) => field !== 'password' && value !== undefined),
  )
export type PatchModelProviderRequest = z.infer<typeof PatchModelProviderRequestSchema>

/** An agent that could read a stored key, because it runs commands as the person's own account. */
export const KeyReaderSchema = z.object({
  agentId: AgentIdSchema,
  name: z.string(),
  engine: EngineSchema,
})
export type KeyReader = z.infer<typeof KeyReaderSchema>
export const KeyReadersResponseSchema = z.object({ items: z.array(KeyReaderSchema) })
export type KeyReadersResponse = z.infer<typeof KeyReadersResponseSchema>

/** The only schema of this file with a whole key, and it is a request. */
export const PutModelKeyRequestSchema = z.strictObject({
  key: z.string().min(16).max(512),
  password: Password,
  /** Must equal the readers of this moment, else 409 `readers_changed` with the new list. */
  acceptReaders: z.array(AgentIdSchema).max(500),
})
export type PutModelKeyRequest = z.infer<typeof PutModelKeyRequestSchema>
export const DeleteModelKeyRequestSchema = z.strictObject({ password: Password })
export type DeleteModelKeyRequest = z.infer<typeof DeleteModelKeyRequestSchema>

/** One line of whole characters: no control character or line break, no half of a surrogate pair. */
export const ModelNameSchema = z
  .string()
  .max(200)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+$/u)
export const ProviderModelSchema = z.object({
  model: ModelNameSchema,
  label: z.string(),
  contextTokens: z.int().positive().nullable(),
})
export type ProviderModel = z.infer<typeof ProviderModelSchema>
export const ProviderModelsResponseSchema = z.object({
  items: z.array(ProviderModelSchema).max(2000),
})
export type ProviderModelsResponse = z.infer<typeof ProviderModelsResponseSchema>

export const ModelChoiceSchema = z.strictObject({
  providerId: ModelProviderIdSchema,
  model: ModelNameSchema,
})
export type ModelChoice = z.infer<typeof ModelChoiceSchema>
