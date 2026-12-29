import type { DatabaseSync } from 'node:sqlite'
import { isRemovedAgent } from '../engines/engine-of.ts'
import { boardOfRoom } from './boards/board-room-id.ts'
import { isGoalRoomId } from './goals/work/room-id.ts'

/**
 * Whether a chat stands for itself, for a phone (decision 232) and on Home: one answer for all of it. The chat of a board belongs to its
 * drawing, that of a goal's agents to the goal, and that of an agent who left the team is only read in Score.
 */
export function isChatShown(sqlite: DatabaseSync, chatId: string): boolean {
  if (boardOfRoom(chatId) !== null || isGoalRoomId(chatId)) return false
  const room = sqlite.prepare('SELECT kind, lead_agent_id AS agent FROM rooms WHERE id = ?').get(chatId) // prettier-ignore
  if (!room) return false
  if (room['kind'] !== 'direct') return true
  const agent = room['agent']
  return typeof agent === 'string' && !isRemovedAgent(sqlite, agent)
}
