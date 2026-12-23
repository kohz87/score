import type { DatabaseSync } from 'node:sqlite'
import type { HermesLeftResponse } from '@score/contract'
import { z } from 'zod'
import { readRow } from '../repeating/rows.ts'
import { readTaskRow, type TaskRow } from '../score-tasks/rows.ts'
import { originalOfKey } from './map-task.ts'
import type { HermesJob } from './types.ts'

// Which job or task in Score is the copy of which one in Hermes (RT.R7-5). Kept in `command_intents` under the key of the
// original, as creating a task does with its own key: so an original has one copy, and a second move finds it.

const PayloadSchema = z.object({
  part: z.enum(['job', 'task']),
  /** Whose move copied it last. */
  agentId: z.string(),
  /** The original's id, as the lists of Hermes' work show it. */
  hermesId: z.string(),
  /** Digest of what the copy was given. For a job: of its row after that. */
  given: z.string(),
  /** How many comments of the original were seen. */
  comments: z.int().nonnegative(),
  /** For a task: whether it was on hold there (`scheduled`) when it was copied. Absent in older notes: not known. */
  held: z.boolean().optional(),
})
export type CopyNote = z.infer<typeof PayloadSchema> & { scoreId: string }

const RowSchema = z.object({ payload: z.string(), result: z.string() })
const asNote = (value: unknown): CopyNote => {
  const row = RowSchema.parse(value)
  return { ...PayloadSchema.parse(JSON.parse(row.payload)), scoreId: row.result }
}

const PREFIX = 'hermes-copy:'
export const noteId = (part: CopyNote['part'], key: string): string => `${PREFIX}${part}:${key}`

export function readNote(sqlite: DatabaseSync, id: string): CopyNote | null {
  const row = sqlite.prepare('SELECT payload, result FROM command_intents WHERE id = ?').get(id)
  return row === undefined ? null : asNote(row)
}

export function writeNote(sqlite: DatabaseSync, id: string, note: CopyNote, now: string): void {
  const { scoreId, ...payload } = note
  sqlite
    .prepare(
      `INSERT INTO command_intents (id, kind, idempotency_key, payload, state, attempts, result, created_at, updated_at)
       VALUES (?1, 'hermes-copy', ?1, ?2, 'accepted', 1, ?3, ?4, ?4)
       ON CONFLICT (id) DO UPDATE SET payload = excluded.payload, result = excluded.result, updated_at = excluded.updated_at`,
    )
    .run(id, JSON.stringify(payload), scoreId, now)
}

/** All notes, by their key's range: the table holds a row per turn as well. */
const NOTES = `SELECT i.id, i.payload, i.result FROM command_intents i WHERE i.id >= '${PREFIX}' AND i.id < 'hermes-copy;'`

/** Keys (`taskKey`) of the tasks that have a copy which isn't archived. */
export function copiedTaskKeys(sqlite: DatabaseSync): ReadonlySet<string> {
  const start = noteId('task', '')
  return new Set(
    sqlite
      .prepare(NOTES)
      .all()
      .filter((row) => String(row['id']).startsWith(start))
      .filter((row) => isLiveTask(sqlite, String(row['result'])))
      .map((row) => String(row['id']).slice(start.length)),
  )
}

export function isLiveTask(sqlite: DatabaseSync, id: string): boolean {
  const row = readTaskRow(sqlite, id)
  return row !== undefined && row.status !== 'archived'
}
export function isLiveJob(sqlite: DatabaseSync, id: string): boolean {
  const row = readRow(sqlite, id)
  return row !== null && row.removed_at === null
}

/** The jobs of this agent in Hermes that these jobs of Score are copies of, by their ids there. */
export function originalJobs(
  sqlite: DatabaseSync,
  agentId: string,
  copies: readonly string[],
): { id: string; title: string }[] {
  const wanted = new Set(copies)
  const own = `${agentId}:`
  return sqlite
    .prepare(NOTES)
    .all()
    .map(asNote)
    .filter(({ part, scoreId }) => part === 'job' && wanted.has(scoreId))
    .filter(({ hermesId }) => hermesId.startsWith(own))
    .map(({ hermesId, scoreId }) => ({
      id: hermesId.slice(own.length),
      title: readRow(sqlite, scoreId)?.title ?? hermesId.slice(own.length),
    }))
}

export interface OpenCopy {
  row: TaskRow
  /** Null: its key isn't one of a task in Hermes. */
  original: { board: string; id: string } | null
  held: boolean | undefined
}

/** The copies of tasks this agent's moves brought along that aren't done, whoever has them now; the oldest first. */
export function openCopies(sqlite: DatabaseSync, agentId: string): OpenCopy[] {
  const start = noteId('task', '')
  return sqlite
    .prepare(NOTES)
    .all()
    .filter((note) => String(note['id']).startsWith(start))
    .flatMap((note) => {
      const { agentId: owner, scoreId, held } = asNote(note)
      const row = owner === agentId ? readTaskRow(sqlite, scoreId) : undefined
      if (!row || row.status === 'done' || row.status === 'archived') return []
      return [{ row, original: originalOfKey(String(note['id']).slice(start.length)), held }]
    })
    .sort((a, b) => a.row.n - b.row.n)
}

/** The id of a job as the list of Hermes' jobs has it: unique only together with its agent. */
export const listedJobId = (agentId: string, id: string): string =>
  id.includes(':') ? id : `${agentId}:${id}`

/**
 * Hermes' jobs and tasks that the lists leave out, because their copy stands there: those of agents that have moved and
 * haven't gone back. One whose copy was removed or archived shows again.
 */
export function hiddenHermesWork(sqlite: DatabaseSync): { jobs: Set<string>; tasks: Set<string> } {
  const hidden = { jobs: new Set<string>(), tasks: new Set<string>() }
  const rows = sqlite
    .prepare(
      `${NOTES} AND EXISTS (SELECT 1 FROM hermes_copies m
         WHERE m.agent_id = i.payload ->> '$.agentId' AND m.returned_at IS NULL)`,
    )
    .all()
  for (const note of rows.map(asNote)) {
    if (note.part === 'job' && isLiveJob(sqlite, note.scoreId)) hidden.jobs.add(note.hermesId)
    if (note.part === 'task' && isLiveTask(sqlite, note.scoreId)) hidden.tasks.add(note.hermesId)
  }
  return hidden
}

/**
 * For `GET /api/settings/hermes-left`: the agent's jobs that are on in Hermes and, as their copy, in Score, whoever has the
 * copy now and also after a return. `jobId` is Score's, the one that can be turned off here.
 */
export function jobsOnTwice(
  sqlite: DatabaseSync,
  agentId: string,
  jobs: readonly HermesJob[],
): HermesLeftResponse['onTwice'] {
  return jobs.flatMap((job) => {
    if (!job.enabled) return []
    const note = readNote(sqlite, noteId('job', listedJobId(agentId, job.id)))
    const copy = note && readRow(sqlite, note.scoreId)
    return copy?.enabled ? [{ agentId, jobId: copy.id, title: copy.title }] : []
  })
}
