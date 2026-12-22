import {
  AgentSummarySchema,
  CODING_INSTRUCTIONS_MAX,
  type EngineChanged,
  type ModelChoice,
} from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isCodingRuntime } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { codingSide, enterCoding, forgetCliSessions } from '../../runtimes/coding/engine-change.ts'
import { endGrants } from '../../runtimes/score/grants.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { defaultAgentStyle, readAgent, readAgentStyle, writeAgentStyle } from '../agents.ts'
import { setChatModel } from '../chat-models.ts'
import { providerRef } from '../model-provider-ref.ts'
import { readRoom, roomChanged, roomRow } from '../rooms.ts'
import { syncTeamRoomMembers } from '../team-room.ts'
import { blockersOf, shownBlockers } from './blockers.ts'
import { markChange } from './points.ts'
import { changeableFrom, textDigest, type ChangeableEngine } from './preview.ts'
import { oneText, profileSide, restProfile, writeProfile } from './profile-rows.ts'

export interface ChangeRequest {
  agentId: string
  to: ChangeableEngine
  model?: ModelChoice | undefined
  /** `folderAfter` as the caller read it, and the checked real path: a check needs the disk, which no transaction waits for. */
  folder: { stored: string | null; real: string | null }
  /** `instructions.digest` of the preview; the route asks for it. */
  instructionsDigest?: string | undefined
}

/** What both sides say about the agent, and what counts on the new engine. */
function sides(sqlite: DatabaseSync, agentId: string, to: ChangeableEngine) {
  const profile = profileSide(sqlite, agentId)
  const coding = codingSide(sqlite, agentId)
  if (isCodingRuntime(to)) {
    // The coding program's row rested meanwhile, so the profile is always the newer one.
    const { name, role, workspace, text } = profile!
    return {
      next: { name, role, workspace: workspace ?? coding?.workspace ?? null, text },
      profile,
      coding,
    }
  }
  // When it left, the row got the profile's values. One that differs now was changed there since, and is the newer one.
  const { name, role, workspace, text } = coding!
  // A profile without a folder has no shell and no file tools: that was the person's choice for this engine. The other
  // engine can't do without one, so the row's folder says nothing about it.
  const folder = profile && profile.workspace === null ? null : workspace
  return { next: { name, role, workspace: folder, text }, profile, coding }
}

/** The folder the agent would work in after the change; null: it has none, and Codex needs one made. */
export const folderAfter = (
  sqlite: DatabaseSync,
  agentId: string,
  to: ChangeableEngine,
): string | null => {
  changeableFrom(sqlite, agentId, to)
  return sides(sqlite, agentId, to).next.workspace
}

/** Everything that lets the agent do more than a new one may, on either engine. Tells what there was. */
function dropRights(sqlite: DatabaseSync, agentId: string, now: string): EngineChanged['reset'] {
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
  return reset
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

/**
 * Gives the agent its other engine, in the caller's transaction. Everything is read again here: what stood in the way, both
 * sides and the folder may have changed since the person looked.
 */
export function changeEngine(
  sqlite: DatabaseSync,
  { agentId, to, model, folder, instructionsDigest }: ChangeRequest,
  now: string,
): { drafts: DomainEventDraft[]; changed: EngineChanged } {
  const from = changeableFrom(sqlite, agentId, to)
  const blockers = blockersOf(sqlite, agentId, to)
  if (blockers.length > 0) {
    const details = { blockers: shownBlockers(blockers) }
    throw blockers.every(({ kind }) => kind === 'run')
      ? new HttpError(
          409,
          'agent_busy',
          'This agent is working. Try again when it is done.',
          details,
        )
      : new HttpError(
          409,
          'engine_change_blocked',
          'This agent still has work that the new engine can’t do.',
          details,
        )
  }
  const { next, profile, coding } = sides(sqlite, agentId, to)
  if (next.workspace !== folder.stored)
    throw new HttpError(409, 'conflict', 'This agent was changed meanwhile. Try again.')

  if (
    isCodingRuntime(to) &&
    instructionsDigest !== undefined &&
    textDigest(next.text) !== instructionsDigest
  )
    throw new HttpError(
      409,
      'instructions_changed',
      'Personality or instructions were changed meanwhile. Read the text again, then change the engine.',
    )

  const other = isCodingRuntime(to) ? coding : profile
  const shownName = lifecycleOf(sqlite, agentId)?.display_name != null
  const differ = {
    // A name given on the agent's page is shown on every engine, before either side's own.
    name: !shownName && other?.name !== next.name,
    role: other?.role !== next.role,
    workspace: (isCodingRuntime(to) ? profile?.workspace : coding?.workspace) !== other?.workspace,
    instructions: other?.text !== next.text,
  }
  const keptOwnFolder = !isCodingRuntime(to) && profile?.workspace === null
  const keptTheirs = isCodingRuntime(to) && profile?.workspace === null
  const taken: EngineChanged['taken'] =
    other === null
      ? []
      : (['name', 'role', 'workspace', 'instructions'] as const)
          .filter((field) => differ[field])
          .map((field) => ({
            field,
            from: field === 'workspace' && (keptOwnFolder || keptTheirs) ? to : from,
          }))

  const style =
    readAgentStyle(sqlite, agentId) ?? readAgent(sqlite, agentId)?.style ?? defaultAgentStyle(0)
  const reset = dropRights(sqlite, agentId, now)
  if (isCodingRuntime(to)) {
    const bytes = Buffer.byteLength(next.text)
    if (bytes > CODING_INSTRUCTIONS_MAX)
      throw new HttpError(
        422,
        'instructions_too_long',
        `Personality and instructions are ${bytes} bytes together. Codex takes ${CODING_INSTRUCTIONS_MAX} at most, so shorten them first.`,
        { bytes, limit: CODING_INSTRUCTIONS_MAX },
      )
    if (folder.real === null) throw new Error('A coding agent needs a folder')
    restProfile(sqlite, agentId, to, now)
    const { made } = enterCoding(
      sqlite,
      agentId,
      { ...next, workspace: folder.real, runtime: to, style },
      now,
    )
    if (made) reset.push('access')
  } else {
    if (!model) throw new HttpError(422, 'model_missing', 'Choose a model for this agent.')
    if (providerRef(sqlite, model.providerId) === null)
      throw new HttpError(422, 'provider_missing', 'Choose one of your providers.')
    const text = profile && oneText(sqlite, agentId) === next.text ? null : next.text
    writeProfile(sqlite, agentId, { ...next, engine: to, workspace: folder.real, model, text }, now)
  }
  writeAgentStyle(sqlite, agentId, style, now)

  markChange(sqlite, { agentId, from, to }, now)
  forgetCliSessions(sqlite, agentId)
  const drafts = endOutsideSessions(sqlite, agentId, now)
  // A model chosen for a chat is one of the engine it was chosen on. An effort is checked at the next turn.
  for (const { room_id } of sqlite
    .prepare('SELECT room_id FROM chat_models WHERE agent_id = ?')
    .all(agentId) as { room_id: string }[])
    drafts.push(...setChatModel(sqlite, room_id, agentId, null, now).drafts)
  sqlite
    .prepare("UPDATE agents_proj SET detail = json_set(detail, '$.runtime', ?) WHERE id = ?")
    .run(to, agentId)
  const shown = readAgent(sqlite, agentId)
  if (shown) drafts.push({ type: 'agent.updated', data: AgentSummarySchema.parse(shown) })
  drafts.push(...syncTeamRoomMembers(sqlite, now))
  return { drafts, changed: { engine: to, reset, taken } }
}
