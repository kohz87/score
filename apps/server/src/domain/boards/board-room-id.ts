import { randomBytes } from 'node:crypto'

// The chat of a board with an agent is a room whose id names the board (RT.U3-15), so nothing else has to be kept. Its last part is
// new each time: a chat that was deleted never comes back with what an engine remembers of it.

export const newBoardRoomId = (boardId: string) =>
  `board-${boardId}-${randomBytes(6).toString('hex')}`

/** The board whose chat this room is; null for every other room. */
export const boardOfRoom = (roomId: string): string | null =>
  /^board-(.+)-[0-9a-f]{12}$/s.exec(roomId)?.[1] ?? null
