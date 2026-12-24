import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { insertRoom, roomChanged } from '../rooms.ts'
import { boardOfRoom, newBoardRoomId } from './board-room-id.ts'

// The chat that a board has with an agent (RT.U3-15): a room of its own with that one agent, so that its model, its effort and its
// talk are the board's and change nothing in the agent's other chats.

const RowSchema = z.object({ id: z.string(), name: z.string(), agent: z.string().nullable() })

function chatsOf(sqlite: DatabaseSync, boardId: string) {
  return z
    .array(RowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT id, name, lead_agent_id AS agent FROM rooms WHERE substr(id, 1, 6) = 'board-' ORDER BY created_at, id`,
        )
        .all(),
    )
    .filter(({ id }) => boardOfRoom(id) === boardId)
}

const titled = (board: string) => `Board: ${board}`

/** Room names are unique. */
function freeName(sqlite: DatabaseSync, wanted: readonly string[]): string {
  const isFree = (name: string) =>
    sqlite.prepare('SELECT 1 FROM rooms WHERE name = ?').get(name) === undefined
  const found = wanted.find(isFree)
  if (found !== undefined) return found
  for (let nth = 2; ; nth++) {
    const name = `${wanted.at(-1)!} ${nth}`
    if (isFree(name)) return name
  }
}

/** The board's chat with this agent, made when there is none. */
export function boardChat(
  sqlite: DatabaseSync,
  board: { id: string; name: string },
  agent: { id: string; name: string },
  now: string,
): { roomId: string; made: boolean; drafts: DomainEventDraft[] } {
  const found = chatsOf(sqlite, board.id).find((chat) => chat.agent === agent.id)
  if (found) return { roomId: found.id, made: false, drafts: [] }
  const id = newBoardRoomId(board.id)
  const title = titled(board.name)
  insertRoom(
    sqlite,
    {
      ...{ id, name: freeName(sqlite, [title, `${title} · ${agent.name}`]), kind: 'room' },
      ...{ leadAgentId: agent.id, members: [agent.id] },
    },
    now,
  )
  return { roomId: id, made: true, drafts: roomChanged(sqlite, id, now) }
}

/** The board has another name, so its chats have too; one that the person named keeps that name. */
export function renameBoardChats(
  sqlite: DatabaseSync,
  boardId: string,
  names: { from: string; to: string },
  now: string,
): DomainEventDraft[] {
  if (names.from === names.to) return []
  const old = titled(names.from)
  return chatsOf(sqlite, boardId).flatMap(({ id, name }) => {
    const rest = name.startsWith(old) ? name.slice(old.length) : null
    if (rest === null || (rest !== '' && !rest.startsWith(' '))) return []
    const next = freeName(sqlite, [`${titled(names.to)}${rest}`])
    sqlite
      .prepare('UPDATE rooms SET name = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(next, now, id)
    return roomChanged(sqlite, id, now)
  })
}
