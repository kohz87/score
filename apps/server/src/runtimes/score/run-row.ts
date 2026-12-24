import { CostKindSchema } from '@score/contract'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import { readRun, runLifecycle } from '../../domain/engine/run-records.ts'
import { guardedUpsert } from '../../hub/projections.ts'
import { runTotals, type RunTotals } from './run-totals.ts'

// The only writes to a Score run's row after its admission.

const CallRowSchema = z
  .object({
    outcome: z.enum(['started', 'ok', 'rejected', 'failed', 'cancelled']),
    cost_kind: CostKindSchema,
    cost_usd: z.number().nullable(),
    input_tokens: z.int().nullable(),
    output_tokens: z.int().nullable(),
    service: z.string().nullable(),
  })
  .transform((row) => ({
    outcome: row.outcome,
    costKind: row.cost_kind,
    costUsd: row.cost_usd,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    service: row.service !== null,
  }))

/** The sum of a run's model calls; with `only`, of those with these numbers: what one helper of the run cost. */
export const callTotals = (
  sqlite: DatabaseSync,
  runId: string,
  only?: readonly number[],
): RunTotals =>
  runTotals(
    sqlite
      .prepare(
        `SELECT outcome, cost_kind, cost_usd, input_tokens, output_tokens, service FROM model_calls
         WHERE run_id = ?1 AND (?2 IS NULL OR n IN (SELECT value FROM json_each(?2)))`,
      )
      .all(runId, only ? JSON.stringify(only) : null)
      .map((row) => CallRowSchema.parse(row)),
  )

/** The columns of `runs` that follow from the run's model calls. */
export function totalsOf(sqlite: DatabaseSync, runId: string): Record<string, SQLInputValue> {
  const totals = callTotals(sqlite, runId)
  return {
    input_tokens: totals.inputTokens,
    output_tokens: totals.outputTokens,
    cost_usd: totals.costUsd,
    cost_kind: totals.costKind,
  }
}

/** Whether a run of this session is open: a turn, or a summary that a person asked for; with `by`, only of that kind. */
export const hasOpenRun = (
  sqlite: DatabaseSync,
  { agentId, sessionId }: { agentId: string; sessionId: string },
  by: 'any' | 'hand' = 'any',
): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM runs WHERE profile = ? AND session_id = ? AND runtime = 'score'
       AND status IN ('queued', 'running', 'waiting_for_approval') AND (? = 'any' OR score_turn_id IS NULL) LIMIT 1`,
    )
    .get(agentId, sessionId, by) !== undefined

/** Changes an open run; false when it has ended. */
export function setRun(
  sqlite: DatabaseSync,
  runId: string,
  now: string,
  values: Record<string, SQLInputValue>,
): boolean {
  const row = readRun(sqlite, runId)
  if (runLifecycle.isTerminal(row.status)) return false
  return (
    guardedUpsert(sqlite, {
      table: 'runs',
      key: { id: runId },
      stateColumn: 'status',
      lifecycle: runLifecycle,
      versionColumn: 'version',
      values: {
        profile: row.profile,
        origin: row.origin,
        started_at: row.started_at,
        status: row.status,
        version: row.version + 1,
        updated_at: now,
        ...values,
      },
    }) === 'applied'
  )
}
