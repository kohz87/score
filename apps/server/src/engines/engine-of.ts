import {
  CodingRuntimeSchema,
  ENGINE_CAPABILITIES,
  OfferedCodingRuntimeSchema,
  type CodingRuntime,
  type Engine,
  type EngineCapabilities,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { SHARED_DESK } from '../desks/types.ts'

// Who runs an agent (RT-runtime.md 2.2). `engineOf` is the only place that decides it, and the helpers below are the only
// places that read a runtime name as "Hermes" or "a coding program" (scripts/engine-comparisons.test.mjs lists the rest).

const CODING: ReadonlySet<unknown> = new Set(CodingRuntimeSchema.options)
const OFFERED: ReadonlySet<unknown> = new Set(OfferedCodingRuntimeSchema.options)

/** A runtime name of a coding program, one this version no longer runs included. */
export const isCodingRuntime = (value: unknown): value is CodingRuntime => CODING.has(value)

/** For who has to name the engine an agent comes from or goes back to. */
export const HERMES = 'hermes' satisfies Engine

/** The program that searches the web for Score's own agents, when the person chose their ChatGPT plan (RT.R3-30). */
export const WEB_SEARCH_PROGRAM = 'codex' satisfies CodingRuntime

/** Hermes itself; an absent runtime means Hermes on the wire. */
export const isHermesRuntime = (value: string | null | undefined): boolean =>
  value === undefined || value === null || value === 'hermes'

/** The known coding runtimes as an SQL list, for `runtime IN …`: every value is a constant of the contract. */
export const CODING_RUNTIMES_SQL = `(${CodingRuntimeSchema.options.map((name) => `'${name}'`).join(', ')})`

/** The engine behind a runtime name; null when this version doesn't run it. */
export function engineOfRuntime(runtime: string | null | undefined): Engine | null {
  if (isHermesRuntime(runtime)) return 'hermes'
  if (runtime === 'score') return 'score'
  return OFFERED.has(runtime) ? (runtime as Engine) : null
}

/** What an agent of this engine calls its own folder, where that isn't the folder's real path. */
export const folderAlias = (engine: Engine | null): string | null =>
  engine === 'score' ? '/workspace' : null

/** An engine whose agents Score keeps itself. */
export type OwnEngine = Exclude<Engine, 'hermes'>
export const isOwnEngine = (engine: Engine): engine is OwnEngine => engine !== 'hermes'

/**
 * The signs that a Hermes agent holds the id: see `runtimeOfAgent`. `id` is an SQL column of a constant name. They say
 * nothing about an agent that was moved from Hermes (an open row in `hermes_copies`): its profile is still there and was made
 * by Score perhaps, but it is no agent of the team any more, also when it was removed without a row in `hermes_left`. That
 * row alone is no reason: a Hermes agent that was left in Hermes may hold the id of a removed coding agent.
 */
const heldByHermes = (id: string) => `((EXISTS (SELECT 1 FROM agent_lifecycle l
                 WHERE l.agent_id = ${id} AND l.state != 'removed' AND l.operation_id IS NOT NULL)
         OR EXISTS (SELECT 1 FROM agents_proj p
                    WHERE p.id = ${id} AND COALESCE(json_extract(p.detail, '$.runtime'), 'hermes') = 'hermes'))
         AND NOT EXISTS (SELECT 1 FROM hermes_copies m WHERE m.agent_id = ${id} AND m.returned_at IS NULL))`

/**
 * The runtime an agent id is stored with. A profile (RT.R2) that isn't removed decides alone; with the engine `hermes` it is
 * an agent that went back there (RT.R7), and a removed one of that kind says no more than no row. After that a `coding_agents`
 * row decides, also after it was removed, and then a removed profile; both unless a Hermes agent took the id since: Score
 * allowed that until RT.R1b, and such an agent must keep working. The signs of it are a profile Score made and hasn't
 * removed, or a projection without a coding runtime (removing a coding agent deletes its own). A lifecycle row without an
 * operation is no sign: renaming a coding agent writes one too.
 */
export function runtimeOfAgent(sqlite: DatabaseSync, agentId: string): string {
  const profile = sqlite
    .prepare(
      `SELECT a.engine, a.removed_at IS NOT NULL AS removed,
              a.removed_at IS NOT NULL AND ${heldByHermes('a.id')} AS reused
       FROM agent_profiles a WHERE a.id = ?`,
    )
    .get(agentId) as { engine: string; removed: number; reused: number } | undefined
  if (profile?.removed === 0) return profile.engine
  const row = sqlite
    .prepare(
      `SELECT c.runtime, c.removed_at IS NOT NULL AND ${heldByHermes('c.id')} AS reused
       FROM coding_agents c WHERE c.id = ?`,
    )
    .get(agentId) as { runtime: string; reused: number } | undefined
  if (row !== undefined) return row.reused === 1 ? 'hermes' : row.runtime
  // A removed profile keeps its engine too, so nothing about it is ever asked of a Hermes profile of the same name.
  return profile === undefined || profile.reused === 1 ? 'hermes' : profile.engine
}

/** The agent's engine; null for an agent of an engine this version doesn't run. */
export const engineOf = (sqlite: DatabaseSync, agentId: string): Engine | null =>
  engineOfRuntime(runtimeOfAgent(sqlite, agentId))

/** What the agent's engine can do; null for an engine this version doesn't run. */
export function capabilitiesOf(sqlite: DatabaseSync, agentId: string): EngineCapabilities | null {
  const engine = engineOf(sqlite, agentId)
  return engine === null ? null : ENGINE_CAPABILITIES[engine]
}

/** Who keeps what an agent remembers: Score, Score and its coding program each something, or Hermes. */
export function memoryKeptBy(
  sqlite: DatabaseSync,
  agentId: string,
): 'score' | 'program' | 'outside' {
  if (isCodingId(sqlite, agentId)) return 'program'
  return isHermesRuntime(runtimeOfAgent(sqlite, agentId)) ? 'outside' : 'score'
}

/** The agents of now that Score keeps itself, whoever runs them. */
export const ownAgentIds = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare(
      `SELECT id FROM agent_profiles WHERE removed_at IS NULL
       UNION SELECT id FROM coding_agents WHERE removed_at IS NULL ORDER BY id`,
    )
    .all()
    .map((row) => String(row['id']))

/** Whether runs of this runtime live in this process: then Score's own word that one ended is proof, a restart included. */
export const runsInProcess = (runtime: string | null | undefined): boolean =>
  engineOfRuntime(runtime) === 'score'

/** Whether the agent's tools run inside Score: it hands work on and leads without a capability in its text. */
export const actsInProcess = (sqlite: DatabaseSync, agentId: string): boolean =>
  engineOf(sqlite, agentId) === 'score'

/** Whether a coding agent runs the id, whatever its program and also after it was removed. */
export const isCodingId = (sqlite: DatabaseSync, agentId: string): boolean =>
  isCodingRuntime(runtimeOfAgent(sqlite, agentId))

/** The shared browser's desk goes by this id, with the person's sign-ins in its folder, so it can't be an agent's. */
export const isReservedId = (agentId: string): boolean => agentId === SHARED_DESK

/**
 * Whether a coding agent or a profile holds the id or ever did, or a Hermes agent that was left there, or Score itself:
 * nothing new may be made on it, whoever runs it now.
 */
export const isIdTaken = (sqlite: DatabaseSync, agentId: string): boolean =>
  isReservedId(agentId) ||
  sqlite
    .prepare(
      `SELECT 1 FROM coding_agents WHERE id = ?1 UNION ALL SELECT 1 FROM agent_profiles WHERE id = ?1
       UNION ALL SELECT 1 FROM hermes_left WHERE agent_id = ?1`,
    )
    .get(agentId) !== undefined

/**
 * Whether the agent was left in Hermes (RT.R7-4): it keeps its engine, for its old runs, and is no agent of the team. One that
 * was moved and then removed has a row there too, but that one is removed.
 */
export const isLeftInHermes = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM hermes_left h WHERE h.agent_id = ?
       AND NOT EXISTS (SELECT 1 FROM hermes_copies m WHERE m.agent_id = h.agent_id AND m.returned_at IS NULL)`,
    )
    .get(agentId) !== undefined

/** Whether a live profile gives the id to another engine than a coding one; its `coding_agents` row may still be there. */
export function hasLeftCoding(sqlite: DatabaseSync, agentId: string): boolean {
  const profile = sqlite
    .prepare('SELECT engine FROM agent_profiles WHERE id = ? AND removed_at IS NULL')
    .get(agentId) as { engine: string } | undefined
  return profile !== undefined && !isCodingRuntime(profile.engine)
}

/** Whether the agent's own row says it was removed, and no live agent holds the id. */
export function isRemovedProfile(sqlite: DatabaseSync, agentId: string): boolean {
  const removed = sqlite
    .prepare(
      `SELECT 1 FROM agent_profiles a WHERE a.id = ? AND a.removed_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM coding_agents c WHERE c.id = a.id AND c.removed_at IS NULL)`,
    )
    .get(agentId)
  return removed !== undefined && runtimeOfAgent(sqlite, agentId) !== 'hermes'
}

/**
 * Whether the id is one of a Score or coding agent that was removed: a row says so, no live row has the id and no Hermes
 * agent holds it. A list of agents read before the removal still names it.
 */
export function isRemovedAgent(sqlite: DatabaseSync, agentId: string): boolean {
  const held = sqlite
    .prepare(
      `SELECT COUNT(*) AS rows, COUNT(removed_at) AS removed
       FROM (SELECT removed_at FROM agent_profiles WHERE id = ?
             UNION ALL SELECT removed_at FROM coding_agents WHERE id = ?)`,
    )
    .get(agentId, agentId) as { rows: number; removed: number }
  return held.rows > 0 && held.rows === held.removed && runtimeOfAgent(sqlite, agentId) !== 'hermes'
}

/** The name the team showed for an agent that was removed; null for any other id. Its projection is gone. */
export function removedAgentName(sqlite: DatabaseSync, agentId: string): string | null {
  if (!isRemovedAgent(sqlite, agentId)) return null
  const { name } = sqlite
    .prepare(
      `SELECT COALESCE((SELECT display_name FROM agent_lifecycle WHERE agent_id = i.id),
                       (SELECT name FROM agent_profiles WHERE id = i.id),
                       (SELECT name FROM coding_agents WHERE id = i.id)) AS name
       FROM (SELECT ? AS id) i`,
    )
    .get(agentId) as { name: string }
  return name
}

/** The folder a coding agent works in by itself, as its settings write it; null: it is none. */
export function codingFolderOf(sqlite: DatabaseSync, agentId: string): string | null {
  const row = sqlite.prepare('SELECT workspace FROM coding_agents WHERE id = ?').get(agentId)
  return row === undefined ? null : String(row['workspace'])
}
