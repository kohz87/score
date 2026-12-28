import { RUNNING_MOST, type ChatRunning, type RunningItem } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../../hub/ingest.ts'
import { readWork, workOfRow } from './work-store.ts'

// What runs beside the turns of a chat (decision 246), from what long turns tell of themselves. The turns of a goal work in a room of
// their own, and count for the goal's chat too.

/** So many turns back a failure is still shown. */
const TURNS = 20

const Turn = z.object({
  ...{ run_id: z.string(), agent_id: z.string(), room_id: z.string(), message_id: z.string() },
  started_at: z.string(),
})

/** `canStop` is for the runtime to say: only what lives in it can be ended. */
export function chatRunning(
  sqlite: DatabaseSync,
  jobId: string,
  at: string,
  canStop: (runId: string, id: string) => boolean = () => false,
): ChatRunning {
  const rows = sqlite
    .prepare(
      `SELECT m.run_id, m.agent_id, m.room_id, m.message_id, r.started_at, r.ended_at, r.status, w.state
       FROM message_runs m JOIN coding_work w ON w.run_id = m.run_id JOIN runs r ON r.id = m.run_id
       WHERE m.job_id IN (SELECT ?1 UNION SELECT job_id FROM goal_rooms WHERE chat_job_id = ?1)
       ORDER BY r.status IN ('queued', 'running', 'waiting_for_approval') DESC, r.started_at DESC, r.id DESC LIMIT ?2`,
    )
    .all(jobId, TURNS)
  const seen = sqlite.prepare('SELECT task_id FROM coding_work_seen WHERE run_id = ?')
  const turns: ChatRunning['turns'] = []
  const open: RunningItem[] = []
  const over: RunningItem[] = []
  for (const row of rows) {
    const turn = Turn.parse(row)
    const work = workOfRow(row)
    const { runId, state, now, steps, stepsLeft } = work
    const { agent_id: agentId, room_id: roomId, message_id: messageId } = turn
    if (state !== 'ended')
      turns.push({
        ...{ runId, state, now, steps, stepsLeft },
        ...{ agentId, roomId, messageId, startedAt: turn.started_at },
      })
    const all = [
      ...work.commands.map((one) => ({ ...one, kind: 'command' as const, name: one.text })),
      ...work.agents.map((one) => ({ ...one, kind: 'agent' as const, exitCode: null })),
    ]
    const opened = new Set(seen.all(runId).map((one) => String(one['task_id'])))
    const alone = state === 'waiting' && all.filter((one) => one.state === 'running').length === 1
    for (const { id, kind, name, state: its, exitCode, startedAt, endedAt } of all) {
      const runs = its === 'running'
      const item = {
        ...{ runId, id, agentId, kind, name, state: its, exitCode, startedAt, endedAt },
        ...{ canStop: runs && canStop(runId, id), only: runs && alone },
      }
      if (!runs) over.push(item)
      if (runs || (its === 'failed' && !opened.has(id))) open.push(item)
    }
  }
  const shown = [...open]
    .sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running') || byTime(b, a))
    .slice(0, RUNNING_MOST)
  return {
    ...{ at, turns, items: shown.sort(byTime), itemsLeft: open.length - shown.length },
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
  const failed = [...(work?.commands ?? []), ...(work?.agents ?? [])].some(
    (one) => one.id === id && one.state === 'failed',
  )
  if (!work || !failed) return []
  const { changes } = sqlite
    .prepare('INSERT OR IGNORE INTO coding_work_seen (run_id, task_id, seen_at) VALUES (?, ?, ?)')
    .run(runId, id, now)
  const { state, now: doing, updatedAt } = work
  return changes === 0
    ? []
    : [{ type: 'long-work.changed', data: { runId, state, now: doing, updatedAt } }]
}
