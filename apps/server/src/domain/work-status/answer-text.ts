import { stepChecklists, withoutChecklists } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'

/**
 * An answer for a place that shows a few words of it: without the lists that Codex wrote into it and Score took as its work status
 * (decision 260). The message itself keeps them. It may leave nothing.
 */
export function withoutSteps(sqlite: DatabaseSync, messageId: string, text: string): string {
  const lists = stepChecklists(text)
  if (lists.length === 0) return text
  const taken = sqlite
    .prepare(
      `SELECT 1 FROM message_runs t JOIN work_lists w ON w.run_id = t.run_id
       JOIN runs r ON r.id = t.run_id AND r.runtime = 'codex' WHERE t.message_id = ?`,
    )
    .get(messageId)
  return taken ? withoutChecklists(text, lists).trim() : text
}
