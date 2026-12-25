import type { CodingRuntime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { CODING_RUNTIMES_SQL, WEB_SEARCH_PROGRAM } from '../engines/engine-of.ts'
import { terminalStatuses } from './engine/run-records.ts'
import { fitting, type TokenCount } from './coding-count.ts'
import {
  keepSessionTotals,
  sessionTotals,
  shareOf,
  type RunShare,
  type SaidUsage,
} from './coding-session.ts'
import type { CountsRun } from './run-spend.ts'

// The tokens of coding agents' runs (RT.U1-36), for Reports alone: no spending limit reads them.

const RunRow = z.object({
  ...{ runtime: z.string(), session_id: z.string().nullable(), model: z.string().nullable() },
})

/** Keeps what a run used, and gives the run's share of what its program said. */
export function keepCodingTokens(sqlite: DatabaseSync, runId: string, said: SaidUsage): RunShare {
  const run = RunRow.parse(
    sqlite.prepare('SELECT runtime, session_id, model FROM runs WHERE id = ?').get(runId),
  )
  const { runtime, session_id: sessionId } = run
  const before = sessionId === null ? null : sessionTotals(sqlite, runtime, sessionId)
  const { share, totals } = shareOf(said, before, run.model ?? '')
  if (sessionId !== null) keepSessionTotals(sqlite, { runtime, sessionId, runId }, totals)
  const insert = sqlite.prepare(
    `INSERT INTO coding_tokens (run_id, model, input_tokens, cached_tokens, cache_write_tokens, output_tokens)
     VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
  )
  for (const { model, input, cached, cacheWrite, output } of share.counts)
    insert.run(runId, model ?? run.model ?? '', input, cached, cacheWrite, output)
  return share
}

/**
 * What Codex used to search the web in a run of a Score agent (RT.R3-30), added up over its searches. It costs no money, so no
 * `model_calls` row and no spending limit knows of it. A run that is gone keeps nothing.
 */
export function addSearchTokens(sqlite: DatabaseSync, runId: string, said: TokenCount): void {
  const { model, input, cached, cacheWrite, output } = fitting(said)
  sqlite
    .prepare(
      `INSERT INTO coding_tokens (run_id, model, input_tokens, cached_tokens, cache_write_tokens, output_tokens)
       SELECT id, ?, ?, ?, ?, ? FROM runs WHERE id = ?
       ON CONFLICT (run_id, model) DO UPDATE SET input_tokens = input_tokens + excluded.input_tokens,
         cached_tokens = cached_tokens + excluded.cached_tokens,
         cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens,
         output_tokens = output_tokens + excluded.output_tokens`,
    )
    .run(model ?? '', input, cached, cacheWrite, output, runId)
}

/** Tokens of one agent on one program and model; `cached` null: of these runs nobody knows the cached share. */
export interface CodingUse extends TokenCount {
  agentId: string
  runtime: CodingRuntime
  runs: number
  /** Not of a coding agent: a Score agent searched the web through this program. */
  searches: boolean
}
export interface CodingRuns {
  agentId: string
  runtime: CodingRuntime
  runs: number
  /** Over, and the program gave no tokens. */
  noTokenRuns: number
  /** Still open, without tokens so far. */
  openRuns: number
  /** Not one of them is a coding agent's: see `CodingUse`. */
  searches: boolean
}

const Flag = z.literal([0, 1]).transform((value) => value === 1)
const Runtime = z.custom<CodingRuntime>((value) => typeof value === 'string')
const UseRow = z.object({
  ...{ agentId: z.string(), runtime: Runtime, model: z.string(), runs: z.int() },
  ...{ input: z.int(), cached: z.int().nullable(), cacheWrite: z.int().nullable() },
  ...{ output: z.int(), searches: Flag },
})
const CountRow = z.object({
  ...{ agentId: z.string(), runtime: Runtime, runs: z.int() },
  ...{ noTokenRuns: z.int(), openRuns: z.int(), searches: Flag },
})

/** The runs of coding agents that started in [from, to] (epoch ms), and what they used; with them the searches of `CodingUse`. */
export function codingUseInWindow(
  sqlite: DatabaseSync,
  { from, to }: { from: number; to: number },
  counts: CountsRun = () => true,
): { runs: CodingRuns[]; use: CodingUse[] } {
  const range = [new Date(from).toISOString(), new Date(to).toISOString()]
  const own = `r.runtime IN ${CODING_RUNTIMES_SQL}`
  const runtime = `IIF(${own}, r.runtime, '${WEB_SEARCH_PROGRAM}')`
  const ended = `r.status IN (${terminalStatuses.map((status) => `'${status}'`).join(', ')})`
  const told = 'EXISTS (SELECT 1 FROM coding_tokens t WHERE t.run_id = r.id)'
  const where = `r.started_at >= ? AND r.started_at <= ? AND (${own} OR ${told})`
  const runs = z.array(CountRow).parse(
    sqlite
      .prepare(
        `SELECT r.profile AS agentId, ${runtime} AS runtime, COUNT(*) AS runs, NOT MAX(${own}) AS searches, SUM(${ended} AND NOT ${told}) AS noTokenRuns,
           SUM(NOT ${ended} AND NOT ${told}) AS openRuns
         FROM runs r WHERE ${where} GROUP BY 1, 2 ORDER BY 1, 2`,
      )
      .all(...range),
  )
  const use = z.array(UseRow).parse(
    sqlite
      .prepare(
        `SELECT r.profile AS agentId, ${runtime} AS runtime, t.model, NOT ${own} AS searches, COUNT(*) AS runs, SUM(t.input_tokens) AS input,
           SUM(t.cached_tokens) AS cached, SUM(t.cache_write_tokens) AS cacheWrite, SUM(t.output_tokens) AS output
         FROM runs r JOIN coding_tokens t ON t.run_id = r.id
         WHERE ${where} GROUP BY 1, 2, 3, 4, t.cached_tokens IS NULL
         ORDER BY 1, 2, 3`,
      )
      .all(...range),
  )
  const mine = (row: { agentId: string; runtime: string }) => counts(row.agentId, row.runtime)
  return {
    runs: runs.filter(mine),
    use: use.filter(mine).map((row) => ({ ...row, model: row.model || null })),
  }
}

/** What single runs of coding agents used, by run, for an agent's list of runs. */
export function codingUseOfRuns(
  sqlite: DatabaseSync,
  runIds: readonly string[],
): Map<string, { runtime: CodingRuntime; use: TokenCount[] }> {
  const rows = z
    .array(UseRow.omit({ agentId: true, runs: true, searches: true }).extend({ id: z.string() }))
    .parse(
      sqlite
        .prepare(
          `SELECT r.id, r.runtime, t.model, t.input_tokens AS input,
           t.cached_tokens AS cached, t.cache_write_tokens AS cacheWrite, t.output_tokens AS output
         FROM runs r JOIN coding_tokens t ON t.run_id = r.id
         WHERE r.runtime IN ${CODING_RUNTIMES_SQL} AND r.id IN (SELECT value FROM json_each(?))`,
        )
        .all(JSON.stringify(runIds)),
    )
  return new Map(
    [...Map.groupBy(rows, ({ id }) => id)].map(([id, mine]) => [
      id,
      {
        runtime: mine[0]!.runtime,
        use: mine.map(({ model, input, cached, cacheWrite, output }) => ({
          ...{ model: model || null, input, cached, cacheWrite, output },
        })),
      },
    ]),
  )
}
