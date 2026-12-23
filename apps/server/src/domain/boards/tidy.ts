import type { ScoreDb } from '../../db/index.ts'
import { forgetBoards } from './store.ts'

export const KEPT_AFTER_DELETE_MS = 30 * 24 * 60 * 60 * 1000

/** Takes away the boards that were deleted 30 days ago or earlier. A board that is still there keeps its whole history. */
export function tidyBoards(db: ScoreDb, { now = Date.now() }: { now?: number } = {}): number {
  const until = new Date(now - KEPT_AFTER_DELETE_MS).toISOString()
  return db.tx((sqlite) => forgetBoards(sqlite, until))
}
