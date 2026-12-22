import { z } from 'zod'
import { ModelChoiceSchema } from './model-providers.ts'
import { EngineSchema } from './run-kinds.ts'

// Changing the engine of an agent (RT-runtime.md 2.3; contract section 24). From Hermes only by a copy (`hermes-copy.ts`), and
// to `hermes` only for an agent that was moved from there and can still go back.

/** What the new engine can't do, or what isn't finished. */
export const EngineBlockerSchema = z.object({
  kind: z.enum(['room', 'lead', 'schedule', 'workflow', 'run']),
  id: z.string(),
  label: z.string(),
})
export type EngineBlocker = z.infer<typeof EngineBlockerSchema>

export const EngineChangePreviewSchema = z.object({
  from: EngineSchema,
  to: EngineSchema,
  /** The change is refused while there is one. */
  blockers: z.array(EngineBlockerSchema),
  /** The one text Codex would get, and its size; null when the change isn't to Codex. */
  instructions: z
    .object({ text: z.string(), bytes: z.int().nonnegative(), limit: z.int().positive() })
    .nullable(),
})
export type EngineChangePreview = z.infer<typeof EngineChangePreviewSchema>

export const PutEngineRequestSchema = z.strictObject({
  engine: EngineSchema,
  /** Needed for `score`. */
  model: ModelChoiceSchema.optional(),
  confirm: z.literal(true),
  /** The security password, needed for `codex`: it runs commands as the person's own account. */
  password: z.string().min(1).max(1024).optional(),
})
export type PutEngineRequest = z.infer<typeof PutEngineRequestSchema>

/** A command the person runs in Hermes, as text to copy: Score never runs it. */
export const HermesCommandSchema = z.object({ why: z.string().min(1), command: z.string().min(1) })
export type HermesCommand = z.infer<typeof HermesCommandSchema>

/** What `PUT` answers once the agent has changed, and the answer to a move from Hermes. */
export const EngineChangedSchema = z.object({
  engine: EngineSchema,
  /** What went back to its strict start, so that a change never gives an agent more rights. Empty: nothing had to. */
  reset: z.array(z.enum(['network', 'sandbox', 'grants', 'mcp_servers', 'access'])),
  /** The engine whose value counts now, for each field the two sides had differently. The other value isn't kept. */
  taken: z.array(
    z.object({
      field: z.enum(['name', 'role', 'workspace', 'instructions']),
      from: EngineSchema,
    }),
  ),
  /** Only after a move from Hermes whose folder Score doesn't work in: the new private one it made instead. */
  newFolder: z.string().min(1).optional(),
  /** Only after the way back to Hermes. */
  back: z
    .object({
      /** Turns since the move, which Hermes knows nothing of. */
      turns: z.int().nonnegative(),
      /** Texts changed in Score since the move: Hermes still has the old ones. */
      texts: z.array(z.enum(['role', 'persona', 'instructions'])),
      /** Names of the copied jobs that were turned off. */
      jobsOff: z.array(z.string()),
      commands: z.array(HermesCommandSchema),
    })
    .optional(),
})
export type EngineChanged = z.infer<typeof EngineChangedSchema>
