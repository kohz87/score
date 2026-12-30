import type { DatabaseSync } from 'node:sqlite'
import { SUBAGENT_LIMITS, type JobSubagents, type JobSubagentsRequest } from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'

// Subagents' limits and count (decision 173, docs/briefs/SA-subagents.md). An agent has a ceiling; a job can only narrow
// it, and has a total. The most specific wins, and what's enforced is the narrowest of the two.

/** A number that got into the database some other way counts as the nearest one that a person can choose (NEW RF-13). */
export const atOnceOf = (stored: number): number =>
  Math.min(SUBAGENT_LIMITS.maxConcurrent, Math.max(1, stored))

const JobLimitsSchema = z.object({
  id: z.string(),
  room_id: z.string(),
  subagents_enabled: z.int(),
  subagents_max_concurrent: z.int().transform(atOnceOf).nullable(),
  /** Counts only when `subagents_total_chosen` is 1: the column can't hold NULL. */
  subagents_max_total: z.int(),
  /** 1: a person set the total. 0: no limit (decision 197). */
  subagents_total_chosen: z.int(),
  subagents_used: z.int(),
})

const jobLimits = (sqlite: DatabaseSync, jobId: string) => {
  const row = sqlite
    .prepare(
      `SELECT id, room_id, subagents_enabled, subagents_max_concurrent, subagents_max_total, subagents_total_chosen,
              subagents_used
       FROM jobs WHERE id = ? AND deleted_at IS NULL`,
    )
    .get(jobId)
  return row === undefined ? null : JobLimitsSchema.parse(row)
}

/** The total a person set; null: no limit. The one reading of the two columns. */
export const chosenTotal = (row: {
  subagents_max_total: number
  subagents_total_chosen: number
}): number | null => (row.subagents_total_chosen === 1 ? row.subagents_max_total : null)

const asView = (row: z.infer<typeof JobLimitsSchema>): JobSubagents => ({
  enabled: row.subagents_enabled === 1,
  maxConcurrent: row.subagents_max_concurrent,
  maxTotal: chosenTotal(row),
  used: row.subagents_used,
})

/** Sent for every room: a run's room has no `job.upserted`, and it is how a change reaches the session files. */
export function subagentsEvent(sqlite: DatabaseSync, jobId: string): DomainEventDraft[] {
  const row = jobLimits(sqlite, jobId)
  return row
    ? [{ type: 'subagents.changed', data: { jobId, roomId: row.room_id, subagents: asView(row) } }]
    : []
}

export function changeJobSubagents(
  sqlite: DatabaseSync,
  jobId: string,
  change: JobSubagentsRequest,
): DomainEventDraft[] {
  const row = jobLimits(sqlite, jobId)
  if (!row) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  sqlite
    .prepare(
      `UPDATE jobs SET subagents_enabled = ?, subagents_max_concurrent = ?, subagents_max_total = ?,
         subagents_total_chosen = ? WHERE id = ?`,
    )
    .run(
      change.enabled === undefined ? row.subagents_enabled : change.enabled ? 1 : 0,
      change.maxConcurrent === undefined ? row.subagents_max_concurrent : change.maxConcurrent,
      change.maxTotal ?? row.subagents_max_total,
      change.maxTotal === undefined ? row.subagents_total_chosen : Number(change.maxTotal !== null),
      jobId,
    )
  return subagentsEvent(sqlite, jobId)
}

/** "Allow N more": N from where the job stands now, so a total passed by a few doesn't swallow them. No limit stays none. */
export function allowMoreSubagents(
  sqlite: DatabaseSync,
  jobId: string,
  count: number,
): DomainEventDraft[] {
  sqlite
    .prepare(
      `UPDATE jobs SET subagents_max_total = MIN(?, MAX(subagents_used, subagents_max_total) + ?)
       WHERE id = ? AND subagents_total_chosen = 1`,
    )
    .run(SUBAGENT_LIMITS.maxTotal, count, jobId)
  return subagentsEvent(sqlite, jobId)
}

/** Whether a talk or a run pauses here: only at a total a person set (decision 197). */
export function subagentTotalReached(sqlite: DatabaseSync, jobId: string): boolean {
  const row = jobLimits(sqlite, jobId)
  // Off means nothing more can start, so there's nothing to ask about.
  const total = row === null ? null : chosenTotal(row)
  return total !== null && row!.subagents_enabled === 1 && row!.subagents_used >= total
}

export function addSubagentUse(sqlite: DatabaseSync, jobId: string): DomainEventDraft[] {
  sqlite.prepare('UPDATE jobs SET subagents_used = subagents_used + 1 WHERE id = ?').run(jobId)
  return subagentsEvent(sqlite, jobId)
}

/**
 * A room's own thread never ends, so its total can't be a lifetime's: each request from the person starts it again. A
 * job you start has one piece of work, and keeps its count.
 */
export function startRoomThreadCount(
  sqlite: DatabaseSync,
  jobId: string,
  chainId: string,
): DomainEventDraft[] {
  // Once per request: one message to two agents is one request, whichever starts second.
  const row = sqlite
    .prepare(
      `SELECT subagents_used AS used FROM jobs
       WHERE id = ? AND is_default = 1 AND subagents_chain IS NOT ?`,
    )
    .get(jobId, chainId) as { used: number } | undefined
  if (!row) return []
  sqlite
    .prepare('UPDATE jobs SET subagents_used = 0, subagents_chain = ? WHERE id = ?')
    .run(chainId, jobId)
  // A count already at nothing has nothing to tell.
  return row.used > 0 ? subagentsEvent(sqlite, jobId) : []
}

