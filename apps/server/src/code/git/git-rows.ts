import { randomUUID } from 'node:crypto'
import type { FolderRef } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { HttpError } from '../../errors.ts'
import { inTime } from '../../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../../runtimes/score/types.ts'

// The rows of Git in `code_commands`: no box starts without one, and after a crash it says whose the box was (U4-1a).

export interface GitRows {
  /** `folder`: its key. */
  begin(row: { folder: string; ref: FolderRef; command: string }): string
  /** `code`: null when it didn't end by itself. */
  end(id: string, code: number | null): void
}

/** The panel is read again after every change, so these rows are many and say little. */
export const GIT_ROWS_KEPT = 20

export function createGitRows(db: ScoreDb, clock: () => number = Date.now): GitRows {
  const now = () => new Date(clock()).toISOString()
  return {
    begin({ folder, ref, command }) {
      const id = randomUUID()
      const at = now()
      db.tx((sqlite) => {
        sqlite
          .prepare(
            `INSERT INTO code_commands (id, folder, ref, kind, command, state, created_at, started_at)
             VALUES (?, ?, ?, 'git', ?, 'running', ?, ?)`,
          )
          .run(id, folder, ref, command, at, at)
      })
      return id
    },
    end(id, code) {
      db.tx((sqlite) => {
        sqlite
          .prepare(
            `UPDATE code_commands SET state = 'ended', exit_code = ?, ended_at = ?
             WHERE id = ? AND state = 'running'`,
          )
          .run(code, now(), id)
        // One whose box isn't known to be gone stays until it is.
        const old = sqlite
          .prepare(
            `SELECT id FROM code_commands AS c
             WHERE kind = 'git' AND state IN ('ended', 'lost')
               AND folder = (SELECT folder FROM code_commands WHERE id = ?)
               AND NOT EXISTS (SELECT 1 FROM score_sandboxes WHERE code_command_id = c.id AND gone_at IS NULL)
             ORDER BY created_at DESC, rowid DESC LIMIT -1 OFFSET ${GIT_ROWS_KEPT}`,
          )
          .all(id)
        for (const row of old) {
          sqlite.prepare('DELETE FROM score_sandboxes WHERE code_command_id = ?').run(row['id']!)
          sqlite.prepare('DELETE FROM code_commands WHERE id = ?').run(row['id']!)
        }
      })
    },
  }
}

/** What Git has begun may finish by itself for so long when Score stops, and then its box is ended. */
export const GIT_GRACE_MS = 10_000
const GIT_END_MS = 5_000

export interface StoppableRows extends GitRows {
  /** Refuses new ones at once, and waits for those under way. Afterwards nothing is stored: the next start calls the rest lost. */
  close(): Promise<void>
}

/** The same rows, for a server that stops: everything Git does in a box goes through them. */
export function stoppableRows(
  rows: GitRows,
  deps: {
    stopCommand(id: string): Promise<unknown>
    clock: Clock
    onError(this: void, error: unknown): void
  },
): StoppableRows {
  const { stopCommand, clock, onError } = deps
  const open = new Map<string, PromiseWithResolvers<void>>()
  let state: 'open' | 'closing' | 'closed' = 'open'
  const over = () => Promise.all([...open.values()].map(({ promise }) => promise))
  return {
    begin(row) {
      if (state !== 'open')
        throw new HttpError(409, 'conflict', 'Score is being stopped, so nothing new starts.')
      const id = rows.begin(row)
      open.set(id, Promise.withResolvers())
      return id
    },
    end(id, code) {
      try {
        if (state !== 'closed') rows.end(id, code)
      } finally {
        open.get(id)?.resolve()
        open.delete(id)
      }
    },
    async close() {
      state = 'closing'
      await inTime(clock, over(), GIT_GRACE_MS)
      const left = [...open.keys()].map((id) => stopCommand(id).catch(onError))
      if (left.length > 0) await inTime(clock, Promise.all([...left, over()]), GIT_END_MS)
      state = 'closed'
    },
  }
}
