import type { DatabaseSync } from 'node:sqlite'
import type { JobSource, PinnedModel } from '@score/contract'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { scheduleWork } from '../repeating/work.ts'
import { taskWork } from '../score-tasks/task-work.ts'
import { triggerWork } from '../triggers/trigger-work.ts'

// RT.R5-2: a trigger call, a repeating job that is due and a task that is ready are one thing, "put this text into that
// chat for that agent". `start-work.ts` starts it, `queue.ts` lets it wait. All that differs between them:
//
// |                                  | trigger               | schedule                | task                              |
// |----------------------------------|-----------------------|-------------------------|-----------------------------------|
// | Author of the opening message    | you                   | you; the job's source   | you; the job's source says        |
// |                                  |                       | says when it repeats    | which task                        |
// | Who gets the turn                | the lead              | the job's agent         | the assignee                      |
// | `wanted` when its turn comes?    | the trigger isn't     | the job isn't removed   | still `ready`, `tries + 1` is     |
// |                                  | deleted               | or turned off           | this call, its agent has no       |
// |                                  |                       |                         | running task                      |
// | `started` is written to          | `trigger_calls`       | `score_fires`           | `score_tasks`                     |
// | `dropped` by the person          | `trigger_calls`       | the fire is `skipped`   | back to `todo`, `wanted = 0`:     |
// |                                  | without a job         |                         | else the next wake queues it again|
// | Its job ends                     | `closeIfAnswered`     | `closeWork`             | `closeWork`                       |

export type WorkKindName = NonNullable<JobSource['kind']>

/** One call, by its two names in `room_queue`. */
export interface WorkRef {
  /** Trigger id, `rj_…` or `st_…` (`room_queue.trigger_id`). */
  startedBy: string
  /** Webhook id, due time or number of the try (`room_queue.webhook_id`). */
  callId: string
  roomId: string
}

/** What isn't kept in the queue: read again when the call starts, so an edit made while it waited counts. */
export interface WorkTerms {
  /** null: the room's lead. */
  agentId: string | null
  /** null: no cap. */
  spendCapUsd: number | null
  model?: PinnedModel
  /** Of a task that is tried again: the job its work goes on in (`jobToGoOnIn`). Left out: it gets one of its own. */
  goesOnIn?: string | null
}

export type DropReason = { by: 'person' } | { by: 'score'; reason: string }
/** The reason given when the chat goes and takes its waiting calls along: nothing failed. */
export const CHAT_DELETED = 'Its chat was deleted.'

/** What a kind of work knows about its own tables. Each runs inside the transaction of the start. */
export interface WorkKind {
  /** Whether somebody still wants the call, and how it runs now. Reads only. */
  wanted(sqlite: DatabaseSync, call: WorkRef): WorkTerms | { dropped: string }
  started(
    sqlite: DatabaseSync,
    call: WorkRef,
    made: { jobId: string; messageId: string },
    now: string,
  ): DomainEventDraft[]
  /** The call left the queue and starts nothing. It must not come back by itself. */
  dropped(sqlite: DatabaseSync, call: WorkRef, why: DropReason, now: string): DomainEventDraft[]
}

export type WorkKinds = Partial<Record<WorkKindName, WorkKind>>

export const WORK_KINDS: WorkKinds = {
  trigger: triggerWork,
  schedule: scheduleWork,
  task: taskWork,
}

export interface WorkOptions {
  kinds?: WorkKinds
  /** The sentence of `executionHold()` while Score holds all agent work: nothing starts then. */
  hold?: string | null
}

export function workKind(name: WorkKindName, options: WorkOptions): WorkKind {
  const kind = (options.kinds ?? WORK_KINDS)[name]
  if (!kind) throw new Error(`No work of the kind "${name}" is known here.`)
  return kind
}
