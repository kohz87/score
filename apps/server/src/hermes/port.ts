import {
  ApprovalChoiceSchema,
  CreateRepeatingJobSchema,
  PatchRepeatingJobSchema,
  ApprovalSchema,
  type SystemStatus,
  AgentIdSchema,
  TASK_OWN_ACTIONS,
  TaskWhenSchema,
  TaskColumnSchema,
  TaskStepSchema,
  taskNeedsPerson,
  type TaskOwnAction,
  type TaskSummary,
} from '@score/contract'
import { z } from 'zod'
import type {
  AgentSummary,
  ChatShortening,
  RewindSkipReason,
  CompactFailureReason,
  SessionSize,
} from '@score/contract'
import type { RewindBroker } from './bridge/rewind-broker.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import type { ServerPort } from '../engines/port.ts'
import type { IngestResult, Observation } from '../hub/ingest.ts'

export interface ObservationSink {
  submit(obs: Observation): Promise<IngestResult>
}

export const DecisionDeliveryRequestSchema = z.object({
  approvalId: z.string().min(1),
  origin: ApprovalSchema.shape.origin,
  profile: z.string().min(1),
  runId: z.string().min(1).nullable(),
  requestId: z.string().min(1),
  choice: ApprovalChoiceSchema,
})

export const TaskActionRequestSchema = z
  .object({
    taskId: z.string().min(1).max(256),
    action: z.enum([
      'start',
      'block',
      'schedule',
      'unblock',
      'request_review',
      'request_changes',
      'complete',
      'archive',
      'comment',
      ...TASK_OWN_ACTIONS,
    ]),
    /** The column the person saw the task in; a Score task that has left it isn't moved. */
    from: TaskColumnSchema.optional(),
    /** Its `updatedAt` when the person read it; a Score task that says something else since isn't started. */
    seen: z.iso.datetime().optional(),
    text: z
      .string()
      .max(2000)
      .refine((value) => !value.includes('\0'))
      .optional(),
    // Comment author when an agent speaks through Score's MCP server (7.4d); absent = the owner ("score").
    author: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
      .refine((value) => value !== 'score')
      .optional(),
  })
  .refine((req) => req.action !== 'comment' || Boolean(req.text?.trim()))
  .refine((req) => req.author === undefined || req.action === 'comment')

export type TaskActionRequest = z.infer<typeof TaskActionRequestSchema>
export type HermesTaskAction = Exclude<TaskActionRequest['action'], TaskOwnAction>
/** Refuses what Hermes' board has no word for. */
export function hermesTaskAction(action: TaskActionRequest['action']): HermesTaskAction {
  if ((TASK_OWN_ACTIONS as readonly string[]).includes(action))
    throw new HttpError(409, 'conflict', 'Hermes keeps this task, and its board can’t do that.')
  return action as HermesTaskAction
}

const InputTextSchema = z.string().refine((value) => !value.includes('\0'))
const StepTextSchema = InputTextSchema.refine((value) => !/[\r\n]/.test(value))
export const CreateTaskSchema = z
  .object({
    title: InputTextSchema.min(1).max(1000),
    body: InputTextSchema.max(32000).optional(),
    assignee: AgentIdSchema.optional(),
    reviewer: AgentIdSchema.optional(),
    roomId: z.string().min(1).optional(),
    dependsOn: z.array(z.string().min(1).max(256)).max(100).optional(),
    steps: z.array(StepTextSchema.max(2000)).max(100).optional(),
    /** Only for a task Score keeps. */
    check: z.boolean().optional(),
    /** Only of a task Score keeps, as every new one is. */
    when: TaskWhenSchema.optional(),
  })
  .strict()
