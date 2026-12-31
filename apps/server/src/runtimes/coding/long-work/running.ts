import { RUNNING_MOST, type ChatRunning, type RunningItem } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { newestStep } from '../../../domain/work-status/turns.ts'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { noteUnopened, readWork, workOfRow } from './work-store.ts'

// What runs beside the turns of a chat (decision 246), from what long turns tell of themselves. The turns of a goal work in a room of
// their own, and count for the goal's chat too.

/** Of so many turns, the newest, what is over can be looked up. */
const TURNS = 20
/** So long what has just ended goes along, for who saw it run. */
const JUST_MS = 60_000

const Turn = z.object({
  ...{ run_id: z.string(), agent_id: z.string(), room_id: z.string(), message_id: z.string() },
  started_at: z.string(),
})

/**
 * `canStop` is for the runtime to say: only what lives in it can be ended. This is read in every open chat each time that something
 * happens, so it reads what is at work, failed and unopened, or just over. `all`: also what ended earlier.
 */
export function chatRunning(
  sqlite: DatabaseSync,
  jobId: string,
  at: string,
  canStop: (runId: string, id: string) => boolean = () => false,
  all = false,
): ChatRunning {
  const since = all ? '' : new Date(Date.parse(at) - JUST_MS).toISOString()
  const rows = sqlite
    .prepare(
      `WITH turns AS (
         SELECT m.run_id, m.agent_id, m.room_id, m.message_id, r.started_at, r.ended_at, r.status,
           r.status IN ('queued', 'running', 'waiting_for_approval') AS works
         FROM message_runs m JOIN runs r ON r.id = m.run_id
         WHERE m.job_id IN (SELECT ?1 UNION SELECT job_id FROM goal_rooms WHERE chat_job_id = ?1)
           AND EXISTS (SELECT 1 FROM coding_work WHERE run_id = m.run_id))
       SELECT t.*, w.state FROM turns t JOIN coding_work w ON w.run_id = t.run_id
       WHERE t.works OR t.run_id IN (SELECT run_id FROM coding_work WHERE unopened = 1)
         OR (?2 <> '' AND t.ended_at >= ?2)
         OR (?2 = '' AND t.run_id IN (SELECT run_id FROM turns ORDER BY works DESC, started_at DESC, run_id DESC LIMIT ?3))
       ORDER BY t.works DESC, t.started_at DESC, t.run_id DESC`,
    )
    .all(jobId, since, TURNS)
  const seen = sqlite.prepare('SELECT task_id FROM coding_work_seen WHERE run_id = ?')
  const turns: ChatRunning['turns'] = []
  const open: RunningItem[] = []
  const over: RunningItem[] = []
  /** Failures nobody opened that a turn has no room to tell of. */
  let missing = 0
  for (const row of rows) {
    const turn = Turn.parse(row)
    const work = workOfRow(row)
    const { runId, state, steps, stepsLeft } = work
    // As "Work status" says it.
    const step = state === 'working' ? newestStep(sqlite, runId) : null
    const now = state === 'working' ? (step?.now ?? work.now) : null
    const { agent_id: agentId, room_id: roomId, message_id: messageId } = turn
    if (state !== 'ended')
      turns.push({
        ...{ runId, state, now, steps, stepsLeft },
        ...(step?.nowSaid ? { nowSaid: true as const } : {}),
        ...{ agentId, roomId, messageId, startedAt: turn.started_at },
      })
    const tasks = [
      ...work.commands.map((one) => ({ ...one, kind: 'command' as const, name: one.text })),
      ...work.agents.map((one) => ({ ...one, kind: 'agent' as const, exitCode: null, own: one })),
    ]
    const opened = new Set(seen.all(runId).map((one) => String(one['task_id'])))
    missing += (work.failedLeft ?? []).filter((id) => !opened.has(id)).length
    const alone = state === 'waiting' && tasks.filter((one) => one.state === 'running').length === 1
    for (const task of tasks) {
      const { id, kind, name, state: its, exitCode, startedAt, endedAt } = task
      const runs = its === 'running'
      const own = runs && 'own' in task ? task.own : null
      const item = {
        ...{ runId, id, agentId, kind, name, state: its, exitCode, startedAt, endedAt },
        ...{ canStop: runs && canStop(runId, id), only: runs && alone },
        ...(own && { step: own.doing, ...(own.asks ? { asks: true } : {}) }),
      }
      if (!runs && (endedAt ?? startedAt) >= since) over.push(item)
      if (runs || (its === 'failed' && !opened.has(id))) open.push(item)
    }
  }
  const shown = [...open]
    .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || byTime(b, a))
    .slice(0, RUNNING_MOST)
  return {
    ...{ at, turns, items: shown.sort(byTime), itemsLeft: open.length - shown.length + missing },
    over: over.sort((a, b) => byTime(ended(b), ended(a))).slice(0, RUNNING_MOST),
  }
}
type Timed = Pick<RunningItem, 'startedAt' | 'runId' | 'id'>
const byTime = (a: Timed, b: Timed) =>
  a.startedAt.localeCompare(b.startedAt) ||
  a.runId.localeCompare(b.runId) ||
  a.id.localeCompare(b.id, 'en', { numeric: true })
const ended = (one: RunningItem): Timed => ({ ...one, startedAt: one.endedAt ?? one.startedAt })

/** Its output was opened. Only a failure waits for that; of anything else nothing is kept. */
export function noteSeen(
  sqlite: DatabaseSync,
  runId: string,
  id: string,
  now: string,
): DomainEventDraft[] {
  const work = readWork(sqlite, runId)
  const failed =
    work?.failedLeft?.includes(id) ||
    [...(work?.commands ?? []), ...(work?.agents ?? [])].some(
      (one) => one.id === id && one.state === 'failed',
    )
  if (!work || !failed) return []
  const { changes } = sqlite
    .prepare('INSERT OR IGNORE INTO coding_work_seen (run_id, task_id, seen_at) VALUES (?, ?, ?)')
    .run(runId, id, now)
  noteUnopened(sqlite, work)
  const { state, now: doing, updatedAt } = work
  return changes === 0
    ? []
    : [{ type: 'long-work.changed', data: { runId, state, now: doing, updatedAt } }]
}
