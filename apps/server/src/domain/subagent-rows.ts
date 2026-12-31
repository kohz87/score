import type { DatabaseSync } from 'node:sqlite'
import { SubagentRowSchema, type SubagentRow } from '@score/contract'
import { z } from 'zod'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { redactBounded } from '../redact.ts'
import { addSubagentUse } from './subagents.ts'

// One row per subagent, for the chat's status card and the job map (decision 174). Their steps stay in Watch.

const RowSchema = z.object({
  id: z.string(),
  job_id: z.string(),
  profile: z.string(),
  goal: z.string(),
  state: z.enum(['running', 'done', 'failed']),
  started_at: z.string(),
  ended_at: z.string().nullable(),
  cost_usd: z.number().nullable(),
  tokens: z.int().nullable(),
})

/** Waiting on the person: an approval from this subagent's own session is open. */
const asView = (sqlite: DatabaseSync, row: z.infer<typeof RowSchema>): SubagentRow =>
  SubagentRowSchema.parse({
    id: row.id,
    jobId: row.job_id,
    agentId: row.profile,
    goal: row.goal,
    state: row.state,
    waitingOnYou:
      row.state === 'running' &&
      sqlite
        .prepare("SELECT 1 FROM approvals WHERE hook_session_id = ? AND status = 'pending' LIMIT 1")
        .get(row.id) !== undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    costUsd: row.cost_usd,
    tokens: row.tokens,
  })

/** The row as it is now, for whoever changed what it is told from. */
export const subagentDraft = (sqlite: DatabaseSync, id: string): DomainEventDraft[] => {
  const row = sqlite.prepare('SELECT * FROM subagents WHERE id = ?').get(id)
  return row === undefined
    ? []
    : [{ type: 'subagent.upserted', data: asView(sqlite, RowSchema.parse(row)) }]
}

/** Once per subagent: a replayed start changes nothing, so it can't count twice. */
export function startSubagent(
  sqlite: DatabaseSync,
  row: { id: string; jobId: string; profile: string; goal: string; now: string },
): DomainEventDraft[] {
  const added = sqlite
    .prepare(
      `INSERT INTO subagents (id, job_id, profile, goal, state, started_at) VALUES (?, ?, ?, ?, 'running', ?)
       ON CONFLICT (id) DO NOTHING`,
    )
    .run(row.id, row.jobId, row.profile, redactBounded(row.goal, 500), row.now).changes
  return added ? [...addSubagentUse(sqlite, row.jobId), ...subagentDraft(sqlite, row.id)] : []
}

export function endSubagentRow(
  sqlite: DatabaseSync,
  id: string,
  state: 'done' | 'failed',
  now: string,
): DomainEventDraft[] {
  const changed = sqlite
    .prepare("UPDATE subagents SET state = ?, ended_at = ? WHERE id = ? AND state = 'running'")
    .run(state, now, id).changes
  return changed ? subagentDraft(sqlite, id) : []
}

/**
 * A run ended before its subagent said so (Stop, a crash): nothing of it is still running. With `runId`, a helper that another
 * run of a Score agent has a session for stays as it is.
 */
export function endRunningSubagentsOf(
  sqlite: DatabaseSync,
  jobId: string,
  profile: string,
  now: string,
  runId: string | null = null,
): DomainEventDraft[] {
  const running = sqlite
    .prepare(
      `SELECT id FROM subagents s WHERE job_id = ?1 AND profile = ?2 AND state = 'running'
       AND NOT EXISTS (SELECT 1 FROM score_entries e
                       WHERE e.agent_id = s.profile AND e.session_id = s.id AND e.run_id != ?3)`,
    )
    .all(jobId, profile, runId) as { id: string }[]
  return running.flatMap(({ id }) => endSubagentRow(sqlite, id, 'failed', now))
}

/** The steps of the run that started an agent which was last said to work: all of them, or one. */
export function endSubagentSteps(
  sqlite: DatabaseSync,
  runId: string,
  state: 'done' | 'failed',
  seq: number | null = null,
): void {
  sqlite
    .prepare(
      `UPDATE tool_calls SET subagent = json_set(subagent, '$.status', ?1)
       WHERE run_id = ?2 AND (?3 IS NULL OR seq = ?3)
         AND json_valid(subagent) AND json_extract(subagent, '$.status') = 'running'`,
    )
    .run(state, runId, seq)
}

/**
 * The agents of a coding program's run that is over, on the card and in the step of the reply. One that never told its end counts as done
 * after a turn that ended well, as every step does that a program leaves open (`endProgramTools`); otherwise as failed.
 */
export function endSubagentsOfRun(
  sqlite: DatabaseSync,
  run: { id: string; jobId: string | null; agentId: string; isWell: boolean },
  now: string,
): DomainEventDraft[] {
  const state = run.isWell ? 'done' : 'failed'
  endSubagentSteps(sqlite, run.id, state)
  if (run.jobId === null) return []
  return sqlite
    .prepare(
      `SELECT id FROM subagents WHERE job_id = ?1 AND profile = ?2 AND state = 'running'
       AND substr(id, 1, length(?3) + 1) = ?3 || ':'`,
    )
    .all(run.jobId, run.agentId, run.id)
    .flatMap(({ id }) => endSubagentRow(sqlite, String(id), state, now))
}

export function setSubagentCost(
  sqlite: DatabaseSync,
  id: string,
  usd: number | null,
  tokens: number | null,
): DomainEventDraft[] {
  const changed = sqlite
    .prepare(
      'UPDATE subagents SET cost_usd = ?, tokens = ? WHERE id = ? AND (cost_usd IS NOT ? OR tokens IS NOT ?)',
    )
    .run(usd, tokens, id, usd, tokens).changes
  return changed ? subagentDraft(sqlite, id) : []
}

export function subagentRowsOf(sqlite: DatabaseSync, jobId: string): SubagentRow[] {
  return z
    .array(RowSchema)
    .parse(
      sqlite.prepare('SELECT * FROM subagents WHERE job_id = ? ORDER BY started_at, id').all(jobId),
    )
    .map((row) => asView(sqlite, row))
}

export const isSubagentSession = (sqlite: DatabaseSync, sessionId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM subagents WHERE id = ?').get(sessionId) !== undefined
