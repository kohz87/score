import type { DatabaseSync } from 'node:sqlite'
import { activeJob } from '../exchanges/store.ts'
import { FROM_TRIGGER_SQL, HOLDS_LINE_SQL } from './holds-line.ts'
import type { WorkKindName } from './kinds.ts'

// Which work keeps which waiting (RT.U3-16). A group chat runs one job at a time, whatever began it: one lane. In an agent's
// own chat the calls of triggers are jobs of their own that wait for each other, and for nothing else there: the person's
// talk, schedules and tasks go on beside them. That is the other lane, in which nothing waits.

export const isDirectRoom = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite.prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct'").get(roomId) !== undefined

const callHolds = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM jobs j WHERE j.room_id = ? AND ${FROM_TRIGGER_SQL} AND ${HOLDS_LINE_SQL} LIMIT 1`,
    )
    .get(roomId) !== undefined

export interface Lanes {
  /** One lane for everything: a group chat. */
  single: boolean
  /** Whether work of the two kinds waits for each other there. */
  same(a: WorkKindName, b: WorkKindName): boolean
  /** Whether a job holds the line that this kind of work has to wait for. Read again each time. */
  taken(kind: WorkKindName): boolean
}

export function lanesOf(sqlite: DatabaseSync, roomId: string): Lanes {
  if (!isDirectRoom(sqlite, roomId))
    return { single: true, same: () => true, taken: () => activeJob(sqlite, roomId) !== null }
  return {
    single: false,
    same: (a, b) => (a === 'trigger') === (b === 'trigger'),
    taken: (kind) => kind === 'trigger' && callHolds(sqlite, roomId),
  }
}
