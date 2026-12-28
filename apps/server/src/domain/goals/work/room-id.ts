import { randomBytes } from 'node:crypto'

/** The room of a chat's goals is told by its id, so that lists can leave it out without a look into the database. */
export const newGoalRoomId = () => `goal-${randomBytes(12).toString('hex')}`
export const isGoalRoomId = (roomId: string): boolean => /^goal-[0-9a-f]{24}$/.test(roomId)
