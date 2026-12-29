import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { defaultJobId } from '../job-sessions.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { KeptListSchema, type Before, type KeptList } from './step-list.ts'

// Where the lists stand (decision 260): one for each turn that has one, with the chat that the person sees.

/** What a turn belongs to: the message of the person that began it, or the round of a goal. */
export const workOf = (turn: { goalId: string | null; round: number | null; chain: string }) =>
  turn.goalId !== null && turn.round !== null
    ? `goal:${turn.goalId}:${turn.round}`
    : `chain:${turn.chain}`

/** SQL: whether this row of message_runs is a turn that a chat shows, and not one of Score's own or of a workflow. */
export const inChat = (m: string) =>
  `${m}.job_id IS NOT NULL AND ${m}.purpose IS NULL AND ${m}.orchestration_attempt_id IS NULL`
/** SQL: whether its answer still stands there: not deleted and not gone back behind. The draft of a goal's card has none. */
export const stands = (m: string) =>
  `${m}.rewound_at IS NULL AND NOT EXISTS (SELECT 1 FROM messages WHERE id = ${m}.message_id AND deleted_at IS NOT NULL)
   AND NOT EXISTS (SELECT 1 FROM goal_steps WHERE turn_id = ${m}.turn_id AND part_id IS NULL)`
/** SQL: the jobs whose turns belong to this chat: its own, and that of its goals' room. */
export const jobsOf = (jobId: string) =>
  `(SELECT ${jobId} UNION ALL SELECT job_id FROM goal_rooms WHERE chat_job_id = ${jobId})`

const PlaceSchema = z.object({
  ...{ agentId: z.string(), roomId: z.string(), jobId: z.string(), chain: z.string() },
  ...{ goalId: z.string().nullable(), round: z.int().nullable(), startedAt: z.string() },
})
export type Place = z.infer<typeof PlaceSchema> & { work: string }

/** Null: no chat shows this turn, or it only fills in the card of a goal. */
export function placeOf(sqlite: DatabaseSync, runId: string): Place | null {
  const row = sqlite
    .prepare(
      `SELECT m.agent_id AS agentId, m.chain_id AS chain, j.id AS jobId, j.room_id AS roomId, p.goal_id AS goalId, p.round,
         r.started_at AS startedAt
       FROM message_runs m JOIN runs r ON r.id = m.run_id LEFT JOIN goal_rooms g ON g.job_id = m.job_id
       JOIN jobs j ON j.id = coalesce(g.chat_job_id, m.job_id)
       LEFT JOIN goal_steps s ON s.turn_id = m.turn_id LEFT JOIN goal_parts p ON p.id = s.part_id
       WHERE m.run_id = ? AND ${inChat('m')} AND (s.n IS NULL OR s.part_id IS NOT NULL)`,
    )
    .get(runId)
  if (!row) return null
  const place = PlaceSchema.parse(row)
  return { ...place, work: workOf(place) }
}

export const readList = (json: unknown): KeptList => KeptListSchema.parse(JSON.parse(String(json)))

/** The list that the program goes on with, if it does: the newest one of this agent in the same session. */
export function beforeOf(sqlite: DatabaseSync, runId: string): Before | null {
  const place = placeOf(sqlite, runId)
  if (!place) return null
  const row = sqlite
    .prepare(
      `SELECT l.list, l.work FROM work_lists l JOIN message_runs m ON m.run_id = l.run_id AND m.rewound_at IS NULL
       WHERE l.job_id = ? AND l.agent_id = ? AND l.run_id != ? AND (l.goal_id IS NULL) = ? ORDER BY l.started_at DESC, l.rowid DESC LIMIT 1`,
    )
    .get(place.jobId, place.agentId, runId, place.goalId === null ? 1 : 0)
  if (!row) return null
  const otherRound = place.goalId !== null && row['work'] !== place.work
  return { steps: readList(row['list']).steps, otherRound }
}

export const countsOf = ({ steps, leftDone, leftOpen }: KeptList) => ({
  done: steps.filter(({ state }) => state === 'done').length + leftDone,
  total: steps.length + leftDone + leftOpen,
})

export function saveList(
  sqlite: DatabaseSync,
  runId: string,
  list: KeptList,
  now: string,
): DomainEventDraft[] {
  const place = placeOf(sqlite, runId)
  if (!place) return []
  const { agentId, roomId, jobId, work, goalId, round, startedAt } = place
  sqlite
    .prepare(
      `INSERT INTO work_lists (run_id, agent_id, job_id, work, goal_id, round, list, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (run_id) DO UPDATE SET list = excluded.list, updated_at = excluded.updated_at`,
    )
    .run(runId, agentId, jobId, work, goalId, round, JSON.stringify(list), startedAt, now)
  const data = { roomId, jobId, runId, ...countsOf(list), updatedAt: now }
  return [{ type: 'work-status.changed', data }]
}

/** The person looks at this chat, so what failed in it is no news on Home any more. */
export function chatOpened(sqlite: DatabaseSync, jobId: string, now: string): DomainEventDraft[] {
  const { changes } = sqlite.prepare('DELETE FROM chat_failures WHERE job_id = ?').run(jobId)
  const job = sqlite.prepare('SELECT room_id FROM jobs WHERE id = ?').get(jobId)
  if (changes === 0 || !job) return []
  const data = { roomId: String(job['room_id']), jobId, runId: null, done: 0, total: 0, updatedAt: now } // prettier-ignore
  return [{ type: 'work-status.changed', data }]
}

/** A message of this room was on the person's screen; without a job it is of the room's own thread. */
export function messageSeen(
  sqlite: DatabaseSync,
  roomId: string,
  jobId: string | null,
  now: string,
) {
  const job = jobId ?? defaultJobId(sqlite, roomId)
  return job === null ? [] : chatOpened(sqlite, job, now)
}
