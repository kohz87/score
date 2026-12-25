import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../redact.ts'
import { chatName, nameOf } from './plain-names.ts'

// What waits for the person, and what is done: one list for the brief of the morning and for Telegram (RT.U5-2, 4 and 5). A
// line names the kind and the chat and nothing of what is asked.

const RowSchema = z.object({
  id: z.string(),
  origin: z.string(),
  agent_id: z.string().nullable(),
  room_id: z.string().nullable(),
  job_id: z.string().nullable(),
  mine: z.number(),
  what: z.enum(['approval', 'question', 'pause', 'code', 'blocked', 'done']),
  title: z.string().nullable(),
})
export type WaitingRow = z.infer<typeof RowSchema>

/**
 * `?1`: since when. `mine`, as SQL: whether it waits in a chain that the reader began, of a turn `t` (NULL without one) and of
 * the job `j` whose exchange `e` paused.
 */
export const waitingSql = (mine: { turn: string; pause: string }): string => `
  SELECT x.id, x.what || ':' || x.id AS origin, x.agent_id, x.what, NULL AS title,
    t.room_id, t.job_id, ${mine.turn} AS mine
  FROM (SELECT id, 'approval' AS what, profile AS agent_id, run_id, created_at FROM approvals
          WHERE phase = 'human_pending' AND visible = 1
        UNION ALL SELECT id, 'question', profile, run_id, created_at FROM agent_questions WHERE status = 'pending') x
  LEFT JOIN message_runs t ON t.run_id = x.run_id
  WHERE x.created_at >= ?1
  UNION ALL
  SELECT e.id, 'pause:' || e.id || ':' || e.updated_at, e.to_agent_id, 'pause', NULL, j.room_id, j.id,
    ${mine.pause}
  FROM exchanges e JOIN jobs j ON j.id = e.job_id
  WHERE e.state IN ('paused_budget', 'waiting_on_you') AND j.deleted_at IS NULL AND e.updated_at >= ?1
  UNION ALL
  SELECT id, 'code:' || id, NULL, 'code', NULL, NULL, NULL, 0 FROM code_asks WHERE state = 'open' AND created_at >= ?1
  UNION ALL
  SELECT id, status || ':' || id || ':' || coalesce(completed_at, revision), assignee, status,
    CASE status WHEN 'done' THEN title END, room_id, NULL, 0
  FROM score_tasks WHERE status IN ('blocked', 'done') AND updated_at >= ?1`

const SAID: Record<WaitingRow['what'], (who: string) => string> = {
  approval: (who) => `${who} waits for your approval`,
  question: (who) => `${who} asks you something`,
  pause: (who) => `${who} is paused and waits for you`,
  code: () => 'Code waits for your approval',
  blocked: (who) => `A task of ${who} waits for you`,
  done: (who) => `${who} is done with a task`,
}

export const lineOf = (sqlite: DatabaseSync, row: WaitingRow): string => {
  const chat = row.room_id === null ? '' : ` in ${chatName(sqlite, row.room_id)}`
  // Only of one that is done, which the person asked to hear of.
  const title = row.title === null ? '' : `: ${row.title}`
  return redact(`${SAID[row.what](nameOf(sqlite, row.agent_id))}${chat}${title}.`).slice(0, 1000)
}

const ALL = waitingSql({ turn: '0', pause: '0' })
export const waitingRows = (sqlite: DatabaseSync, since: string, sql = ALL): WaitingRow[] =>
  z.array(RowSchema).parse(sqlite.prepare(sql).all(since))
