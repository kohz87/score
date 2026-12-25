import {
  AgentStyleSchema,
  AgentSummarySchema,
  OfferedShapes,
  type AgentStyle,
  type AgentSummary,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { Ingest } from '../hub/ingest.ts'
import { AgentDetailSchema, type AgentDetail } from '@score/contract'
import { engineOf, isRemovedAgent } from '../engines/engine-of.ts'
import { withInheritance } from './team-rules.ts'
import { applyLifecycle } from './agent-lifecycle.ts'
import { getCodingAgent, isCodingAgent } from '../runtimes/coding/store.ts'

// Decision 184: an agent without a chosen look gets one of the nine shapes Score offers.
const defaultShapes = OfferedShapes
const colors = ['#6B4EFF', '#19C39A', '#FFB61E', '#FF6B8A'] as const
export function defaultAgentStyle(index: number): AgentStyle {
  return {
    color: colors[index % colors.length]!,
    shape: defaultShapes[index % defaultShapes.length]!,
  }
}
import { syncTeamRoomMembers } from './team-room.ts'
const DetailRowSchema = z.object({ detail: z.string() })
const StyleRowSchema = z.object({
  color: AgentStyleSchema.shape.color,
  shape: AgentStyleSchema.shape.shape,
})
export function readAgent(sqlite: DatabaseSync, id: string): AgentDetail | null {
  const row = sqlite.prepare('SELECT detail FROM agents_proj WHERE id = ?').get(id)
  if (!row) return null
  const stored = JSON.parse(DetailRowSchema.parse(row).detail) as object
  // Read now, not from the row: rows from before RT.R1b have none, and an engine can be turned off by an update.
  return AgentDetailSchema.parse({ ...stored, engine: engineOf(sqlite, id) })
}
/** Id and display name of every projected agent: what Reports needs, without asking Hermes. */
export function readAgentNames(sqlite: DatabaseSync): { id: string; name: string }[] {
  return sqlite
    .prepare(
      `SELECT id, COALESCE(json_extract(detail, '$.name'), id) AS name FROM agents_proj
       WHERE COALESCE(json_extract(detail, '$.lifecycle.state'), 'ready') NOT IN ('removed', 'deleting')
       ORDER BY id`,
    )
    .all()
    .map((row) => z.object({ id: z.string(), name: z.string() }).parse(row))
}
/**
 * The saved style of an agent, wherever it lives: a coding agent's own row, else the Hermes override. Everything that
 * rebuilds a projection from a fetched list (a refresh that started before a save) takes this as authoritative.
 */
export function readAgentStyle(sqlite: DatabaseSync, id: string): AgentStyle | null {
  const coding = getCodingAgent(sqlite, id)
  if (coding) return AgentStyleSchema.parse(coding.style)
  const row = sqlite.prepare('SELECT color, shape FROM agent_styles WHERE agent_id = ?').get(id)
  return row ? AgentStyleSchema.parse(StyleRowSchema.parse(row)) : null
}
/**
 * Writes the style of an agent where it lives: a coding agent in its own row, a Hermes profile in `agent_styles`.
 * (The `look`, `pack_rev` and `pack_meta` columns of both tables are unused from 11.11; see migration 0087.)
 */
export function writeAgentStyle(
  sqlite: DatabaseSync,
  agentId: string,
  style: AgentStyle,
  now: string,
): void {
  if (isCodingAgent(sqlite, agentId)) {
    sqlite
      .prepare('UPDATE coding_agents SET color = ?, shape = ? WHERE id = ?')
      .run(style.color, style.shape, agentId)
    return
  }
  sqlite
    .prepare(
      `INSERT INTO agent_styles (agent_id, color, shape, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET color = excluded.color, shape = excluded.shape, updated_at = excluded.updated_at`,
    )
    .run(agentId, style.color, style.shape, now)
}
export function storeAgent(sqlite: DatabaseSync, raw: AgentDetail): void {
  const agent = applyLifecycle(sqlite, withInheritance(sqlite, raw))
  sqlite
    .prepare(
      'INSERT INTO agents_proj (id, detail) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET detail = excluded.detail',
    )
    .run(agent.id, JSON.stringify(AgentDetailSchema.parse(agent)))
}
export async function reconcileAgents(
  ingest: Pick<Ingest, 'submit'>,
  details: AgentDetail[],
): Promise<void> {
  const agents = z.array(AgentDetailSchema).parse(details)
  await ingest.submit({
    source: 'agents',
    identity: randomUUID(),
    apply({ sqlite, now }) {
      const events = agents.flatMap((detail) => {
        // The list may be older than the removal: writing it would bring the agent back for good.
        if (isRemovedAgent(sqlite, detail.id)) return []
        const agent = applyLifecycle(
          sqlite,
          AgentDetailSchema.parse({
            ...detail,
            engine: engineOf(sqlite, detail.id),
            style: readAgentStyle(sqlite, detail.id) ?? detail.style,
          }),
        )
        const previous = readAgent(sqlite, agent.id)
        if (JSON.stringify(previous) === JSON.stringify(withInheritance(sqlite, agent))) return []
        storeAgent(sqlite, agent)
        const summary = AgentSummarySchema.parse(agent)
        return JSON.stringify(previous && AgentSummarySchema.parse(previous)) ===
          JSON.stringify(summary)
          ? []
          : [{ type: 'agent.updated' as const, data: summary }]
      })
      // The team room's members follow the team (an added, removed or renamed agent changes the projection).
      return events.length ? [...events, ...syncTeamRoomMembers(sqlite, now)] : events
    },
  })
}
export function updateProjectedAgent(sqlite: DatabaseSync, summary: AgentSummary): AgentSummary {
  let safe = AgentSummarySchema.parse({
    ...summary,
    engine: engineOf(sqlite, summary.id),
    style: readAgentStyle(sqlite, summary.id) ?? summary.style,
  })
  const previous = readAgent(sqlite, summary.id)
  if (previous)
    safe = AgentSummarySchema.parse(
      applyLifecycle(sqlite, { ...previous, ...safe, model: previous.model }),
    )
  if (previous)
    storeAgent(sqlite, {
      ...previous,
      ...safe,
      // A summary without a model keeps the detail's known one; a new model keeps its known source.
      model: safe.model
        ? { via: 'Hermes configuration', fallback: null, ...previous.model, ...safe.model }
        : previous.model,
    })
  return safe
}
