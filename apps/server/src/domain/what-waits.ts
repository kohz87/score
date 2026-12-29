import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../redact.ts'
import { GOAL_AGENT, roomOfGoal } from './goals/store.ts'
import { chatName, nameOf } from './plain-names.ts'
import { NEEDS_PARTS } from './score-tasks/needs.ts'
import { CAN_BE_STUCK, STUCK_WORD } from './orchestration/unreadable-runs.ts'

// What waits for the person, and what is done: one list for the brief of the morning and for Telegram (RT.U5-2, 4 and 5). A
// line names the kind and the chat and nothing of what is asked.

const RowSchema = z.object({
  id: z.string(),
  origin: z.string(),
  agent_id: z.string().nullable(),
  room_id: z.string().nullable(),
  job_id: z.string().nullable(),
  mine: z.number(),
  /** It waits, and nothing is sent about it. */
  quiet: z.number(),
  what: z.enum([
    ...(['approval', 'question', 'pause', 'code', 'gate', 'stopped', 'stuck'] as const),
    ...(['start', 'blocked', 'review', 'done', 'goal', 'goal_over'] as const),
  ]),
  title: z.string().nullable(),
})
export type WaitingRow = z.infer<typeof RowSchema>

/** It is done and waits for nobody. */
export const isOver = (what: WaitingRow['what']): boolean => what === 'done' || what === 'goal_over'

/** Of a goal `g`: it ended by itself. */
const GOAL_ENDED =
  "g.state = 'ended' AND g.outcome != 'discarded' AND g.end_note IS NOT 'You ended it.'"

/** What a run is called. */
const RUN =
  '(SELECT COALESCE(max(w.workflow_name), o.title) FROM wf_runs w WHERE w.orchestration_id = o.id)'

/**
 * SQL: the line of its activity with which a task Score keeps came to wait for the person. One wait has one, whatever is written on
 * the task or changed in it meanwhile, and the next wait has another.
 */
const waitBegan = (id: string): string =>
  `(SELECT max(n) FROM score_task_activity WHERE task_id = ${id} AND kind IN ('finish', 'fail', 'block', 'request_review', 'late'))`
/** Null: it never came to wait, or Hermes keeps it. */
export const waitOf = (sqlite: DatabaseSync, taskId: string): number | null =>
  z
    .object({ n: z.int().nullable() })
    .parse(sqlite.prepare(`SELECT ${waitBegan('?1')} AS n`).get(taskId)).n

/**
 * `?1`: since when. `mine`, as SQL: whether it waits in a chain that the reader began, of a turn `t` (NULL without one) and of
 * the job `j` whose exchange `e` paused.
 */
