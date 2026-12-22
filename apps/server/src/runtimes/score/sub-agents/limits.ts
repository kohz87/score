import type { DatabaseSync } from 'node:sqlite'
import {
  endRunningSubagentsOf,
  endSubagentRow,
  setSubagentCost,
  startSubagent,
} from '../../../domain/subagent-rows.ts'
import { runJobScope } from '../../../domain/orchestration/subagent-scope.ts'
import { effectiveLimits } from '../../../domain/subagents.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'

// The limits, cards and counts of Hermes' subagents (decision 173), for the helpers of a Score agent: the same tables and
// events. At a total that a person set the job pauses by itself before its next turn (domain/exchanges/budget.ts).

/**
 * The job whose limits hold for a turn: for a step or a lead of a run, the one the person started the run as, which may be in
 * another room than the turn. Null: no such turn.
 */
export function helperJob(sqlite: DatabaseSync, turnId: string): string | null {
  const turn = sqlite
    .prepare(
      `SELECT COALESCE(m.job_id, (SELECT id FROM jobs WHERE room_id = m.room_id AND is_default = 1)) AS jobId,
         (SELECT orchestration_id FROM orc_attempts WHERE id = m.orchestration_attempt_id) AS run
       FROM message_runs m WHERE m.turn_id = ?`,
    )
    .get(turnId) as { jobId: string | null; run: string | null } | undefined
  const started = turn?.run ? runJobScope(sqlite, turn.run).jobId : undefined
  return started ?? turn?.jobId ?? null
}

export const HELPERS_OFF = 'Subagents are off in this job: do the work yourself.'

/** Whether a turn of the agent in this job may have helpers, and how many may work at once now. */
export const helperLimits = (
  sqlite: DatabaseSync,
  { jobId, agentId }: { jobId: string | null; agentId: string },
): { enabled: boolean; atOnce: number } => {
  const { enabled, maxConcurrent } = effectiveLimits(sqlite, agentId, jobId)
  return { enabled, atOnce: maxConcurrent }
}

/** Counts the helper and shows its card, or says why it can't start. Call it inside the write that stores the drafts. */
export function admitChild(
  sqlite: DatabaseSync,
  child: { id: string; jobId: string; agentId: string; goal: string },
  now: string,
): { start: true; drafts: DomainEventDraft[] } | { start: false; reason: string } {
  const { id, jobId, agentId: profile, goal } = child
  const { enabled, maxTotal, used } = effectiveLimits(sqlite, profile, jobId)
  if (!enabled) return { start: false, reason: HELPERS_OFF }
  if (maxTotal !== null && used >= maxTotal)
    return { start: false, reason: `this job has used all ${maxTotal} of its subagents.` }
  return { start: true, drafts: startSubagent(sqlite, { id, jobId, profile, goal, now }) }
}

/** `usd` or `tokens` null: not known, which is never shown as 0. One event, however much of the card changed. */
export function endChild(
  sqlite: DatabaseSync,
  id: string,
  end: { state: 'done' | 'failed'; usd: number | null; tokens: number | null },
  now: string,
): DomainEventDraft[] {
  const { state, usd, tokens } = end
  return [
    ...setSubagentCost(sqlite, id, usd, tokens),
    ...endSubagentRow(sqlite, id, state, now),
  ].slice(-1)
}

/** The cards of a run that is over: none says that its helper still works. What it cost isn't known, and stays so. */
export function endHelpersOf(
  sqlite: DatabaseSync,
  { runId, agentId }: { runId: string; agentId: string },
  now: string,
): DomainEventDraft[] {
  const turnId = sqlite.prepare('SELECT score_turn_id AS id FROM runs WHERE id = ?').get(runId)?.[
    'id'
  ]
  const jobId = typeof turnId === 'string' ? helperJob(sqlite, turnId) : null
  return jobId === null ? [] : endRunningSubagentsOf(sqlite, jobId, agentId, now, runId)
}
