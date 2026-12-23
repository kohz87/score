import type { ScoreDb } from '../db/index.ts'
import { forgetApps } from './store.ts'

const KEPT_AFTER_DELETE_MS = 30 * 24 * 60 * 60 * 1000

/** An app deleted at this time or before is past bringing back. */
export const lostSince = (now: number): string => new Date(now - KEPT_AFTER_DELETE_MS).toISOString()

/** Takes away the apps that were deleted 30 days ago or earlier, with all their versions. */
export const tidyApps = (db: ScoreDb, { now = Date.now() }: { now?: number } = {}): number =>
  db.tx((sqlite) => forgetApps(sqlite, lostSince(now)))