export const waitingSql = (mine: { turn: string; pause: string }): string => `
  SELECT x.id, x.what || ':' || x.id AS origin, x.agent_id, x.what, NULL AS title,
    t.room_id, t.job_id, ${mine.turn} AS mine, 0 AS quiet
  FROM (SELECT id, 'approval' AS what, profile AS agent_id, run_id, created_at FROM approvals
          WHERE phase = 'human_pending' AND visible = 1
        UNION ALL SELECT id, 'question', profile, run_id, created_at FROM agent_questions WHERE status = 'pending') x
  LEFT JOIN message_runs t ON t.run_id = x.run_id
  WHERE x.created_at >= ?1
  UNION ALL
  SELECT e.id, 'pause:' || e.id || ':' || e.updated_at, e.to_agent_id, 'pause', NULL, j.room_id, j.id,
    ${mine.pause}, 0
  FROM exchanges e JOIN jobs j ON j.id = e.job_id
  WHERE e.state IN ('paused_budget', 'waiting_on_you') AND j.deleted_at IS NULL AND e.updated_at >= ?1
  UNION ALL
  SELECT id, 'code:' || id, NULL, 'code', NULL, NULL, NULL, 0, 0 FROM code_asks WHERE state = 'open' AND created_at >= ?1
  UNION ALL
  SELECT g.orchestration_id || ':' || g.id, 'gate:' || g.orchestration_id || ':' || g.id, NULL, 'gate', ${RUN},
    o.room_id, NULL, 0, 0
  FROM orchestrations o JOIN (SELECT orchestration_id, 'step:' || id AS id, created_at FROM orc_gates WHERE status = 'open'
    UNION ALL SELECT orchestration_id, 'node:' || id, created_at FROM wf_gates WHERE status = 'open') g
    ON g.orchestration_id = o.id
  -- Of a run that can't be read no gate can be answered: it waits once, as the paused run below.
  WHERE o.status IN ('running', 'paused', 'stopping', 'finishing') AND o.pause_reason IS NOT 'unreadable' AND g.created_at >= ?1
  UNION ALL
  SELECT o.id, 'stopped:' || o.id || ':' || o.pause_reason, NULL, 'stopped', ${RUN}, o.room_id, NULL, 0, 0
  FROM orchestrations o WHERE o.status = 'paused' AND o.pause_reason != 'person' AND o.updated_at >= ?1
  UNION ALL
  SELECT o.id, 'stuck:' || o.id || ':' || h.at, NULL, 'stuck', ${RUN}, o.room_id, NULL, 0, 0
  FROM orchestrations o JOIN orc_history h ON h.id = ${STUCK_WORD} WHERE ${CAN_BE_STUCK} AND h.kind = 'stuck' AND o.updated_at >= ?1
  UNION ALL
  -- Decision 241. One that the person stopped or ended themselves is no news to them.
  SELECT g.id, 'goal:' || g.id || ':' || g.paused_at, ${GOAL_AGENT}, 'goal', NULL, g.room_id, g.job_id, 0, 0
  FROM goals g JOIN rooms r ON r.id = g.room_id
  WHERE g.state = 'paused' AND g.pause_reason != 'you' AND g.paused_at >= ?1
  UNION ALL
  SELECT g.id, 'goal_over:' || g.id, ${GOAL_AGENT}, 'goal_over',
    iif(g.outcome = 'met', 'all of it is done', 'not all of it is done'), g.room_id, g.job_id, 0, 0
  FROM goals g JOIN rooms r ON r.id = g.room_id
  WHERE ${GOAL_ENDED} AND g.ended_at >= ?1
  UNION ALL
  SELECT id, 'done:' || id || ':' || coalesce(completed_at, revision), assignee, 'done', title, room_id, NULL, 0, 0
  FROM score_tasks WHERE updated_at >= ?1 AND status = 'done'
  UNION ALL
  -- Before 0159 every finished task stood in review: those wait as the others do, but an update must not ring for all of them.
  ${NEEDS_PARTS.map(
    ([
      what,
      needs,
    ]) => `SELECT id, '${what}:' || id${what === 'start' ? '' : ` || ':' || coalesce(${waitBegan('score_tasks.id')}, 0)`},
    assignee, '${what}', NULL, room_id, NULL, 0, ${what === 'review' ? 'need IS NULL' : '0'}
  FROM score_tasks WHERE updated_at >= ?1 AND ${needs}`,
  ).join(' UNION ALL ')}`

const SAID: Record<WaitingRow['what'], (who: string) => string> = {
  approval: (who) => `${who} waits for your approval`,
  question: (who) => `${who} asks you something`,
  pause: (who) => `${who} is paused and waits for you`,
  code: () => 'Code waits for your approval',
  gate: () => 'A workflow waits for your approval',
  stopped: () => 'A workflow is paused and waits for you',
  stuck: () => 'A workflow is stuck on an error and waits for you',
  start: (who) => `A task for ${who} waits for your Start`,
  review: (who) => `${who} has a result for you to look at`,
  blocked: (who) => `A task of ${who} waits for you`,
  done: (who) => `${who} is done with a task`,
  goal: (who) => `${who}’s goal is paused and waits for you`,
  goal_over: (who) => `${who}’s goal has ended`,
}

/** Finished before 0159, when each result waited to be looked at: it waits, and an update must not ring for all of them. */
export const isOldReview = (sqlite: DatabaseSync, taskId: string): boolean =>
  sqlite
    .prepare("SELECT 1 FROM score_tasks WHERE id = ? AND status = 'review' AND need IS NULL")
    .get(taskId) !== undefined

/** The title of a notice: what is so of whom. */
export const saidOf = (what: WaitingRow['what'], who: string): string => SAID[what](who)

export const lineOf = (
  sqlite: DatabaseSync,
  row: Pick<WaitingRow, 'what' | 'agent_id' | 'room_id' | 'title'>,
  /** Something these rows don't have, in words of its own. */
  said = saidOf(row.what, nameOf(sqlite, row.agent_id)),
): string => {
  // A one-to-one chat of a goal is its agent's own.
  const isOwn = (row.what === 'goal' || row.what === 'goal_over') && row.room_id !== null && roomOfGoal(sqlite, { room_id: row.room_id }) === null // prettier-ignore
  const chat = row.room_id === null || isOwn ? '' : ` in ${chatName(sqlite, row.room_id)}`
  // Only of one that is done, which the person asked to hear of.
  const title = isOver(row.what) && row.title !== null ? `: ${row.title}` : ''
  return redact(`${said}${chat}${title}.`).slice(0, 1000)
}

const ALL = waitingSql({ turn: '0', pause: '0' })
export const waitingRows = (sqlite: DatabaseSync, since: string, sql = ALL): WaitingRow[] =>
  z.array(RowSchema).parse(sqlite.prepare(sql).all(since))