export const PatchTaskSchema = z
  .object({
    title: CreateTaskSchema.shape.title.optional(),
    body: CreateTaskSchema.shape.body,
    assignee: AgentIdSchema.optional(),
    reviewer: AgentIdSchema.optional(),
    steps: z
      .array(TaskStepSchema.extend({ text: StepTextSchema.max(2000) }))
      .max(100)
      .optional(),
    check: z.boolean().optional(),
    /** Both only of a task Score keeps; `own-work.ts` refuses the first for one of Hermes. */
    when: TaskWhenSchema.optional(),
    seen: z.iso.datetime().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0)
/** The contract's shapes. `deliverTo` is Score's own; a spending limit, which Hermes lacks, is refused, never dropped. */
export const CreateRoutineSchema = CreateRepeatingJobSchema.refine((req) => !req.spendCapUsd)
export const PatchRoutineSchema = PatchRepeatingJobSchema.refine((req) => !req.spendCapUsd)
export const TaskFilterSchema = z.object({
  room: z.string().min(1).optional(),
  agent: AgentIdSchema.optional(),
  needsYou: z.boolean().optional(),
  column: TaskColumnSchema.optional(),
  includeArchived: z.boolean().optional(),
})
export type TaskFilter = z.infer<typeof TaskFilterSchema>
export function matchesTask(task: TaskSummary, filter: TaskFilter): boolean {
  return (
    (filter.includeArchived || task.hermesStatus !== 'archived') &&
    (!filter.room || task.roomId === filter.room) &&
    (!filter.agent || task.assignee === filter.agent) &&
    (!filter.needsYou || taskNeedsPerson(task)) &&
    (!filter.column || task.column === filter.column)
  )
}

export type CompatibilityEvaluation = SystemStatus['compatibility'] & {
  matchedHermes?: { version: string; codeSha: string }
}

/** What Hermes answers: exactly what the server needs of its engines (engines/port.ts), so the two can't drift apart. */
export type HermesPort = ServerPort

export type CompactSessionResult =
  | {
      status: 'compacted'
      /** Null: the engine doesn't count that way (Claude Code, see `shortening`). */
      before: SessionSize | null
      after: SessionSize | null
      /** How full a Claude Code agent's chat was and is. */
      shortening?: ChatShortening
      /** What Hermes wrote for the replaced turns (redacted, at most 32 KB); absent when the plugin has none. */
      summary?: string
    }
  | { status: 'nothing' }
  | {
      status: 'failed'
      reason: CompactFailureReason
      /** The program's own words. */
      said?: string
      /** Score's sentence, when it is Score that didn't start it. */
      why?: string
      stopped?: true
    }

export type RewindSessionResult =
  | { status: 'ready' }
  | { status: 'rewound'; turnsUndone: number; rewoundCount: number }
  | { status: 'skipped'; reason: RewindSkipReason }

export interface Scheduler {
  now(): number
  setTimeout(callback: () => void, delayMs: number): unknown
  clearTimeout(handle: unknown): void
}

export interface HermesPortDeps {
  /** The server's shared Score DB (single writer, D1). The live port never opens its own. */
  db?: ScoreDb
  scheduler?: Scheduler
  onError?: (error: unknown) => void
  /** Reads an uploaded image by media id (wired from the media store; `hermes/` never imports it). */
  imageReader?: ImageReader
  /** Live only: how rewinds reach the Score bridge inside an agent's gateway (the bridge routes share it). */
  rewindBroker?: RewindBroker
  /**
   * Why Score holds all agent work, or null (decision 71). While non-null, recovery of unfinished start intents sends
   * nothing and delivers no Stop: whose runs those handles name can't be told. Evaluated at every recovery.
   */
  frozen?: () => string | null
  /** The made-up port only: these agents instead of the example team, and no script. */
  fakeAgents?: readonly AgentSummary[]
}

export type BotTakeResult =
  | { ok: true; takeoverId: string; since: number; lastInput: number; expiresAt: number }
  | { ok: false; code: 'unavailable' | 'busy' | 'not_running' | 'failed'; message: string }

export type ImageReader = (mediaId: string) => { contentType: string; bytes: Uint8Array } | null
