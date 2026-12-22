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

/**
 * The runtime an agent id is stored with. A `coding_agents` row decides, also after it was removed, unless a Hermes agent
 * took the id since: Score allowed that until RT.R1b, and such an agent must keep working. The signs of it are a profile
 * Score made and hasn't removed, or a projection without a coding runtime (removing a coding agent deletes its own). A
 * lifecycle row without an operation is no sign: renaming a coding agent writes one too.
 */
export function runtimeOfAgent(sqlite: DatabaseSync, agentId: string): string {
  const row = sqlite
    .prepare(
      `SELECT c.runtime, c.removed_at IS NOT NULL AND (
         EXISTS (SELECT 1 FROM agent_lifecycle l
                 WHERE l.agent_id = c.id AND l.state != 'removed' AND l.operation_id IS NOT NULL)
         OR EXISTS (SELECT 1 FROM agents_proj p
                    WHERE p.id = c.id AND COALESCE(json_extract(p.detail, '$.runtime'), 'hermes') = 'hermes')
       ) AS reused FROM coding_agents c WHERE c.id = ?`,
    )
    .get(agentId) as { runtime: string; reused: number } | undefined
  return row === undefined || row.reused === 1 ? 'hermes' : row.runtime
}

/** The agent's engine; null for an agent of an engine this version doesn't run. */
export const engineOf = (sqlite: DatabaseSync, agentId: string): Engine | null =>
  engineOfRuntime(runtimeOfAgent(sqlite, agentId))

/** Whether a coding agent runs the id, whatever its program and also after it was removed. */
export const isCodingId = (sqlite: DatabaseSync, agentId: string): boolean =>
  isCodingRuntime(runtimeOfAgent(sqlite, agentId))

/** Whether a coding agent holds the id or ever did: nothing new may be made on it, whoever runs it now. */
export const isCodingIdTaken = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite.prepare('SELECT 1 FROM coding_agents WHERE id = ?').get(agentId) !== undefined
