import type { DatabaseSync } from 'node:sqlite'
import { boardOfRoom } from '../../domain/boards/board-room-id.ts'
import { isGoalRoomId } from '../../domain/goals/work/room-id.ts'
import { isRemovedAgent } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'

/**
 * Whether a phone sees this chat: one answer for the list, reading, writing, Stop, files and the stream (decision 232). The chat of a
 * board belongs to its drawing, that of a goal's agents to the goal, and that of an agent who left the team is only read in Score.
 */
export function isChatShown(sqlite: DatabaseSync, chatId: string): boolean {
  if (boardOfRoom(chatId) !== null || isGoalRoomId(chatId)) return false
  const room = sqlite.prepare('SELECT kind, lead_agent_id AS agent FROM rooms WHERE id = ?').get(chatId) // prettier-ignore
  if (!room) return false
  if (room['kind'] !== 'direct') return true
  const agent = room['agent']
  return typeof agent === 'string' && !isRemovedAgent(sqlite, agent)
}
export function assertChatShown(sqlite: DatabaseSync, chatId: string): void {
  if (!isChatShown(sqlite, chatId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
}
/** For a card or a task that came from a chat: null when the phone couldn't open it. */
export const shownChat = (sqlite: DatabaseSync, chatId: string | null): string | null =>
  chatId !== null && isChatShown(sqlite, chatId) ? chatId : null
