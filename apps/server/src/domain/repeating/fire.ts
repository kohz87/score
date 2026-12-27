import type { DatabaseSync } from 'node:sqlite'
import type { RepeatingFire } from '@score/contract'
import { z } from 'zod'
import type { Troubles } from '../../db/row-by-row.ts'
import { capabilitiesOf, isHermesRuntime, isRemovedAgent } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { closeWork, somethingOpen } from '../work/close-work.ts'
import { directChat } from '../work/direct-chat.ts'
import { CHAT_DELETED } from '../work/kinds.ts'
import { takeCall } from '../work/queue.ts'
import { dueJobs } from './due.ts'
import {
  claimFire,
  lastDue,
  moveOn,
  noteCleanEnd,
  noteFailure,
  noteFire,
  openFires,
  readFire,
  readRow,
  RESTARTED,
  STOPPED,
  turnOff,
  type FireRow,
  type RepeatingRow,
} from './rows.ts'
import { openingOf, sourceOf } from './words.ts'
import { whyNotNow } from './work.ts'

// One time of a repeating job (RT.R5-3): claimed, the schedule moved on and the turn reserved in the caller's one
// transaction, so a crash leaves nothing or everything. The dispatcher is the caller's to start, after the commit.

export interface Fired {
  outcome: RepeatingFire['outcome']
  reason: string | null
  jobId: string | null
  drafts: DomainEventDraft[]
}
export interface FireOptions {
  /** "Run now": leaves the schedule alone and works for a job that is turned off. */
  byHand?: boolean
  /** A person pressed it, so the work is theirs (`work/origin.ts`). An app's refresh is by hand too, and isn't. */
  pressed?: boolean
  /** The sentence of `executionHold()` while Score holds all agent work. */
  hold?: string | null
}

/** `reason` of a time that came while the run before was still under way. */
export const STILL_RUNNING = 'The last run hasn’t finished.'
export const NO_SCHEDULES = 'This agent can’t have repeating jobs.'

/**
 * Runs the job for the time `dueAt`. Null: there is no such time (any more), because somebody else took it, or the job was
 * changed, turned off or removed since it was read. A time found too late is stored as missed and doesn't run.
 */
export function fireJob(
  sqlite: DatabaseSync,
  id: string,
  dueAt: string,
  now: string,
  { byHand = false, pressed = false, hold = null }: FireOptions = {},
): Fired | null {
  if (!sqlite.isTransaction) throw new Error('Starting a repeating job requires a transaction')
  const row = readRow(sqlite, id)
  if (!row || row.removed_at !== null) return null
  const due = byHand || !row.enabled ? undefined : dueJobs([row], now)[0]
  if (!byHand && due?.dueAt !== dueAt) return null
  const fire = { id, dueAt: byHand ? afterLast(sqlite, id, dueAt, now) : dueAt }
  const claimed = claimFire(sqlite, id, fire.dueAt, byHand, now, pressed)
  if (!byHand) moveOn(sqlite, row, dueAt, now)
  if (!claimed) return null

  const drafts: DomainEventDraft[] = []
  if (due?.late) {
    const reason =
      due.missed > 1
        ? `${due.missed} runs were missed while Score wasn’t running.`
        : 'Score wasn’t running at that time.'
    noteFire(sqlite, fire, { outcome: 'missed', reason, missed: due.missed }, now)
  } else {
    const skip = hold ?? whySkip(sqlite, row)
    const never = skip === null ? whyNever(sqlite, row) : null
    if (skip !== null) noteFire(sqlite, fire, { outcome: 'skipped', reason: skip }, now)
    else if (never !== null) {
      noteFailure(sqlite, fire, never, now)
      turnOff(sqlite, id, never, now)
    } else
      try {
        const roomId = row.room_id ?? directChat(sqlite, row.agent_id, now, drafts)
        const call = {
          ...{ kind: 'schedule' as const, startedBy: id, callId: fire.dueAt, roomId },
          ...{ title: row.title, opening: openingOf(row), source: sourceOf(row) },
          ...{ agentId: row.agent_id, spendCapUsd: row.spend_cap_usd },
          ...(row.model ? { model: row.model } : {}),
        }
        drafts.push(...takeCall(sqlite, call, now).drafts)
      } catch (error) {
        // A refusal, given before anything of the call was written. Anything else undoes the claim too.
        if (!(error instanceof HttpError)) throw error
        noteFailure(sqlite, fire, error.message, now)
      }
  }
  const { outcome, reason, job_id: jobId } = readFire(sqlite, id, fire.dueAt)!
  return { outcome, reason, jobId, drafts }
}

