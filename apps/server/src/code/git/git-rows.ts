import { randomUUID } from 'node:crypto'
import type { FolderRef } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'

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
