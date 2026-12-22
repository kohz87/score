import { z } from 'zod'
import { ModelChoiceSchema } from './model-providers.ts'

// Changing an agent between Codex and Score (RT-runtime.md 2.3; contract section 24).

const ChangeableEngineSchema = z.enum(['score', 'codex'])

export const EngineChangePreviewSchema = z.object({
  from: ChangeableEngineSchema,
  to: ChangeableEngineSchema,
  /** What the new engine can't do, or what isn't finished. The change is refused while there is one. */
  blockers: z.array(
    z.object({
      kind: z.enum(['room', 'lead', 'schedule', 'workflow', 'run']),
      id: z.string(),
      label: z.string(),
    }),
  ),
  /** The one text Codex would get, and its size; null when the change isn't to Codex. */
  instructions: z
    .object({ text: z.string(), bytes: z.int().nonnegative(), limit: z.int().positive() })
    .nullable(),
})
export type EngineChangePreview = z.infer<typeof EngineChangePreviewSchema>

export const PutEngineRequestSchema = z.strictObject({
  engine: ChangeableEngineSchema,
  /** Needed for `score`. */
  model: ModelChoiceSchema.optional(),
  confirm: z.literal(true),
  /** The security password, needed for `codex`: it runs commands as the person's own account. */
  password: z.string().min(1).max(1024).optional(),
})
export type PutEngineRequest = z.infer<typeof PutEngineRequestSchema>
