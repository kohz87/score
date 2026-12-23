import type { ScoreDb } from '../db/index.ts'

export const KEPT_MS = 30 * 24 * 60 * 60 * 1000
export const KEPT_COMMANDS = 500

/**
 * Hourly: commands older than 30 days go, and all but the last 500 of a folder; what Git did in the box is counted by itself,
 * so that it never pushes a person's lines out. One that waits, runs, or whose box isn't known to be gone stays. Asks go with
 * their command, and after 30 days.
 */
export const tidyCode = (
  db: ScoreDb,
  { now = Date.now() }: { now?: number } = {},
): { commands: number; asks: number } =>
  db.tx((sqlite) => {
    const before = new Date(now - KEPT_MS).toISOString()
    const old = JSON.stringify(
      sqlite
        .prepare(
          `SELECT id FROM (
             SELECT id, state, created_at,
               ROW_NUMBER() OVER (PARTITION BY folder, kind ORDER BY created_at DESC, rowid DESC) AS place
             FROM code_commands) c
           WHERE (place > ? OR created_at < ?) AND state NOT IN ('asking', 'running')
             AND NOT EXISTS (SELECT 1 FROM score_sandboxes WHERE code_command_id = c.id AND gone_at IS NULL)`,
        )
        .all(KEPT_COMMANDS, before)
        .map((row) => row['id']),
    )
    sqlite
      .prepare(
        'DELETE FROM score_sandboxes WHERE code_command_id IN (SELECT value FROM json_each(?))',
      )
      .run(old)
    const commands = sqlite
      .prepare('DELETE FROM code_commands WHERE id IN (SELECT value FROM json_each(?))')
      .run(old).changes
    const asks = sqlite
      .prepare(
        `DELETE FROM code_asks WHERE state NOT IN ('open', 'allowed') AND (kind = 'command' OR created_at < ?)
           AND id NOT IN (SELECT ask_id FROM code_commands WHERE ask_id IS NOT NULL)`,
      )
      .run(before).changes
    // A run whose recorded changes are gone can't be undone.
    sqlite.prepare('DELETE FROM run_files WHERE at < ?').run(before)
    return { commands: Number(commands), asks: Number(asks) }
  })
