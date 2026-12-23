import { z } from 'zod'
import { CodingPermissionSchema, SwitchedCodingRuntimeSchema } from './coding.ts'
import { ModelChoiceSchema } from './model-providers.ts'
import { EngineSchema } from './run-kinds.ts'
import { AgentIdSchema } from './types.ts'

// Changing the engine of an agent (RT-runtime.md 2.3; contract section 24). From Hermes only by a copy (`hermes-copy.ts`), and
// to `hermes` only for an agent that was moved from there and can still go back.

/** The engines an agent can change between. An agent of a switched coding program (RT.CC-1) keeps its own. */
export const ChangeableEngineSchema = EngineSchema.exclude(SwitchedCodingRuntimeSchema.options)

const DigestSchema = z.string().regex(/^[0-9a-f]{64}$/)

/** What the new engine can't do, or what isn't finished. */
export const EngineBlockerSchema = z.object({
  kind: z.enum(['room', 'lead', 'schedule', 'workflow', 'task', 'run']),
  id: z.string(),
  label: z.string(),
  /** What `id` names, so where a person can end it; null when no page shows it. `direct`: the agent's own chat. */
  target: z.enum(['room', 'direct', 'run', 'workflow', 'schedule', 'task']).nullable(),
})
export type EngineBlocker = z.infer<typeof EngineBlockerSchema>

/** A command the person runs in Hermes, as text to copy: Score never runs it. */
export const HermesCommandSchema = z.object({ why: z.string().min(1), command: z.string().min(1) })
export type HermesCommand = z.infer<typeof HermesCommandSchema>

/** What the way back to Hermes means: before it as a preview, and after it as what was done. */
export const BackToHermesSchema = z.object({
  /** Turns since the move, which Hermes knows nothing of. */
  turns: z.int().nonnegative(),
  /** Texts changed in Score since the move: Hermes still has the old ones. */
  texts: z.array(z.enum(['role', 'persona', 'instructions'])),
  /** Names of the copied jobs that are on in Score, which going back turns off. */
  jobsOff: z.array(z.string()),
  /** Copied tasks that aren't done: the original shows in Hermes again, so each could be done twice. */
  openTasks: z.array(
    z.object({
      id: z.string(),
      /** As people see it: `T-12`. */
      key: z.string(),
      title: z.string(),
      /** Whose it is in Score now; null: nobody's. */
      agentId: AgentIdSchema.nullable(),
    }),
  ),
  /** They turn its jobs and its gateway in Hermes on again, and let go of its tasks there. */
  commands: z.array(HermesCommandSchema),
})
export type BackToHermes = z.infer<typeof BackToHermesSchema>

export const EngineChangePreviewSchema = z.object({
  from: ChangeableEngineSchema,
  to: ChangeableEngineSchema,
  /** The change is refused while there is one. */
  blockers: z.array(EngineBlockerSchema),
  /** The one text Codex would get, and its size; null when the change isn't to Codex. */
  instructions: z
    .object({
      text: z.string(),
      bytes: z.int().nonnegative(),
      limit: z.int().positive(),
      /** SHA-256 of `text`; the change sends it back. */
      digest: DigestSchema,
    })
    .nullable(),
  /** The access level the agent will have on Codex: the one it had there before, or the strictest. Null when not to Codex. */
  access: CodingPermissionSchema.nullable(),
  /** Only for the way back to Hermes. */
  back: BackToHermesSchema.optional(),
})
export type EngineChangePreview = z.infer<typeof EngineChangePreviewSchema>

export const PutEngineRequestSchema = z.strictObject({
  engine: ChangeableEngineSchema,
  /** Needed for `score`. */
  model: ModelChoiceSchema.optional(),
  confirm: z.literal(true),
  /** The security password, needed for `codex` and `hermes`: both run commands as the person's own account. */
  password: z.string().min(1).max(1024).optional(),
  /** `instructions.digest` of the preview the person saw, needed for `codex`: nothing else is given to it. */
  instructionsDigest: DigestSchema.optional(),
})
export type PutEngineRequest = z.infer<typeof PutEngineRequestSchema>

/** What `PUT` answers once the agent has changed, and the answer to a move from Hermes. */
export const EngineChangedSchema = z.object({
  engine: ChangeableEngineSchema,
  /** What went back to its strict start, so that a change never gives an agent more rights. Empty: nothing had to. */
  reset: z.array(z.enum(['network', 'sandbox', 'grants', 'mcp_servers', 'access'])),
  /** Its screen and browser were turned off too. Beside `reset`, whose words an older page checks. */
  screenOff: z.literal(true).optional(),
  /** The engine whose value counts now, for each field the two sides had differently. The other value isn't kept. */
  taken: z.array(
    z.object({
      field: z.enum(['name', 'role', 'workspace', 'instructions']),
      from: ChangeableEngineSchema,
    }),
  ),
  /** Only after a move from Hermes whose folder Score doesn't work in: the new private one it made instead. */
  newFolder: z.string().min(1).optional(),
  /** Only after the way back to Hermes. */
  back: BackToHermesSchema.optional(),
})
export type EngineChanged = z.infer<typeof EngineChangedSchema>
