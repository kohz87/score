import { z } from 'zod'
import type { ScoreDb } from '../../../db/index.ts'
import type { MemberIdentity } from '../../coding/proc.ts'
import { createSandboxStore } from './sandbox-store.ts'

export interface LocalSandboxRow {
  id: string
  runId: string
  agentId: string
  process: MemberIdentity
}

export interface LocalStore {
  /** Committed, and safe from a power cut, before it returns. */
  made(row: LocalSandboxRow): void
  /** Nothing when there is no such open row. */
  gone(id: string): void
  open(): (LocalSandboxRow & { bootId: string })[]
}

const OpenRow = z.object({
  id: z.string(),
  run_id: z.string(),
  agent_id: z.string(),
  pid: z.number().int(),
  process_start: z.string().regex(/^\d+@.+$/),
})

/**
 * The local rows of `score_sandboxes`. `process_start` holds `<start time>@<boot>`: both numbers of a process count from
 * the start of the computer, so after a restart another program could have the same two.
 */
export function createLocalStore(
  db: ScoreDb,
  now: () => number,
  bootId: () => string | null,
): LocalStore {
  return {
    made({ id, runId, agentId, process: { pid, startTime } }) {
      const boot = bootId()
      if (boot === null) throw new Error('This computer doesn’t say when it was started')
      db.durableTx((sqlite) => {
        sqlite
          .prepare(
            `INSERT INTO score_sandboxes (id, run_id, agent_id, kind, pid, process_start, created_at)
             VALUES (?, ?, ?, 'local', ?, ?, ?)`,
          )
          .run(id, runId, agentId, pid, `${startTime}@${boot}`, new Date(now()).toISOString())
      })
    },
    gone: createSandboxStore(db, now).gone,
    open: () =>
      db.sqlite
        .prepare(
          `SELECT id, run_id, agent_id, pid, process_start FROM score_sandboxes
           WHERE gone_at IS NULL AND kind = 'local' ORDER BY created_at, id`,
        )
        .all()
        .map((row) => {
          const { id, run_id, agent_id, pid, process_start } = OpenRow.parse(row)
          const at = process_start.indexOf('@')
          return {
            id,
            runId: run_id,
            agentId: agent_id,
            process: { pid, startTime: process_start.slice(0, at) },
            bootId: process_start.slice(at + 1),
          }
        }),
  }
}
