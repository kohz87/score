import { z } from 'zod'
import { OPENING_KINDS, TASK_BUTTONS, TaskNeedKindSchema, type TaskButton } from './task-needs.ts'
import { TaskWaitRuleSchema } from './task-start.ts'
import { AgentIdSchema } from './types.ts'

// What the app learns of a task that needs the person, and how it starts one (decisions 230 and 232). The promise of
// `phone-app.ts` holds here too: add fields, never take one away or change what it means.

const at = z.iso.datetime()
const id = z.string().min(1).max(256)
/** SHA-256 in hex, over canonical bytes (docs/APP-API.md). */
export const PhoneDigestSchema = z.string().regex(/^[a-f0-9]{64}$/)
/** ECDSA P-256 with SHA-256, as DER in base64url, by the key that needs the fingerprint. */
export const PhoneSignatureSchema = z.string().regex(/^[A-Za-z0-9_-]{80,100}$/)

export const AppTaskNeedSchema = z.object({
  kind: TaskNeedKindSchema,
  /** The state in two or three words. */
  words: z.string(),
  /** Why it stands here, in a sentence. */
  why: z.string(),
  /** With `question`: the answers its agent offers. */
  choices: z.array(z.string()),
  /** What the person can do about it, the first one first. */
  buttons: z.array(
    z.object({
      action: z.enum(Object.keys(TASK_BUTTONS) as [TaskButton, ...TaskButton[]]),
      label: z.string(),
    }),
  ),
})
export type AppTaskNeed = z.infer<typeof AppTaskNeedSchema>

/** Of a line in `GET /waiting` that is about a task: what stands on its card. `need` null: one of Hermes' that is blocked. */
export const AppWaitingTaskSchema = z.object({
  title: z.string(),
  said: z.string().nullable(),
  need: AppTaskNeedSchema.nullable(),
})

/** Work that waits for the person's Start, with all that its agent gets. The app shows every word of it, and signs exactly that. */
export const AppStartCardSchema = z.object({
  id,
  key: z.string(),
  title: z.string(),
  agentId: AgentIdSchema,
  agentName: z.string(),
  /** The room it works in; null: its own chat. */
  chatName: z.string().nullable(),
  changedAt: at,
  kind: TaskNeedKindSchema.extract(['start', 'late']),
  why: z.string(),
  /** It starts not before this time, once it is started. */
  at: at.nullable(),
  /** It was due then. */
  late: at.nullable(),
  rule: TaskWaitRuleSchema,
  /** The keys of the tasks it still waits for. */
  after: z.array(z.string()),
  /** The folders whose files brought words from outside. */
  folders: z.array(z.string()),
  parts: z.array(
    z.object({
      kind: z.enum(OPENING_KINDS),
      /** Whose words these are, as a line above them; null: the task's own, or Score's. */
      from: z.string().nullable(),
      lead: z.string(),
      text: z.string(),
      quoted: z.boolean(),
      /** It may hold words from outside, and the app says so. */
      outside: z.boolean(),
    }),
  ),
  digest: PhoneDigestSchema,
  /** Why Start isn't offered on the phone; null: it is. */
  onlyInScore: z.string().nullable(),
})
export type AppStartCard = z.infer<typeof AppStartCardSchema>

/** So many tasks one press can start: as many as one chain of work may have. */
export const APP_STARTS_MAX = 30
export const AppStartRequestSchema = z
  .object({
    /** What is ticked, in the order in which it was signed. The others stay as they are. */
    tasks: z
      .array(z.object({ id, digest: PhoneDigestSchema }).strict())
      .min(1)
      .max(APP_STARTS_MAX)
      .refine((all) => new Set(all.map((one) => one.id)).size === all.length, 'Name each once.'),
    /** Without the time or the tasks it waits for. It is signed too. */
    now: z.boolean(),
    signature: PhoneSignatureSchema,
  })
  .strict()
export type AppStartRequest = z.infer<typeof AppStartRequestSchema>
export const AppStartedSchema = z.object({
  /** One for each that was asked, in the same order. */
  tasks: z.array(
    z.object({
      id,
      /** `changed`: read it again; `moved_on`: it doesn't wait for a Start any more; `refused`: `message` says why. */
      state: z.enum(['started', 'changed', 'moved_on', 'refused']),
      /** A sentence for the person; null: it was started. */
      message: z.string().nullable(),
    }),
  ),
})
export type AppStarted = z.infer<typeof AppStartedSchema>

/** What the person can do with a task besides its Start: the web's own moves. `give`: to another agent, by `/edit`. */
export const APP_TASK_MOVES = [
  ...(['start', 'start_now', 'stop', 'unblock', 'complete', 'leave', 'answer'] as const),
  ...(['request_changes', 'give', 'reopen', 'restart', 'archive'] as const),
] as const
export type AppTaskMove = (typeof APP_TASK_MOVES)[number]
export const AppMoveSchema = z.object({
  action: z.enum(APP_TASK_MOVES),
  label: z.string(),
  /** What comes first. `finger`: it is read whole and signed (`POST /tasks/start`); `sure`: a question; null: nothing. */
  asks: z.enum(['words', 'agent', 'sure', 'finger']).nullable(),
})
export type AppMove = z.infer<typeof AppMoveSchema>

/** Of `GET /tasks/:taskId`; an older Score sends none of it. */
export const APP_TASK_FACTS = {
  /** What is possible now, the first one first. Anything else is refused. */
  moves: z.array(AppMoveSchema).optional(),
  /** What can be changed about it now: who does it, when it starts, whether the person looks first. */
  edits: z.array(z.enum(['who', 'when', 'check'])).optional(),
  /** Why something about it is done on the web only, in a sentence; null: nothing is. */
  onlyInScore: z.string().nullable().optional(),
  check: z.boolean().optional(),
  /** While it runs: this agent works on its screen for it, which can be watched. */
  screen: AgentIdSchema.optional(),
  /** How long its last try took. Null: it never began. */
  tookSec: z.int().nonnegative().nullable().optional(),
  /** What its last try cost. `usd` null: nobody knows; `atLeast`: some of it is missing. Null: no work was done. */
  cost: z
    .object({
      usd: z.number().nonnegative().nullable(),
      estimated: z.boolean(),
      atLeast: z.boolean(),
    })
    .nullable()
    .optional(),
}
