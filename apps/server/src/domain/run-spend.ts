// What runs cost in a window, per agent and for every engine (RT-runtime.md 6.1). An amount never stands alone: beside
// what is known goes the number of runs nobody has an amount for.
import { CostKindSchema, RuntimeSchema, type CostKind, type Runtime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isHermesRuntime } from '../engines/engine-of.ts'
import { terminalStatuses } from './engine/run-records.ts'

export interface RunSpend {
  agentId: string
  /** Of the agent's newest run in the window; absent when this version knows none of its runtimes. */
  runtime?: Runtime
  /** The sum of the runs with an amount; 0 without any. */
  knownUsd: number
  /** Runs without an amount, still open ones left out. */
  unknownRuns: number
  /** Runs still open (running, queued or waiting) without an amount so far: not unknown, and never left unsaid. */
  openRuns: number
  /** `unknown`: runs lack an amount and none has one; `estimated`: any amount is; else `reported`. */
  basis: CostKind
}

/** One agent's spend from both sources. `runtime` is the engine of an agent that isn't Hermes's, when it has runs. */
export type AgentSpend = Omit<RunSpend, 'agentId'>

/** Spend nobody can say. Hermes gives no number of runs, so its unknown spend counts as one. */
export const UNKNOWN_SPEND: AgentSpend = {
  knownUsd: 0,
  unknownRuns: 1,
  openRuns: 0,
  basis: 'unknown',
}

/** Whether a stored run is in the report: the rows, their runs and their spend all ask this one question. */
export type CountsRun = (agentId: string, runtime: string) => boolean

/**
 * Left out of the query: Hermes keeps its costs per session (`profileSpendInWindow`), and the amount on a Hermes run is
 * only a part of its session's. Counting both would count that part twice.
 */
const SESSION_COST_RUNTIMES = RuntimeSchema.options.filter((name) => isHermesRuntime(name))

const list = (values: readonly string[]) => values.map(() => '?').join(', ')

const RowSchema = z.object({
  profile: z.string(),
  // Any text: a run of a runtime this version doesn't know must not fail the report.
  runtime: z.string(),
  runs: z.int(),
  known_usd: z.number().nonnegative(),
  priced: z.int(),
  estimated: z.int(),
  unknown_runs: z.int(),
  open_runs: z.int(),
})

const basisOf = (priced: boolean, estimated: boolean, missingRuns: number): CostKind =>
  estimated ? 'estimated' : !priced && missingRuns > 0 ? 'unknown' : 'reported'

/** What a run of an unrecognised runtime cost can't be told, whatever is stored on it. */
function readable(row: z.infer<typeof RowSchema>) {
  const runtime = RuntimeSchema.safeParse(row.runtime).data
  return runtime
    ? { ...row, runtime }
    : { known_usd: 0, priced: 0, estimated: 0, unknown_runs: row.runs, open_runs: 0, runtime }
}

/** Spend of the runs that started in [from, to] (epoch ms), one row per agent, whichever engines it had. */
export function runSpendInWindow(
  sqlite: DatabaseSync,
  from: number,
  to: number,
  counts: CountsRun = () => true,
): RunSpend[] {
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
         SELECT profile, runtime, COUNT(*) AS runs,
                TOTAL(CASE WHEN priced THEN cost_usd END) AS known_usd,
                SUM(priced) AS priced,
                SUM(priced AND cost_kind IS ?) AS estimated,
                SUM(ended AND NOT priced) AS unknown_runs,
                SUM(NOT ended AND NOT priced) AS open_runs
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
  const counted = rows.filter((row) => counts(row.profile, row.runtime))
  // Rows come oldest engine first, so the last one of an agent names its newest run's.
  return [...Map.groupBy(counted, (row) => row.profile)].map(([agentId, stored]) => {
    const mine = stored.map(readable)
    const unknownRuns = mine.reduce((total, row) => total + row.unknown_runs, 0)
    const openRuns = mine.reduce((total, row) => total + row.open_runs, 0)
    const runtime = mine.findLast((row) => row.runtime)?.runtime
    return {
      agentId,
      ...(runtime ? { runtime } : {}),
      knownUsd: mine.reduce((total, row) => total + row.known_usd, 0),
      unknownRuns,
      openRuns,
      basis: basisOf(
        mine.some((row) => row.priced > 0),
        mine.some((row) => row.estimated > 0),
        unknownRuns + openRuns,
      ),
    }
  })
}

/** What Score itself knows about the agents beside their spend. */
export interface SpendContext {
  /** Hermes runs per agent in the window: an id Hermes gives no figure for spent something nobody can say. */
  hermesRuns?: ReadonlyMap<string, number>
  /** The runtime of each live agent: its row keeps its own engine, whoever ran under the id before. */
  runtimes?: ReadonlyMap<string, string>
}

function sessionSpend(figure: number | null | undefined, hermesRuns: number): AgentSpend {
  if (figure === null) return UNKNOWN_SPEND
  if (figure === undefined && hermesRuns > 0) return { ...UNKNOWN_SPEND, unknownRuns: hermesRuns }
  return { knownUsd: figure ?? 0, unknownRuns: 0, openRuns: 0, basis: 'reported' }
}

/**
 * The one spend of every agent: Hermes's sessions (`null` = unknown) and the runs of the other engines. An agent in
 * neither, without Hermes runs, spent nothing, and that is known. An agent in both, because its id changed hands, keeps
 * both.
 */
export function mergeSpend(
  hermes: Record<string, number | null>,
  own: RunSpend[],
  agentIds: string[],
  { hermesRuns = new Map(), runtimes = new Map() }: SpendContext = {},
): Record<string, AgentSpend> {
  const runs = new Map(own.map((item) => [item.agentId, item]))
  const ids = new Set([...agentIds, ...Object.keys(hermes), ...runs.keys(), ...hermesRuns.keys()])
  return Object.fromEntries(
    [...ids].map((id): [string, AgentSpend] => {
      const figure = Object.hasOwn(hermes, id) ? hermes[id] : undefined
      const sessions = sessionSpend(figure, hermesRuns.get(id) ?? 0)
      const mine = runs.get(id)
      const engine = RuntimeSchema.safeParse(runtimes.get(id) ?? mine?.runtime).data
      const named =
        engine && !isHermesRuntime(engine) && (mine || sessions.unknownRuns > 0)
          ? { runtime: engine }
          : {}
      if (!mine) return [id, { ...sessions, ...named }]
      const knownUsd = sessions.knownUsd + mine.knownUsd
      const unknownRuns = sessions.unknownRuns + mine.unknownRuns
      // $0 counts as an amount only where a run said so: not Hermes's $0 beside runs that all lack one.
      const priced = knownUsd > 0 || mine.basis !== 'unknown'
      const { openRuns } = mine
      const basis = basisOf(priced, mine.basis === 'estimated', unknownRuns + openRuns)
      return [id, { ...named, knownUsd, unknownRuns, openRuns, basis }]
    }),
  )
}
