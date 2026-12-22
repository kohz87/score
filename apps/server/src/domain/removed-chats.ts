import type { RemovedChats } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { removedAgentName } from '../engines/engine-of.ts'
import { HttpError } from '../errors.ts'
import { readAgent } from './agents.ts'
import { listJobs } from './exchanges/store.ts'
import { readRoom, roomRow } from './rooms.ts'

// The one-to-ones of agents that left the team (docs/design/RT-runtime.md 11.3): kept, in no list, only read.

/** The ids of a list of agents that are on the team: a Hermes agent stays listed for a moment after it was removed. */
export const teamIds = (
  agents: readonly { id: string; lifecycle?: { state: string } | undefined }[],
): string[] => agents.flatMap((agent) => (agent.lifecycle?.state === 'removed' ? [] : [agent.id]))

const nameOf = (sqlite: DatabaseSync, agentId: string, roomName: string): string =>
  removedAgentName(sqlite, agentId) ?? readAgent(sqlite, agentId)?.name ?? roomName

/**
 * `team`: the ids of the agents on the team now. Removal takes the agent out of its room (`retireAgentFromRooms`), so whose
 * room it was is read from its first turn or message; a chat in which nobody ever said anything has nothing to open.
 */
export function removedChats(
  sqlite: DatabaseSync,
  team: readonly string[],
  now: string,
): RemovedChats[] {
  const rooms = sqlite
    .prepare(
      `SELECT id, name, agentId FROM (
         SELECT r.id, r.name, coalesce(r.lead_agent_id,
           (SELECT agent_id FROM message_runs WHERE room_id = r.id ORDER BY created_at, rowid LIMIT 1),
           (SELECT author_agent_id FROM messages WHERE room_id = r.id AND author_agent_id IS NOT NULL
             ORDER BY created_at, rowid LIMIT 1)) AS agentId
         FROM rooms r WHERE r.kind = 'direct')
       WHERE agentId IS NOT NULL AND agentId NOT IN (SELECT value FROM json_each(?)) ORDER BY name, id`,
    )
    .all(JSON.stringify(team)) as { id: string; name: string; agentId: string }[]
  return rooms.map(({ id, name, agentId }) => ({
    agentId,
    name: nameOf(sqlite, agentId, name),
    room: readRoom(sqlite, id, now),
    chats: listJobs(sqlite, id, { closed: true }).sort((a, b) =>
      (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt),
    ),
  }))
}

/** Refuses a new message in the one-to-one of an agent that left, also one addressed to somebody else. */
export function assertChatOpen(
  sqlite: DatabaseSync,
  roomId: string,
  team: readonly string[],
): void {
  const room = roomRow(sqlite, roomId)
  const owner = room.lead_agent_id
  // Without an owner its agent was removed: that is the only step that empties it.
  if (room.kind !== 'direct' || (owner !== null && team.includes(owner))) return
  throw new HttpError(
    409,
    'conflict',
    `${owner === null ? 'Its agent' : nameOf(sqlite, owner, room.name)} isn’t on your team any more, so this chat can only be read.`,
  )
}
