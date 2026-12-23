import {
  CopyPartSchema,
  type HermesCopyPreview,
  type HermesCopyTarget,
  type ModelRef,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// What the parts of the copy from Hermes hand each other (RT.R7). Nothing here knows how Hermes keeps anything.

/** A repeating job as Hermes has it. */
export interface HermesJob {
  id: string
  name: string
  /** Empty for a job that only runs a script; then `left` names the script. */
  prompt: string
  /** The form Hermes shows, unchanged; `at` is the time of a job that runs once, else null. */
  schedule: { text: string; at: string | null }
  /** The job's own zone, else the profile's; null when neither says one. */
  timezone: string | null
  enabled: boolean
  /** Runs that are left of a counted repeat; null: no end. */
  runsLeft: number | null
  /** Null: it follows the agent's model. */
  model: { model: string; provider: string | null } | null
  /** Names of fields that are set and can't be copied. */
  left: string[]
}

export interface HermesTask {
  board: string
  id: string
  title: string
  body: string
  /** Hermes' own word. One that Score doesn't know is never read as another. */
  status: string
  /** Null: it is nobody's. */
  assignee: string | null
  /** Why it is blocked, or what a review said. */
  note: string | null
  createdAt: string | null
  /** Set exactly for a task that is done, when Hermes says when. */
  completedAt: string | null
  comments: { author: string; at: string; text: string }[]
  /** The title too: the other one may stay behind, and the note then names it. */
  waitsFor: { board: string; id: string; title: string }[]
  left: string[]
}

export type HermesSignIn = HermesCopyPreview['model']['signIn']

/** Everything the copy may know of Hermes; no member writes. A part that can't be read rejects: it is never empty instead. */
export interface HermesSource {
  texts(id: string): Promise<{ role: string; soul: string | null; agents: string | null }>
  model(id: string): Promise<{
    provider: string
    model: string
    fallbacks: ModelRef[]
    signIn: HermesSignIn
  } | null>
  notes(id: string): Promise<{ about: 'work' | 'person'; text: string }[]>
  skills(id: string): Promise<
    {
      name: string
      /** It came with Hermes and wasn't changed. */
      builtin: boolean
      files: { path: string; text: string }[]
      left: { path: string; why: string }[]
    }[]
  >
  jobs(id: string): Promise<HermesJob[]>
  tasks(id: string): Promise<HermesTask[]>
  extras(id: string): Promise<{
    approvals: string[]
    tools: string[]
    channels: string[]
    /** Null: not known. */
    outsideSessions: number | null
    gateway: 'on' | 'off' | 'unknown'
  }>
}

/** One move, as `CopiedWork` gets it: only the jobs and tasks that were ticked, as the plan of this move read them. */
export interface CopyMove {
  /** The id of its row in `hermes_copies`. */
  id: string
  agentId: string
  to: HermesCopyTarget
  at: string
  jobs: readonly HermesJob[]
  tasks: readonly HermesTask[]
}

/** `hermes_copies.taken`: ids in Score of what a move made. */
export const TakenSchema = z.strictObject({
  notes: z.array(z.string()),
  skills: z.array(z.string()),
  jobs: z.array(z.string()),
  /** `revision` as the move left it: another one since means that somebody touched the task in Score. */
  tasks: z.array(z.strictObject({ id: z.string(), revision: z.int().positive() })),
})
export type Taken = z.infer<typeof TakenSchema>

/** `hermes_copies.sources`: what was read. No text. */
export const CopySourcesSchema = z.array(
  z.strictObject({
    part: CopyPartSchema,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.int().nonnegative(),
  }),
)
export type CopySources = z.infer<typeof CopySourcesSchema>

/** `agent_profiles.imported_from`: the last move that wrote the profile. */
export const ImportedFromSchema = z.strictObject({ copy: z.string().min(1) })

/** Jobs and tasks of a move, in the transaction of the move. */
export interface CopiedWork {
  copy(tx: DatabaseSync, move: CopyMove): Pick<Taken, 'jobs' | 'tasks'>
  /**
   * The way back of the agent: turns off its copied jobs, and leaves the tasks and the jobs that are another agent's now. The
   * names of the jobs that were on.
   */
  undo(
    tx: DatabaseSync,
    agentId: string,
    taken: Pick<Taken, 'jobs' | 'tasks'>,
    now: string,
  ): string[]
}
