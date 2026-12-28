import type { DatabaseSync } from 'node:sqlite'
import { capabilitiesOf } from '../engines/engine-of.ts'
import { goalRefusal } from './goals/work/gate.ts'

/**
 * Whether the agent's engine lets it be in a room with others, and so act there (its turns get an exchange capability). The
 * contract's table of capabilities decides alone. An agent of an engine that isn't run any more stays where it is.
 */
export const joinsRooms = (sqlite: DatabaseSync, agentId: string): boolean =>
  capabilitiesOf(sqlite, agentId)?.rooms ?? true

/** Why agents can't be put in a room, as the person reads it; `so`: what one of them can't do because of it. */
export const DIRECT_ONLY = (names: readonly string[], so?: string): string => {
  const why =
    names.length === 1
      ? `${names[0]} works in its Direct chat only for now`
      : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} work in their Direct chats only for now`
  return so === undefined ? `${why}.` : `${why}, so it can’t ${so}.`
}

/** Why an agent gets no work from another agent or from an exchange: such a turn has to act, and it can only answer. */
export const NO_HANDOFFS = (agentId: string): string => `${agentId} can’t be handed work yet.`

/**
 * Why the agent may not take this turn, or null. An agent whose engine has no rooms answers the person in its own Direct
 * chat and does nothing else; `hop` above 0 is a turn the person didn't start themselves.
 */
export function turnRefusal(
  sqlite: DatabaseSync,
  turn: { agent_id: string; room_id: string; hop: number; turn_id?: string },
): string | null {
  const ofGoal = turn.turn_id === undefined ? null : goalRefusal(sqlite, turn.turn_id)
  if (ofGoal !== null) return ofGoal
  if (joinsRooms(sqlite, turn.agent_id)) return null
  const own = sqlite
    .prepare("SELECT 1 FROM rooms WHERE id = ? AND kind = 'direct' AND lead_agent_id = ?")
    .get(turn.room_id, turn.agent_id)
  if (own === undefined) return DIRECT_ONLY([turn.agent_id])
  return turn.hop > 0 ? NO_HANDOFFS(turn.agent_id) : null
}
