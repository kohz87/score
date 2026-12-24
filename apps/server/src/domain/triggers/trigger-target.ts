import type { DatabaseSync } from 'node:sqlite'
import { ENGINE_CAPABILITIES } from '@score/contract'
import { engineOf, isIdTaken, isLeftInHermes, isRemovedAgent } from '../../engines/engine-of.ts'
import { engineLabel } from '../../engines/labels.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { readAgent } from '../agents.ts'
import { teamRoomId } from '../team-room.ts'
import { directChat } from '../work/direct-chat.ts'

// Who gets a trigger's calls (RT.U3-16): one agent, or a team. A target that is gone takes no calls and says why; nobody else
// gets them instead.

export interface TargetIds {
  agent_id: string | null
  /** With no agent either: the first (everyone) team. */
  team_room_id: string | null
}

const AGENT_GONE = 'The agent of this trigger is gone.'

function agentProblem(sqlite: DatabaseSync, agentId: string): string | null {
  if (isLeftInHermes(sqlite, agentId)) return 'The agent of this trigger was left in Hermes.'
  const state =
    lifecycleOf(sqlite, agentId)?.state ?? readAgent(sqlite, agentId)?.lifecycle?.state ?? null
  if (state === 'removed' || state === 'deleting' || isRemovedAgent(sqlite, agentId))
    return AGENT_GONE
  // Nobody ever had this id. An agent Score keeps itself is known by its own row, before it is in the list of the team too.
  if (state === null && readAgent(sqlite, agentId) === null && !isIdTaken(sqlite, agentId))
    return AGENT_GONE
  const engine = engineOf(sqlite, agentId)
  if (engine === null) return 'The program that runs this trigger’s agent is turned off.'
  if (!ENGINE_CAPABILITIES[engine].outside)
    return `${engineLabel(engine)} works for you only, so other apps can’t start its work.`
  const chat = sqlite
    .prepare("SELECT archived FROM rooms WHERE kind = 'direct' AND lead_agent_id = ?")
    .get(agentId)
  return chat?.['archived'] ? 'The chat of this trigger’s agent is archived.' : null
}

function teamProblem(sqlite: DatabaseSync, roomId: string): string | null {
  const room = sqlite.prepare('SELECT role, archived FROM rooms WHERE id = ?').get(roomId)
  if (room?.['role'] !== 'team') return 'The team of this trigger was deleted.'
  return room['archived'] ? 'The team of this trigger is archived.' : null
}

/** Why the trigger's calls are refused now, or null. What ends by itself (an agent being set up, a pause) is no reason. */
export function targetProblem(sqlite: DatabaseSync, target: TargetIds): string | null {
  if (target.agent_id !== null) return agentProblem(sqlite, target.agent_id)
  // With neither, the first team; a Score without one yet isn't ready, which is no problem of the trigger.
  const team = target.team_room_id ?? teamRoomId(sqlite)
  return team ? teamProblem(sqlite, team) : null
}

/** The room a call starts its job in; an agent's chat is made on first use. Throws, before it writes, when nobody takes it. */
export function targetRoom(
  sqlite: DatabaseSync,
  target: TargetIds,
  now: string,
  drafts: DomainEventDraft[],
): string {
  const problem = targetProblem(sqlite, target)
  if (problem !== null)
    throw new HttpError(409, 'target_gone', `${problem} Nothing was started.`, { notice: problem })
  if (target.agent_id !== null) return directChat(sqlite, target.agent_id, now, drafts)
  const team = target.team_room_id ?? teamRoomId(sqlite)
  if (!team) throw new HttpError(503, 'not_ready', 'Score has no team room yet.')
  return team
}

/** What a person may choose now. */
export function assertTarget(sqlite: DatabaseSync, target: TargetIds, reportsBack: boolean): void {
  const { agent_id: agentId, team_room_id: teamId } = target
  if (teamId !== null && teamProblem(sqlite, teamId) !== null)
    throw new HttpError(400, 'bad_request', 'Choose one of your teams.')
  if (agentId === null) return
  const problem = agentProblem(sqlite, agentId)
  if (problem !== null)
    throw new HttpError(
      400,
      'bad_request',
      problem === AGENT_GONE ? 'Choose one of your agents.' : problem,
    )
  assertReportsBack(sqlite, target, reportsBack)
}

/** Score knows that a report was sent only from its own record of the tool call, and coding programs leave none. */
export function assertReportsBack(
  sqlite: DatabaseSync,
  { agent_id: agentId }: TargetIds,
  reportsBack: boolean,
): void {
  const engine = agentId === null ? null : engineOf(sqlite, agentId)
  if (reportsBack && engine !== null && !ENGINE_CAPABILITIES[engine].lead)
    throw new HttpError(
      400,
      'bad_request',
      `${engineLabel(engine)} can’t report back. Choose “Don’t report back”.`,
    )
}
