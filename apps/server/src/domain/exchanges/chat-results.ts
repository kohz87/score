import type { DatabaseSync } from 'node:sqlite'
import type { ChatPage, ChatResultsJob } from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../../errors.ts'
import { roomRow } from '../rooms-rows.ts'
import { messagePlace, runPlace, type RunPlace } from '../run-place.ts'
import type { Made } from './chat-files.ts'
import { commandFiles } from './command-files.ts'
import { resultMessages, resultTurns } from './result-reads.ts'
import { jobScope } from './results.ts'
import { typedPages } from './typed-pages.ts'

// The files of a chat, job by job (RT.U1-18), derived on read from what Results reads of each job. The jobs come newest
// first; one answer holds a few jobs that have files and looks at a bounded number of those that have none.

/** Jobs looked at for one answer, with files or not. */
export const JOBS_LOOKED_AT = 200
/** The newest writes of a job that are read, of each kind of record. */
const WRITES = 2000

const CursorSchema = z.strictObject({ roomId: z.string(), at: z.string(), id: z.string().min(1) })
export type ChatResultsCursor = z.infer<typeof CursorSchema>

export function decodeResultsCursor(value: string, roomId: string): ChatResultsCursor {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    if (cursor.roomId === roomId) return cursor
  } catch {
    // Said below, the same for each reason.
  }
  throw new HttpError(
    400,
    'bad_request',
    'Couldn’t continue the results from there. Reload and try again.',
  )
}

/** The tools whose step names the file it wrote, under the names the engines give them. */
const WRITERS = [
  ...['write_file', 'edit_file', 'patch', 'apply_patch'],
  ...['Write', 'Edit', 'MultiEdit', 'NotebookEdit'],
]
/** A step's text is a path only when it is one line of a sensible length and wasn't cut. */
const isPath = (text: unknown): text is string =>
  typeof text === 'string' && /^[^\n\r\t{}…]{1,1000}$/u.test(text) && !text.startsWith('***')

/** Each is asked for once, however many steps a run has. */
function remembered(look: (agentId: string, id: string) => RunPlace) {
  const known = new Map<string, RunPlace>()
  return (agentId: string, id: string): RunPlace => {
    const key = `${agentId}\0${id}`
    const place = known.get(key) ?? look(agentId, id)
    known.set(key, place)
    return place
  }
}

/** Everything a job's agents handed over or wrote, as it was recorded. */
export function madeIn(sqlite: DatabaseSync, jobId: string): { made: Made[]; cut: boolean } {
  const scope = jobScope(sqlite, jobId)
  const made: Made[] = []
  const ofMessage = remembered((agentId, id) => messagePlace(sqlite, agentId, id))
  const ofRun = remembered((agentId, id) => runPlace(sqlite, agentId, id))
  for (const { id, author, parts, createdAt: at } of resultMessages(sqlite, scope)) {
    if (author.kind !== 'agent') continue
    const { agentId } = author
    for (const part of parts) {
      // The names of the drafts of `results.ts`, which open them.
      if (part.kind === 'document') {
        const { mediaId, name, size } = part
        const document = { mediaId, name, size }
        made.push({ source: 'handed', agentId, at, draftId: `draft:${id}:${mediaId}`, document })
      }
      // A file in somebody else's folder is that agent's to show, never this chat's.
      if (part.kind === 'workspace' && part.agentId === agentId)
        made.push({
          ...{ source: 'handed', agentId, at },
          place: ofMessage(agentId, id),
          ...{ draftId: `draft:${id}:${part.path}`, path: part.path },
        })
      if (part.kind === 'file')
        made.push({
          source: 'written',
          agentId,
          at,
          path: part.path,
          place: ofMessage(agentId, id),
        })
    }
  }
  const { turns, runs } = resultTurns(sqlite, scope)
  // Watch keeps the edits for a while; the steps stay with their run.
  const edits = sqlite
    .prepare(
      `SELECT agent_id, run_id, at, json_extract(payload, '$.path') AS path FROM watch_frames
       WHERE surface = 'editor' AND run_id IN (SELECT value FROM json_each(?)) AND json_valid(payload)
       ORDER BY at DESC, rowid DESC LIMIT ?`,
    )
    .all(runs, WRITES)
  const steps = sqlite
    .prepare(
      `SELECT mr.agent_id, mr.run_id, COALESCE(c.ended_at, c.started_at) AS at, c.preview AS path
       FROM message_runs mr JOIN tool_calls c ON c.run_id = mr.run_id
       WHERE mr.turn_id IN (SELECT value FROM json_each(?)) AND c.status = 'ok'
         AND c.tool IN (SELECT value FROM json_each(?))
       ORDER BY at DESC LIMIT ?`,
    )
    .all(turns, JSON.stringify(WRITERS), WRITES)
  for (const row of [...edits, ...steps] as {
    agent_id: string
    run_id: string
    at: string
    path: unknown
  }[])
    if (isPath(row.path))
      made.push({
        ...{ source: 'written', agentId: row.agent_id, at: row.at, path: row.path },
        place: ofRun(row.agent_id, row.run_id),
      })
  const commands = commandFiles(sqlite, runs)
  return { made: [...made, ...commands.made], cut: commands.cut }
}

export type RawJob = Pick<ChatResultsJob, 'jobId' | 'title' | 'isDefault' | 'at'> & {
  made: Made[]
  /** There may be files that nothing wrote down. */
  cut: boolean
  pages: ChatPage[]
  /** There may be older pages. */
  morePages: boolean
}

/** Some jobs of the chat with what was made in them, newest first, and where the next answer goes on. */
export function chatMade(
  sqlite: DatabaseSync,
  roomId: string,
  limit: number,
  before?: ChatResultsCursor,
): { jobs: RawJob[]; nextCursor: string | null } {
  const room = roomRow(sqlite, roomId)
  // A job without a message can't have a file: `at` is then its beginning.
  const rows = sqlite
    .prepare(
      `SELECT * FROM (
         SELECT j.id, j.title, j.is_default, MAX(j.created_at, COALESCE((
           SELECT created_at FROM messages m INDEXED BY messages_job_author
           WHERE m.job_id = j.id AND m.author_kind = 'agent' AND m.deleted_at IS NULL
           ORDER BY m.created_at DESC, m.id DESC LIMIT 1), '')) AS at
         FROM jobs j WHERE j.room_id = ?1 AND j.deleted_at IS NULL)
       WHERE ?2 IS NULL OR (at, id) < (?2, ?3) ORDER BY at DESC, id DESC LIMIT ?4`,
    )
    .all(roomId, before?.at ?? null, before?.id ?? null, JOBS_LOOKED_AT + 1) as {
    id: string
    title: string
    is_default: number
    at: string
  }[]
  const jobs: RawJob[] = []
  let looked = 0
  for (const row of rows.slice(0, JOBS_LOOKED_AT)) {
    if (jobs.length === limit) break
    looked++
    const { made, cut } = madeIn(sqlite, row.id)
    const { pages, more: morePages } = typedPages(sqlite, jobScope(sqlite, row.id))
    if (made.length === 0 && pages.length === 0 && !cut && !morePages) continue
    const isDefault = row.is_default === 1
    jobs.push({
      ...{ jobId: row.id, title: isDefault ? room.name : row.title, isDefault },
      ...{ at: row.at, made, cut, pages, morePages },
    })
  }
  const last = rows[looked - 1]
  return {
    jobs,
    nextCursor:
      last && looked < rows.length
        ? Buffer.from(JSON.stringify({ roomId, at: last.at, id: last.id })).toString('base64url')
        : null,
  }
}