/** Stores that starting it went wrong in Score itself, whose transaction left nothing behind: it isn't tried again. */
export function failFire(
  sqlite: DatabaseSync,
  id: string,
  dueAt: string,
  reason: string,
  now: string,
): void {
  const row = readRow(sqlite, id)
  if (!row?.enabled || row.next_run_at !== dueAt) return
  const claimed = claimFire(sqlite, id, dueAt, false, now)
  moveOn(sqlite, row, dueAt, now)
  if (claimed) noteFailure(sqlite, { id, dueAt }, reason, now)
}

/** Rows stay in the order they were made, also when the clock was set back. */
function afterLast(sqlite: DatabaseSync, id: string, at: string, now: string): string {
  const last = lastDue(sqlite, id, now)
  return last === null || last < at ? at : new Date(Date.parse(last) + 1).toISOString()
}

/** What passes by itself. It is shown, and is no failure of the job. */
function whySkip(sqlite: DatabaseSync, { id, agent_id }: RepeatingRow): string | null {
  const unfinished = () => openFires(sqlite, id).some((fire) => isUnfinished(sqlite, fire))
  return whyNotNow(sqlite, agent_id) ?? (unfinished() ? STILL_RUNNING : null)
}

/** What doesn't pass by itself: the job is turned off at once. */
function whyNever(sqlite: DatabaseSync, row: RepeatingRow): string | null {
  if (
    isRemovedAgent(sqlite, row.agent_id) ||
    lifecycleOf(sqlite, row.agent_id)?.state === 'removed'
  )
    return 'This agent was removed.'
  if (!capabilitiesOf(sqlite, row.agent_id)?.schedules) return NO_SCHEDULES
  return row.room_id === null && row.spend_cap_usd !== null
    ? 'Its chat was deleted, and a spending limit needs a group chat.'
    : null
}

const isQueued = (sqlite: DatabaseSync, fire: FireRow): boolean =>
  sqlite
    .prepare('SELECT 1 FROM room_queue WHERE trigger_id = ? AND webhook_id = ?')
    .get(fire.repeating_id, fire.due_at) !== undefined

/** What started, by its two names. An app's refresh has no fire (`apps/refresh.ts`). */
export type Run = Pick<FireRow, 'job_id' | 'message_id'>

/** Whether the run has a job of its own in a group chat; null when its chat is gone. */
function hasOwnJob(sqlite: DatabaseSync, { job_id }: Run): boolean | null {
  const job = sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(job_id)
  return job === undefined ? null : job['is_default'] === 0
}

/**
 * Whether anything that follows from the run still runs or waits. A Direct chat's one job holds all the talk there too, so
 * a run there is known by its opening message only.
 */
export function isRunning(sqlite: DatabaseSync, fire: Run): boolean {
  if (fire.job_id === null || fire.message_id === null) return false
  const own = hasOwnJob(sqlite, fire)
  if (own !== false) return own !== null && somethingOpen(sqlite, fire.job_id, '')
  return (
    sqlite
      .prepare(
        `SELECT 1 FROM message_runs t WHERE t.chain_id = ? AND (t.state IN ('pending', 'active') OR EXISTS (
           SELECT 1 FROM agent_questions q WHERE q.run_id = t.run_id AND q.status = 'pending')) LIMIT 1`,
      )
      .get(fire.message_id) !== undefined
  )
}

