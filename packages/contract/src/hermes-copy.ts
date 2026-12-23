import { z } from 'zod'
import { EngineBlockerSchema, HermesCommandSchema } from './engine-change.ts'
import { ModelChoiceSchema } from './model-providers.ts'
import { AgentIdSchema } from './types.ts'

// A Hermes agent goes on as a Score or Codex agent (RT.R7; contract section 26). Its texts, notes, skills, jobs and tasks are
// read from Hermes and written into Score; nothing is ever written to Hermes. A copy never carries a right.
// Every string that comes from Hermes has had its keys taken out, whatever it is there.

const Digest = z.string().regex(/^[a-f0-9]{64}$/)

export const HermesCopyTargetSchema = z.enum(['score', 'codex'])
export type HermesCopyTarget = z.infer<typeof HermesCopyTargetSchema>

export const CopyPartSchema = z.enum([
  'role',
  'persona',
  'instructions',
  'model',
  'notes',
  'skills',
  'jobs',
  'tasks',
  'approvals',
  'tools',
  'channels',
  'sessions',
])
export type CopyPart = z.infer<typeof CopyPartSchema>
/** The texts of Score that a second move may keep. */
export const CopyTextSchema = CopyPartSchema.extract(['role', 'persona', 'instructions'])
export type CopyText = z.infer<typeof CopyTextSchema>

export const CopyItemSchema = z
  .object({
    id: z.string().min(1),
    label: z.string(),
    /** Whole, without its keys; null for something that has none. */
    text: z.string().nullable(),
    bytes: z.int().nonnegative(),
    result: z.enum(['copied', 'changed', 'left']),
    /** Never null for `changed` and `left`: nothing is lost without a word. */
    why: z.string().min(1).nullable(),
  })
  .refine((item) => item.result === 'copied' || item.why !== null, { path: ['why'] })
export type CopyItem = z.infer<typeof CopyItemSchema>

/**
 * `hermes_job`: still on in Hermes. `hermes_task`: running there. `hermes_ready`: a task that Hermes can start at any time.
 * `hermes_part`: couldn't be read, or doesn't fit; `id` is the part.
 */
export const CopyBlockerSchema = z.object({
  kind: z.enum([
    ...EngineBlockerSchema.shape.kind.options,
    'hermes_job',
    'hermes_task',
    'hermes_ready',
    'hermes_part',
  ]),
  id: z.string(),
  label: z.string(),
  /** Where a person can end it, as in section 24. Missing or null: no page of Score shows it. */
  target: EngineBlockerSchema.shape.target.optional(),
})
export type CopyBlocker = z.infer<typeof CopyBlockerSchema>

/** `part`: "Show all" of this one, with its texts whole whatever their size. The digest is the same with and without it. */
export const HermesCopyQuerySchema = z.strictObject({
  to: HermesCopyTargetSchema,
  part: CopyPartSchema.optional(),
})

export const HermesCopyPreviewSchema = z.object({
  agentId: AgentIdSchema,
  to: HermesCopyTargetSchema,
  /** Of everything read. The move sends it back. */
  digest: Digest,
  parts: z.array(
    z.object({
      part: CopyPartSchema,
      items: z.array(CopyItemSchema),
      /** Why the part couldn't be read; null when it was. Never an empty list alone: that means there is nothing. */
      failed: z.string().min(1).nullable(),
    }),
  ),
  /** The move is refused while there is one. */
  blockers: z.array(CopyBlockerSchema),
  /** What the person does in Hermes. */
  first: z.array(HermesCommandSchema),
  model: z.object({
    suggested: ModelChoiceSchema.nullable(),
    /** How the agent's provider is signed in there; `other` also when that isn't known. */
    signIn: z.enum(['key', 'chatgpt', 'other']),
  }),
  /** On a second move: the texts changed in Score since the first one, which `keep` leaves as they are. */
  changedInScore: z.array(z.object({ part: CopyTextSchema, text: z.string() })),
})
export type HermesCopyPreview = z.infer<typeof HermesCopyPreviewSchema>

/** The ids of the items that are ticked. */
const Ticked = z.array(z.string().min(1).max(256)).max(1000)
export const HermesCopyRequestSchema = z.strictObject({
  digest: Digest,
  to: HermesCopyTargetSchema,
  /** Needed for `score`; for `codex` null. */
  model: ModelChoiceSchema.nullable(),
  notes: Ticked,
  skills: Ticked,
  jobs: Ticked,
  tasks: Ticked,
  keep: z.array(CopyTextSchema).max(3),
  /** The security password, needed for `codex`. */
  password: z.string().min(1).max(1024).optional(),
})
export type HermesCopyRequest = z.infer<typeof HermesCopyRequestSchema>

/** An agent that isn't in Score's team any more, and whose Hermes profile was never touched. */
export const LeftInHermesSchema = z.object({
  agentId: AgentIdSchema,
  name: z.string(),
  leftAt: z.iso.datetime(),
})
export type LeftInHermes = z.infer<typeof LeftInHermesSchema>

/** `GET /api/settings/hermes-left`: what still ties Score to Hermes. */
export const HermesLeftResponseSchema = z.object({
  onHermes: z.array(z.object({ agentId: AgentIdSchema, name: z.string() })),
  left: z.array(LeftInHermesSchema),
  /** The newest move that wasn't taken back, and when the waiting time after it ends; null before the first one. */
  lastMove: z
    .object({ agentId: AgentIdSchema, at: z.iso.datetime(), waitUntil: z.iso.datetime() })
    .nullable(),
  /** Jobs that are on in Hermes and, as their copy, in Score: each would run twice. */
  onTwice: z.array(z.object({ agentId: AgentIdSchema, jobId: z.string(), title: z.string() })),
  /** Agents whose jobs in Hermes couldn't be read, so `onTwice` says nothing about them. */
  unreadable: z.array(AgentIdSchema),
})
export type HermesLeftResponse = z.infer<typeof HermesLeftResponseSchema>