export const jobOfSession = (sqlite: DatabaseSync, sessionId: string): string | null =>
  (
    sqlite.prepare('SELECT job_id FROM subagent_sessions WHERE session_id = ?').get(sessionId) as
      { job_id: string } | undefined
  )?.job_id ?? null

/** The answer is the session's for good: one seen as background never becomes inline. */
export function rememberSubagentSession(
  sqlite: DatabaseSync,
  sessionId: string,
  profile: string,
  jobId: string,
  inline: boolean,
): boolean {
  const row = sqlite
    .prepare(
      `INSERT INTO subagent_sessions (session_id, profile, job_id, inline) VALUES (?, ?, ?, ?)
       ON CONFLICT (session_id) DO UPDATE SET
         profile = excluded.profile, job_id = excluded.job_id, inline = MIN(inline, excluded.inline)
       RETURNING inline`,
    )
    .get(sessionId, profile, jobId, inline ? 1 : 0) as { inline: number }
  return row.inline === 1
}

export function subagentSessionsOf(
  sqlite: DatabaseSync,
  jobId: string,
): { sessionId: string; profile: string; inline: boolean }[] {
  return (
    sqlite
      .prepare('SELECT session_id, profile, inline FROM subagent_sessions WHERE job_id = ?')
      .all(jobId) as { session_id: string; profile: string; inline: number }[]
  ).map((row) => ({ sessionId: row.session_id, profile: row.profile, inline: row.inline === 1 }))
}

export interface AgentCeiling {
  enabled: boolean
  maxConcurrent: number
}

export function ceilingOf(sqlite: DatabaseSync, profile: string): AgentCeiling {
  const row = sqlite
    .prepare('SELECT enabled, max_concurrent FROM subagent_agents WHERE profile = ?')
    .get(profile) as { enabled: number; max_concurrent: number } | undefined
  return row
    ? { enabled: row.enabled === 1, maxConcurrent: atOnceOf(row.max_concurrent) }
    : { enabled: true, maxConcurrent: SUBAGENT_LIMITS.defaultConcurrent }
}

export function setCeiling(
  sqlite: DatabaseSync,
  profile: string,
  change: Partial<AgentCeiling>,
): void {
  const next = { ...ceilingOf(sqlite, profile), ...change }
  sqlite
    .prepare(
      `INSERT INTO subagent_agents (profile, enabled, max_concurrent) VALUES (?, ?, ?)
       ON CONFLICT (profile) DO UPDATE SET enabled = excluded.enabled, max_concurrent = excluded.max_concurrent`,
    )
    .run(profile, next.enabled ? 1 : 0, next.maxConcurrent)
}

/** A goal is worked on in a job of its own, which nobody sees: the limits of its chat hold there too. */
function chatLimits(sqlite: DatabaseSync, jobId: string) {
  const chat = sqlite
    .prepare('SELECT chat_job_id AS id FROM goal_rooms WHERE job_id = ?')
    .get(jobId)
  return chat === undefined ? null : jobLimits(sqlite, String(chat['id']))
}

/** The narrowest of the agent's ceiling and the job's limits. With no job, the agent's ceiling alone. */
export function effectiveLimits(
  sqlite: DatabaseSync,
  profile: string,
  jobId: string | null,
): { enabled: boolean; maxConcurrent: number; maxTotal: number | null; used: number } {
  const ceiling = ceilingOf(sqlite, profile)
  const job = jobId ? jobLimits(sqlite, jobId) : null
  const chat = jobId ? chatLimits(sqlite, jobId) : null
  return {
    enabled: ceiling.enabled && job?.subagents_enabled !== 0 && chat?.subagents_enabled !== 0,
    maxConcurrent: Math.min(
      ceiling.maxConcurrent,
      job?.subagents_max_concurrent ?? Infinity,
      chat?.subagents_max_concurrent ?? Infinity,
    ),
    maxTotal: job ? chosenTotal(job) : null,
    used: job?.subagents_used ?? 0,
  }
}

/** A coding agent's launch: only off needs saying, and a driver that can enforce it does. */
export const subagentDriverOptions = (
  sqlite: DatabaseSync,
  profile: string,
  jobId: string | null,
): { subagentsOff?: true } =>
  effectiveLimits(sqlite, profile, jobId).enabled ? {} : { subagentsOff: true }

/** The limit in plain words, so the agent can plan. The prompt is never the only control (docs/briefs/SA-subagents.md). */
export function subagentRule(sqlite: DatabaseSync, agentId: string, jobId: string | null): string {
  const limits = effectiveLimits(sqlite, agentId, jobId)
  if (!limits.enabled) return 'Subagents are off in this job: do the work yourself.'
  const left = limits.maxTotal === null ? null : Math.max(0, limits.maxTotal - limits.used)
  if (left === 0)
    return `This job has used all ${limits.maxTotal} of its subagents: do the work yourself.`
  return `You may use subagents: up to ${limits.maxConcurrent} at once${left === null ? '' : `, ${left} more in this job`}. They report to you, not to the chat.`
}