/** Whether a run of a job still runs or waits for its chat. */
export const isUnfinished = (sqlite: DatabaseSync, fire: FireRow): boolean =>
  fire.outcome === 'waiting' ? isQueued(sqlite, fire) : isRunning(sqlite, fire)

/** The runs whose end can be stored now, for `settleFire`. */
export const endedFires = (
  sqlite: DatabaseSync,
  troubles?: Troubles,
): { id: string; dueAt: string }[] =>
  openFires(sqlite, undefined, troubles)
    .filter((fire) => !isUnfinished(sqlite, fire))
    .map((fire) => ({ id: fire.repeating_id, dueAt: fire.due_at }))

const TurnSchema = z.object({
  state: z.string(),
  stopped: z.number(),
  status: z.string().nullable(),
  runtime: z.string().nullable(),
  error: z.string().nullable(),
  parts: z.string().nullable(),
})

/** Why the run didn't end well, from the turn that ended last; null for a clean end. */
export function whyFailed(sqlite: DatabaseSync, fire: Run): string | null {
  const own = hasOwnJob(sqlite, fire)
  const found = sqlite
    .prepare(
      `SELECT t.state, t.stop_requested_at IS NOT NULL AS stopped, r.status, r.runtime, r.error, m.parts FROM message_runs t
       LEFT JOIN runs r ON r.id = t.run_id LEFT JOIN messages m ON m.id = t.message_id
       WHERE ${own ? 't.job_id = ?' : 't.chain_id = ?'} AND t.purpose IS NULL
       ORDER BY coalesce(r.ended_at, t.created_at) DESC, t.rowid DESC LIMIT 1`,
    )
    .get(own ? fire.job_id : fire.message_id)
  if (own === null || found === undefined) return null
  const turn = TurnSchema.parse(found)
  // A queued turn that a person ended has no reply that says so; one that couldn't start has.
  const ended = turn.state === 'failed' && turn.parts === null
  if (ended || turn.stopped === 1 || turn.status === 'cancelled') return STOPPED
  // As for a task (`endingOf`): a Hermes run outlives a restart of Score, so one that is lost has a reason of its own.
  if (turn.status === 'interrupted' && !(isHermesRuntime(turn.runtime) && turn.error))
    return RESTARTED
  if (turn.state !== 'failed' && !['failed', 'interrupted'].includes(turn.status ?? '')) return null
  const parts = z
    .array(z.looseObject({ kind: z.string(), text: z.string().optional() }))
    .parse(JSON.parse(turn.parts ?? '[]'))
  // The reason is the last thing said; it was redacted when it was stored.
  const said = parts.findLast((part) => part.kind === 'text')?.text?.trim()
  return said ? said.slice(0, 500).replace(/[\uD800-\uDBFF]$/, '') : 'The run didn’t finish.'
}

/**
 * Stores how a run ended, once nothing that follows from it runs or waits, and frees its group chat for the next call. A
 * second time, or too early, it does nothing.
 */
export function settleFire(
  sqlite: DatabaseSync,
  { id, dueAt }: { id: string; dueAt: string },
  now: string,
): DomainEventDraft[] {
  const fire = readFire(sqlite, id, dueAt)
  const open = fire?.settled_at === null && ['started', 'waiting'].includes(fire.outcome)
  if (!open || isUnfinished(sqlite, fire)) return []
  if (fire.outcome === 'waiting') {
    noteFire(sqlite, { id, dueAt }, { outcome: 'skipped', reason: CHAT_DELETED }, now)
    return []
  }
  const reason = whyFailed(sqlite, fire)
  if (reason === null) noteCleanEnd(sqlite, { id, dueAt }, now)
  else noteFailure(sqlite, { id, dueAt }, reason, now)
  return closeWork(sqlite, fire.job_id!, now)
}
