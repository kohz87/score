import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import type { MemberIdentity } from '../runtimes/coding/proc.ts'
import type { DeskId } from './types.ts'

export interface DeskRow {
  id: string
  desk: DeskId
  process: MemberIdentity
  unit: string
}

export interface DeskStore {
  /** Committed, and safe from a power cut, before it returns. Throws when the desk has an open row (`score_desks_open`). */
  made(row: DeskRow): void
  /** Nothing when there is no such open row. */
  gone(id: string): void
  /** The started boxes that nobody has seen gone. */
  open(): (Omit<DeskRow, 'unit'> & { bootId: string })[]
}

const OpenRow = z.object({
  id: z.string(),
  desk: z.string(),
  pid: z.number().int(),
  process_start: z.string().regex(/^\d+@.+$/),
})

/** `score_desks`. `process_start` holds `<start time>@<boot>`, as in `local-store.ts`. */
export function createDeskStore(
  db: ScoreDb,
  now: () => number,
  bootId: () => string | null,
): DeskStore {
  const time = () => new Date(now()).toISOString()
  return {
    made({ id, desk, process: { pid, startTime }, unit }) {
      const boot = bootId()
      if (boot === null) throw new Error('This computer doesn’t say when it was started')
      db.durableTx((sqlite) => {
        sqlite
          .prepare(
            'INSERT INTO score_desks (id, desk, pid, process_start, unit, started_at) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(id, desk, pid, `${startTime}@${boot}`, unit, time())
      })
    },
    gone(id) {
      db.tx((sqlite) => {
        sqlite
          .prepare('UPDATE score_desks SET gone_at = ? WHERE id = ? AND gone_at IS NULL')
          .run(time(), id)
      })
    },
    open: () =>
      db.sqlite
        .prepare(
          'SELECT id, desk, pid, process_start FROM score_desks WHERE gone_at IS NULL ORDER BY started_at, id',
        )
        .all()
        .map((row) => {
          const { id, desk, pid, process_start } = OpenRow.parse(row)
          const at = process_start.indexOf('@')
          return {
            ...{ id, desk, bootId: process_start.slice(at + 1) },
            process: { pid, startTime: process_start.slice(0, at) },
          }
        }),
  }
}
