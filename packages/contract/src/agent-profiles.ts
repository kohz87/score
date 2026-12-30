import { z } from 'zod'
import { EffortWordSchema } from './coding.ts'
import { ModelChoiceSchema } from './model-providers.ts'
import { ProfileNameSchema } from './profiles.ts'
import { SandboxKindSchema } from './sandbox.ts'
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
  sandbox: SandboxKindSchema,
  network: z.boolean(),
  /** Null: no shell and no file tools. */
  workspace: z.string().nullable(),
  /** "Screen and browser": the agent may use a browser on a screen of its own. */
  screen: z.boolean(),
  /** "Linux desktop" (decision 263), instead of the browser: at most one of the two is on. */
  desktop: z.boolean().default(false),
  /** "Web search": the agent may search the web while a connection for that is chosen in Settings. */
  webSearch: z.boolean(),
})
export type AgentProfile = z.infer<typeof AgentProfileSchema>

export const ScoreAgentCreateSchema = z.strictObject({
  id: ProfileNameSchema,
  name: Name,
  role: Role.default(''),
  style: AgentStyleSchema,
  model: ModelChoiceSchema,
  effort: EffortWordSchema.optional(),
  /** Left out: a new folder of its own. A path: that folder. Null: none, so no shell and no file tools. */
  workspace: z.string().min(1).max(4096).nullable().optional(),
})
/** The new agent, and why its own folder couldn't be made when it couldn't. */
export const NewScoreAgentSchema = AgentProfileSchema.extend({
  folderProblem: z.string().nullable().default(null),
})
export type ScoreAgentCreate = z.infer<typeof ScoreAgentCreateSchema>

export const PatchAgentProfileRequestSchema = z
  .strictObject({
    name: Name.optional(),
    role: Role.optional(),
    model: ModelChoiceSchema.optional(),
    effort: EffortWordSchema.nullable().optional(),
    fallbacks: Fallbacks.optional(),
    sandbox: SandboxKindSchema.optional(),
    network: z.boolean().optional(),
    workspace: z.string().min(1).max(4096).nullable().optional(),
    /** Needs no password: nothing is opened without a card. */
    screen: z.boolean().optional(),
    /** The same. Turning one on turns the other off; `422` while it can't start here. */
    desktop: z.boolean().optional(),
    webSearch: z.boolean().optional(),
    /** The security password: for the two settings that let commands reach more, and for another folder of a `local` agent. */
    password: z.string().min(1).max(1024).optional(),
  })
  // The password alone changes nothing.
  .refine((changes) =>
    Object.entries(changes).some(([field, value]) => field !== 'password' && value !== undefined),
  )
  .refine(
    (changes) =>
      (changes.sandbox !== 'local' && changes.network !== true) || changes.password !== undefined,
    { path: ['password'] },
  )
  .refine((changes) => !(changes.screen && changes.desktop), { path: ['desktop'] })
export type PatchAgentProfileRequest = z.infer<typeof PatchAgentProfileRequestSchema>
/** "Make a folder". The security password is needed when the agent's sandbox is `local`. */
export const MakeAgentFolderRequestSchema = z.strictObject({
  password: z.string().min(1).max(1024).optional(),
})

/** `baseRevision` is the one the text was read at; a newer one answers 409 and changes nothing. */
export const PutProfileTextRequestSchema = z.strictObject({
  text: z
    .string()
    .refine((text) => new TextEncoder().encode(text).length <= PROFILE_TEXT_MAX_BYTES),
  baseRevision: z.int().nonnegative(),
})
export type PutProfileTextRequest = z.infer<typeof PutProfileTextRequestSchema>
