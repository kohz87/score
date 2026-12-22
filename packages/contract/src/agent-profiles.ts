import { z } from 'zod'
import { EffortWordSchema } from './coding.ts'
import { ModelChoiceSchema } from './model-providers.ts'
import { ProfileNameSchema } from './profiles.ts'
import { AgentIdSchema, AgentStyleSchema } from './types.ts'

// The profile of a Score agent (RT-runtime.md 9; contract section 23). Codex and Hermes agents keep their own routes.

/** Bytes of UTF-8. Above the first the screen warns, above the second the text is refused. */
export const PROFILE_TEXT_WARN_BYTES = 32_768
export const PROFILE_TEXT_MAX_BYTES = 262_144

export const ProfileSectionSchema = z.enum(['persona', 'instructions'])
export type ProfileSection = z.infer<typeof ProfileSectionSchema>
/** Revision 0: never saved. */
export const ProfileTextSchema = z.object({ text: z.string(), revision: z.int().nonnegative() })
export type ProfileText = z.infer<typeof ProfileTextSchema>

const Name = z.string().min(1).max(100)
const Role = z.string().max(200)
const Fallbacks = z.array(ModelChoiceSchema).max(3)

export const AgentProfileSchema = z.object({
  id: AgentIdSchema,
  name: z.string(),
  role: z.string(),
  persona: ProfileTextSchema,
  instructions: ProfileTextSchema,
  model: ModelChoiceSchema,
  /** Null: the model's own default. */
  effort: EffortWordSchema.nullable(),
  fallbacks: Fallbacks,
  // Read-only until the agent has tools (RT.R3).
  sandbox: z.enum(['docker', 'local']),
  network: z.boolean(),
  workspace: z.string().nullable(),
})
export type AgentProfile = z.infer<typeof AgentProfileSchema>

export const ScoreAgentCreateSchema = z.strictObject({
  id: ProfileNameSchema,
  name: Name,
  role: Role.default(''),
  style: AgentStyleSchema,
  model: ModelChoiceSchema,
  effort: EffortWordSchema.optional(),
})
export type ScoreAgentCreate = z.infer<typeof ScoreAgentCreateSchema>

export const PatchAgentProfileRequestSchema = z
  .strictObject({
    name: Name.optional(),
    role: Role.optional(),
    model: ModelChoiceSchema.optional(),
    effort: EffortWordSchema.nullable().optional(),
    fallbacks: Fallbacks.optional(),
  })
  .refine((changes) => Object.values(changes).some((value) => value !== undefined))
export type PatchAgentProfileRequest = z.infer<typeof PatchAgentProfileRequestSchema>

/** `baseRevision` is the one the text was read at; a newer one answers 409 and changes nothing. */
export const PutProfileTextRequestSchema = z.strictObject({
  text: z
    .string()
    .refine((text) => new TextEncoder().encode(text).length <= PROFILE_TEXT_MAX_BYTES),
  baseRevision: z.int().nonnegative(),
})
export type PutProfileTextRequest = z.infer<typeof PutProfileTextRequestSchema>
