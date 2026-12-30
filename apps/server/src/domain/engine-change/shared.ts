import { AgentSummarySchema, type Engine, type EngineChanged } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isHermesRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { forgetCliSessions } from '../../runtimes/coding/engine-change.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { readAgent } from '../agents.ts'
import { setChatModel } from '../chat-models.ts'
import { readRoom, roomChanged, roomRow } from '../rooms.ts'
import { syncTeamRoomMembers } from '../team-room.ts'
import { markChange } from './points.ts'
import { profileSide } from './profile-rows.ts'

// What every change of engine does, whichever two they are: between Codex and Score, the move from Hermes and the way back.

/** Refuses while something is in the way. Is it only work that isn't finished, then waiting is all it takes. */
export function refuseBlocked<T extends { kind: string }>(
  blockers: readonly T[],
  {
    shown = blockers,
    sentence = 'This agent still has work that the new engine can’t do.',
  }: { shown?: readonly T[]; sentence?: string } = {},
): void {
  if (blockers.length === 0) return
  const details = { blockers: shown }
  throw blockers.every(({ kind }) => kind === 'run')
    ? new HttpError(409, 'agent_busy', 'This agent is working. Try again when it is done.', details)
    : new HttpError(409, 'engine_change_blocked', sentence, details)
}

/** Everything that lets the agent do more than a new one may, on either engine. Tells what there was. */
export function dropRights(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
): Pick<EngineChanged, 'reset' | 'screenOff'> {
  const reset: EngineChanged['reset'] = []
  const profile = profileSide(sqlite, agentId)
  if (profile?.network) reset.push('network')
  if (profile && profile.sandbox !== 'docker') reset.push('sandbox')
  const removed = (sql: string) => Number(sqlite.prepare(sql).run(agentId).changes) > 0
  const granted =
    sqlite
      .prepare('SELECT 1 FROM score_grants WHERE agent_id = ? AND ended_at IS NULL LIMIT 1')
      .get(agentId) !== undefined
  endGrants(sqlite, { agentId }, now)
  // "Without asking" for this agent was said about the other engine's tools. What it may never do stays.
  const allowed = removed(
    "DELETE FROM agent_rule_overrides WHERE agent_id = ? AND kind = 'without_go_ahead'",
  )
  if (granted || allowed) reset.push('grants')
  // The outside servers, and Score's own tools with the token that opens them.
  const switched =
    sqlite
      .prepare(
        `SELECT 1 FROM mcp_access WHERE agent_id = ? AND (enabled = 1 OR writes_enabled = 1 OR token_hash IS NOT NULL)`,
      )
      .get(agentId) !== undefined
  removed('DELETE FROM mcp_access WHERE agent_id = ?')
  if (removed('DELETE FROM mcp_server_agents WHERE agent_id = ?') || switched)
    reset.push('mcp_servers')
  return { reset, ...(profile?.screen || profile?.desktop ? { screenOff: true } : {}) }
}

/** Chats that went on with a session of Hermes stop doing so: neither engine has such sessions. */
function endOutsideSessions(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
): DomainEventDraft[] {
  const rooms = sqlite
    .prepare("SELECT room_id FROM room_sessions WHERE agent_id = ? AND mode = 'same_session'")
    .all(agentId) as { room_id: string }[]
  return rooms.flatMap(({ room_id }) => {
    const before = readRoom(sqlite, room_id, roomRow(sqlite, room_id).updated_at)
    sqlite
      .prepare(
        `UPDATE room_sessions SET mode = 'new_session', summary = NULL, summary_sent = 1
         WHERE room_id = ? AND agent_id = ?`,
      )
      .run(room_id, agentId)
    return roomChanged(sqlite, room_id, now, before)
  })
}

/** The end of every change, once the agent's rows say `to`: no session of the old engine is used again, and everybody hears it. */
export function settleChange(
  sqlite: DatabaseSync,
  { agentId, from, to }: { agentId: string; from: Engine; to: Engine },
  now: string,
): DomainEventDraft[] {
  markChange(sqlite, { agentId, from, to }, now)
  forgetCliSessions(sqlite, agentId)
  const drafts = endOutsideSessions(sqlite, agentId, now)
  // A model chosen for a chat is one of the engine it was chosen on. An effort is checked at the next turn.
  for (const { room_id } of sqlite
    .prepare('SELECT room_id FROM chat_models WHERE agent_id = ?')
    .all(agentId) as { room_id: string }[])
    drafts.push(...setChatModel(sqlite, room_id, agentId, null, now).drafts)
  // On the wire an agent of Hermes has no runtime: null takes the field out.
  const wire = JSON.stringify({ runtime: isHermesRuntime(to) ? null : to })
  sqlite
    .prepare('UPDATE agents_proj SET detail = json_patch(detail, ?) WHERE id = ?')
    .run(wire, agentId)
  const shown = readAgent(sqlite, agentId)
  if (shown) drafts.push({ type: 'agent.updated', data: AgentSummarySchema.parse(shown) })
  drafts.push(...syncTeamRoomMembers(sqlite, now))
  return drafts
}
