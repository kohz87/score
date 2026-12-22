// What runs cost in a window, per agent and for every engine (RT-runtime.md 6.1). An amount never stands alone: beside
// what is known goes the number of runs nobody has an amount for.
import { CostKindSchema, RuntimeSchema, type CostKind, type Runtime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isHermesRuntime } from '../engines/engine-of.ts'
import { terminalStatuses } from './engine/run-records.ts'

export interface RunSpend {
  agentId: string
  /** Of the agent's newest run in the window. */
  runtime: Runtime
  /** The sum of the runs with an amount; 0 without any. */
  knownUsd: number
  /** Runs without an amount, still open ones left out. */
  unknownRuns: number
  /** `unknown`: no run has an amount and one lacks it; `estimated`: any amount is; else `reported`. */
  basis: CostKind
}

/** One agent's spend from both sources. `runtime` is there only when the agent has runs that carry their own cost. */
export type AgentSpend = Omit<RunSpend, 'agentId' | 'runtime'> & { runtime?: Runtime }

/** Spend nobody can say. Hermes gives no number of runs, so its unknown spend counts as one. */
export const UNKNOWN_SPEND: AgentSpend = { knownUsd: 0, unknownRuns: 1, basis: 'unknown' }

/**
 * Left out of the query: Hermes keeps its costs per session (`profileSpendInWindow`), and the amount on a Hermes run is
 * only a part of its session's. Counting both would count that part twice.
 */
const SESSION_COST_RUNTIMES = RuntimeSchema.options.filter((name) => isHermesRuntime(name))

const list = (values: readonly string[]) => values.map(() => '?').join(', ')

const RowSchema = z.object({
  profile: z.string(),
  runtime: RuntimeSchema,
  known_usd: z.number().nonnegative(),
  priced: z.int(),
  estimated: z.int(),
  unknown_runs: z.int(),
})

const basisOf = (priced: boolean, estimated: boolean, unknownRuns: number): CostKind =>
  estimated ? 'estimated' : !priced && unknownRuns > 0 ? 'unknown' : 'reported'

/** Spend of the runs that started in [from, to] (epoch ms), one row per agent, whichever engines it had. */
export function runSpendInWindow(sqlite: DatabaseSync, from: number, to: number): RunSpend[] {
  const { unknown, estimated } = CostKindSchema.enum
  const rows = z.array(RowSchema).parse(
    sqlite
      .prepare(
        `WITH own AS (
           SELECT profile, runtime, started_at, cost_usd, cost_kind,
                  cost_usd IS NOT NULL AND cost_kind IS NOT ? AS priced,
                  status IN (${list(terminalStatuses)}) AS ended
           FROM runs
           WHERE started_at >= ? AND started_at <= ? AND runtime NOT IN (${list(SESSION_COST_RUNTIMES)}))
         SELECT profile, runtime,
                TOTAL(CASE WHEN priced THEN cost_usd END) AS known_usd,
                SUM(priced) AS priced,
                SUM(priced AND cost_kind IS ?) AS estimated,
                SUM(ended AND NOT priced) AS unknown_runs
         FROM own GROUP BY profile, runtime ORDER BY profile, MAX(started_at), runtime`,
      )
      .all(
        unknown,
        ...terminalStatuses,
        new Date(from).toISOString(),
        new Date(to).toISOString(),
        ...SESSION_COST_RUNTIMES,
        estimated,
      ),
  )
  // Rows come oldest engine first, so the last one of an agent names its newest run's.
  return [...Map.groupBy(rows, (row) => row.profile)].map(([agentId, mine]) => {
    const unknownRuns = mine.reduce((total, row) => total + row.unknown_runs, 0)
    return {
      agentId,
      runtime: mine.at(-1)!.runtime,
      knownUsd: mine.reduce((total, row) => total + row.known_usd, 0),
      unknownRuns,
      basis: basisOf(
        mine.some((row) => row.priced > 0),
        mine.some((row) => row.estimated > 0),
        unknownRuns,
      ),
    }
  })
}

/**
 * The one spend of every agent: Hermes's sessions (`null` = unknown) and the runs of the other engines. An agent in
 * neither spent nothing, and that is known. An agent in both, because its id changed hands, keeps both.
 */
export function mergeSpend(
  hermes: Record<string, number | null>,
  own: RunSpend[],
  agentIds: string[],
): Record<string, AgentSpend> {
  const runs = new Map(own.map((item) => [item.agentId, item]))
  const ids = new Set([...agentIds, ...Object.keys(hermes), ...runs.keys()])
  return Object.fromEntries(
    [...ids].map((id): [string, AgentSpend] => {
      const session = Object.hasOwn(hermes, id) ? hermes[id]! : 0
      const sessions: AgentSpend =
        session === null ? UNKNOWN_SPEND : { knownUsd: session, unknownRuns: 0, basis: 'reported' }
      const mine = runs.get(id)
      if (!mine) return [id, sessions]
      const knownUsd = sessions.knownUsd + mine.knownUsd
      const unknownRuns = sessions.unknownRuns + mine.unknownRuns
      // $0 counts as an amount only where a source said so: not Hermes's $0 beside runs that all lack one, and not the
      // $0 of runs that may all be open beside unknown sessions.
      const priced =
        knownUsd > 0 ||
        mine.basis === 'estimated' ||
        (mine.basis === 'reported' && session !== null)
      return [
        id,
        {
          runtime: mine.runtime,
          knownUsd,
          unknownRuns,
          basis: basisOf(priced, mine.basis === 'estimated', unknownRuns),
        },
      ]
    }),
  )
}
