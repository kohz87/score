import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { agentPausedAt } from './agent-lifecycle.ts'
import { ACTIVE_RUN_STATUSES } from './brief-status.ts'
import { ownerOfRoom, isHeld } from './orchestration/ownership.ts'
import { messageFromRow } from './rooms.ts'
import { taskOfRun } from './score-tasks/belongs.ts'
import { readTaskRow } from './score-tasks/rows.ts'
import { teamPausedAt } from './team-pause.ts'

// What an agent does right now, as one work: what it is called, where it was asked for, how it is stopped alone, and what comes after
// it (decision 237).

const ACTIVE = ACTIVE_RUN_STATUSES.map((status) => `'${status}'`).join(', ')
const IdSchema = z.object({ id: z.string() }).optional()

export const isActiveRun = (sqlite: DatabaseSync, agentId: string, runId: string): boolean =>
  sqlite
    .prepare(`SELECT 1 FROM runs WHERE id = ? AND profile = ? AND status IN (${ACTIVE})`)
    .get(runId, agentId) !== undefined

/** The active run with the newest step; one that has taken none comes after those that have. */
export function runOnTop(sqlite: DatabaseSync, agentId: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT r.id FROM runs r WHERE r.profile = ?1 AND r.status IN (${ACTIVE})
       ORDER BY (SELECT max(w.seq) FROM watch_frames w WHERE w.run_id = r.id AND w.agent_id = ?1) DESC, r.started_at DESC, r.id DESC
       LIMIT 1`,
    )
    .get(agentId)
  return IdSchema.parse(row)?.id ?? null
}

const TurnSchema = z.object({
  message_id: z.string(),
  room_id: z.string(),
  job_id: z.string().nullable(),
  chain_id: z.string(),
  parent_message_id: z.string(),
  attempt: z.string().nullable(),
})
type Turn = z.infer<typeof TurnSchema>
const TURN = 'm.message_id, m.room_id, m.job_id, m.chain_id, m.parent_message_id, m.orchestration_attempt_id AS attempt' // prettier-ignore

/** The turn of a chat that this run writes. A room summary is no work of anybody. */
export function turnOf(sqlite: DatabaseSync, runId: string): Turn | null {
  const row = sqlite
    .prepare(`SELECT ${TURN} FROM message_runs m WHERE m.run_id = ? AND m.purpose IS NULL`)
    .get(runId)
  return row === undefined ? null : TurnSchema.parse(row)
}

/** What a chat is called until somebody names it: no name of a work. */
export const UNNAMED_CHAT = 'New chat'
const TITLE_MAX = 120
function shortened(text: string): string | null {
  const signs = [...text.replace(/\s+/g, ' ').trim()]
  if (signs.length <= TITLE_MAX) return signs.join('') || null
  return `${signs.slice(0, TITLE_MAX - 1).join('')}…`
}
const titleIn = (sqlite: DatabaseSync, sql: string, id: string | null): string | null => {
  const row = id === null ? undefined : sqlite.prepare(sql).get(id)
  return row === undefined ? null : shortened(String(row['title'] ?? ''))
}
/** What the person wrote, or whoever began it, in one line. Words of others aren't what it is called. */
function askedIn(sqlite: DatabaseSync, turn: Turn): string | null {
  for (const id of [turn.chain_id, turn.parent_message_id]) {
    const row = sqlite.prepare('SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL').get(id)
    if (!row) continue
    const said = messageFromRow(row).parts.flatMap((part) =>
      part.kind === 'text' && !part.strangers ? [part.text] : [],
    )
    const line = shortened(said.join(' '))
    if (line) return line
  }
  return null
}
/** A task's title, a run's of a workflow, the topic of a group chat, or what was asked. */
function titleOf(sqlite: DatabaseSync, turn: Turn, taskId: string | null): string | null {
  return (
    titleIn(sqlite, 'SELECT title FROM score_tasks WHERE id = ?', taskId) ??
    (turn.attempt === null
      ? null
      : titleIn(
          sqlite,
          'SELECT title FROM orchestrations WHERE room_id = ? ORDER BY created_at DESC LIMIT 1',
          turn.room_id,
        )) ?? // prettier-ignore
    titleIn(
      sqlite,
      `SELECT title FROM jobs WHERE id = ? AND is_default = 0 AND title != '${UNNAMED_CHAT}'`,
      turn.job_id,
    ) ?? // prettier-ignore
    askedIn(sqlite, turn)
  )
}

export interface WorkOfRun {
  title: string | null
  /** The task whose newest try this is. */
  taskId: string | null
  /** The reply that it writes. */
  reply: { roomId: string; messageId: string } | null
}
export function workOfRun(sqlite: DatabaseSync, runId: string): WorkOfRun {
  const turn = turnOf(sqlite, runId)
  const taskId = taskOfRun(sqlite, runId)
  return {
    title: turn && titleOf(sqlite, turn, taskId),
    taskId,
    reply: turn && { roomId: turn.room_id, messageId: turn.message_id },
  }
}

/**
 * How this one work of this agent is ended, or null: a workflow, a terminal and what Hermes began itself aren't Score's to end alone.
 * A task is stopped as a whole by the agent that has it. Of another that only helps with it, its reply is stopped.
 */
export function stopOfRun(
  sqlite: DatabaseSync,
  agentId: string,
  runId: string,
): { taskId: string } | { roomId: string; messageId: string } | null {
  if (!isActiveRun(sqlite, agentId, runId)) return null
  const { taskId, reply } = workOfRun(sqlite, runId)
  const task = taskId === null ? null : readTaskRow(sqlite, taskId)
  if (task?.status === 'running' && task.assignee === agentId) return { taskId: task.id }
  if (!reply || isHeld(ownerOfRoom(sqlite, reply.roomId))) return null
  const isWritten = sqlite
    .prepare(
      "SELECT 1 FROM message_runs WHERE run_id = ? AND state = 'active' AND orchestration_attempt_id IS NULL",
    )
    .get(runId)
  return isWritten ? reply : null
}

/**
 * What this agent goes on with once this run is stopped, by its name; null: nothing waits. What the person wrote in the same chat
 * meanwhile doesn't begin by itself after a Stop (`stopReply`), and a task ends with everything that waits in it. `isShown`: whether
 * the asker sees this chat; of another only that something waits is told.
 */
export function nextAfter(
  sqlite: DatabaseSync,
  agentId: string,
  runId: string,
  isShown: (roomId: string) => boolean,
): string | null {
  if (agentPausedAt(sqlite, agentId) !== null || teamPausedAt(sqlite) !== null) return null
  const turn = turnOf(sqlite, runId)
  const how = stopOfRun(sqlite, agentId, runId)
  const isTask = how !== null && 'taskId' in how
  const rows = sqlite
    .prepare(
      `SELECT ${TURN} FROM message_runs m
       WHERE m.agent_id = ?1 AND m.state = 'pending' AND m.purpose IS NULL
         AND NOT (m.job_id IS ?2 AND (?3 OR m.turn_id IN (SELECT turn_id FROM turn_messages)))
       ORDER BY m.created_at, m.rowid LIMIT 1`,
    )
    .all(agentId, turn?.job_id ?? null, isTask ? 1 : 0)
  const [waits] = z.array(TurnSchema).parse(rows)
  if (waits) {
    const taskId = IdSchema.parse(sqlite.prepare('SELECT t.id FROM score_tasks t JOIN jobs j ON j.id = t.job_id WHERE j.id = ? AND (j.is_default = 0 OR t.message_id = ?)').get(waits.job_id, waits.chain_id))?.id // prettier-ignore
    const name = taskId || isShown(waits.room_id) ? titleOf(sqlite, waits, taskId ?? null) : null
    return name ?? 'Something else that waits'
  }
  return titleIn(
    sqlite,
    "SELECT title FROM score_tasks WHERE status = 'ready' AND assignee = ? ORDER BY created_at, n LIMIT 1",
    agentId,
  )
}
