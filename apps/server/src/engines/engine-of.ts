import {
  CodingRuntimeSchema,
  OfferedCodingRuntimeSchema,
  type CodingRuntime,
  type Engine,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'

// Who runs an agent (RT-runtime.md 2.2). `engineOf` is the only place that decides it, and the helpers below are the only
// places that read a runtime name as "Hermes" or "a coding program" (scripts/engine-comparisons.test.mjs lists the rest).

const CODING: ReadonlySet<unknown> = new Set(CodingRuntimeSchema.options)
const OFFERED: ReadonlySet<unknown> = new Set(OfferedCodingRuntimeSchema.options)

/** A runtime name of a coding program, one this version no longer runs included. */
export const isCodingRuntime = (value: unknown): value is CodingRuntime => CODING.has(value)

/** Hermes itself; an absent runtime means Hermes on the wire. */
export const isHermesRuntime = (value: string | null | undefined): boolean =>
  value === undefined || value === null || value === 'hermes'

/** The known coding runtimes as an SQL list, for `runtime IN …`: every value is a constant of the contract. */
export const CODING_RUNTIMES_SQL = `(${CodingRuntimeSchema.options.map((name) => `'${name}'`).join(', ')})`

/** The engine behind a runtime name; null when this version doesn't run it. */
export function engineOfRuntime(runtime: string | null | undefined): Engine | null {
  if (isHermesRuntime(runtime)) return 'hermes'
  return OFFERED.has(runtime) ? (runtime as Engine) : null
}

/** The runtime an agent id is stored with. A `coding_agents` row decides, removed or not; an id without one is Hermes. */
export function runtimeOfAgent(sqlite: DatabaseSync, agentId: string): string {
  const row = sqlite.prepare('SELECT runtime FROM coding_agents WHERE id = ?').get(agentId) as
    { runtime: string } | undefined
  return row?.runtime ?? 'hermes'
}

/** The agent's engine; null for an agent of an engine this version doesn't run. */
export const engineOf = (sqlite: DatabaseSync, agentId: string): Engine | null =>
  engineOfRuntime(runtimeOfAgent(sqlite, agentId))

/** Whether the id belongs to a coding agent, whatever its program and also after it was removed. */
export const isCodingId = (sqlite: DatabaseSync, agentId: string): boolean =>
  isCodingRuntime(runtimeOfAgent(sqlite, agentId))
