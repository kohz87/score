import type { DatabaseSync } from 'node:sqlite'
import type { Message } from '@score/contract'
import { z } from 'zod'
import { HttpError } from '../errors.ts'
import type { DomainEventDraft } from '../hub/ingest.ts'
import { defaultJobId } from './job-sessions.ts'
import { jobEvent } from './exchanges/store.ts'
import { messagesToRead } from './rooms-messages.ts'
import { readRoom } from './rooms-read.ts'
import { roomRow } from './rooms-rows.ts'
import { roomChanged } from './rooms-write.ts'

const CursorSchema = z
  .object({ roomId: z.string(), createdAt: z.iso.datetime(), id: z.string().min(1) })
  .strict()
/** `before` is a page's cursor, or `id:<message>`: the place just before a message the reader already holds. */
export function decodeMessageCursor(sqlite: DatabaseSync, value: string, roomId: string) {
  try {
    if (value.startsWith('id:')) {
      // A message deleted since still marks its place.
      const row = sqlite
        .prepare('SELECT room_id AS roomId, created_at AS createdAt, id FROM messages WHERE id = ?')
        .get(value.slice(3))
      const place = CursorSchema.parse({ ...row })
      if (place.roomId !== roomId) throw new Error('Wrong room')
      return place
    }
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding')
    const cursor = CursorSchema.parse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown,
    )
    if (cursor.roomId !== roomId) throw new Error('Wrong room')
    return cursor
  } catch {
    throw new HttpError(
      400,
      'bad_request',
      'Couldn’t continue the messages from there. Reload and try again.',
    )
  }
}

type Place = { createdAt: string; id: string }
const cursorAt = (roomId: string, { createdAt, id }: Place) =>
  Buffer.from(JSON.stringify({ roomId, createdAt, id })).toString('base64url')

function scopeOf(sqlite: DatabaseSync, roomId: string, jobId: string | undefined, all: boolean) {
  roomRow(sqlite, roomId)
  const job = all ? '' : (jobId ?? defaultJobId(sqlite, roomId) ?? '')
  // A deleted job's messages leave with it, so a message whose job is deleted is left out here too.
  const scope = all
    ? 'room_id = ? AND deleted_at IS NULL AND (job_id IS NULL OR job_id IN (SELECT id FROM jobs WHERE room_id = messages.room_id AND deleted_at IS NULL))'
    : 'room_id = ? AND job_id = ? AND deleted_at IS NULL'
  return { job, scope, scopeArgs: all ? [roomId] : [roomId, job] }
}

/** The most a read `from` a message gives: as many as a browser holds of a chat's newest messages. */
const FROM_LIMIT = 500

/**
 * RT.U1-33: the message at `place` and what came after it, up to `before`, in one read, so a browser that missed events gets back what
 * it holds without a gap. `later`: there is more after these.
 */
export function messagesFrom(
  sqlite: DatabaseSync,
  roomId: string,
  place: Place,
  before?: Place,
  jobId?: string,
  all = false,
) {
  const { job, scope, scopeArgs } = scopeOf(sqlite, roomId, jobId, all)
  const rows = sqlite
    .prepare(
      `SELECT * FROM messages WHERE ${scope} AND (created_at, id) >= (?, ?) ${before ? 'AND (created_at, id) < (?, ?) ' : ''}ORDER BY created_at, id LIMIT ?`,
    )
    .all(
      ...scopeArgs,
      ...[place.createdAt, place.id],
      ...(before ? [before.createdAt, before.id] : []),
      FROM_LIMIT + 1,
    )
  const older = sqlite
    .prepare(`SELECT 1 FROM messages WHERE ${scope} AND (created_at, id) < (?, ?) LIMIT 1`)
    .get(...scopeArgs, place.createdAt, place.id)
  return {
    items: messagesToRead(sqlite, rows.slice(0, FROM_LIMIT).reverse()),
    nextCursor: older ? cursorAt(roomId, place) : null,
    jobId: job || null,
    ...(rows.length > FROM_LIMIT ? { later: true } : {}),
  }
}

export function messagePage(
  sqlite: DatabaseSync,
  roomId: string,
  limit: number,
  before?: z.infer<typeof CursorSchema>,
  /** PLAN 11.2: one job's messages; the room's default job when omitted (what the classic shell shows). */
  jobId?: string,
  /** 3.22.0: every non-deleted job of the room in one time-ordered read (a chat is one conversation). */
  all = false,
) {
  const { job, scope, scopeArgs } = scopeOf(sqlite, roomId, jobId, all)
  const rows = before
    ? sqlite
        .prepare(
          `SELECT * FROM messages WHERE ${scope} AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .all(...scopeArgs, before.createdAt, before.id, limit + 1)
    : sqlite
        .prepare(`SELECT * FROM messages WHERE ${scope} ORDER BY created_at DESC, id DESC LIMIT ?`)
        .all(...scopeArgs, limit + 1)
  const items = messagesToRead(sqlite, rows.slice(0, limit))
  const last = items.at(-1)
  const nextCursor = rows.length > limit && last ? cursorAt(roomId, last) : null
  return { items, nextCursor, jobId: job || null }
}

/** Jobs of the room that still hold an unread agent message older than `boundary` (a page's oldest message). */
export function jobsUnreadBefore(
  sqlite: DatabaseSync,
  roomId: string,
  boundary: { createdAt: string; id: string },
): Set<string> {
  const rows = sqlite
    .prepare(
      `SELECT DISTINCT m.job_id AS job_id FROM messages m
      JOIN jobs j ON j.id = m.job_id AND j.deleted_at IS NULL
      LEFT JOIN job_reads r ON r.job_id = m.job_id
    WHERE m.room_id = ? AND m.author_kind = 'agent' AND m.deleted_at IS NULL AND
      (m.created_at, m.id) < (?, ?) AND
      (r.job_id IS NULL OR (m.created_at, m.id) > (r.last_read_message_created_at, r.last_read_message_id))`,
    )
    .all(roomId, boundary.createdAt, boundary.id) as { job_id: string }[]
  return new Set(rows.map((row) => row.job_id))
}

export function markRoomRead(
  sqlite: DatabaseSync,
  roomId: string,
  now: string,
  newest: Message | undefined,
): DomainEventDraft[] {
  const before = readRoom(sqlite, roomId, roomRow(sqlite, roomId).updated_at)
  // Unread is per job (PLAN 11.1b): reading up to a message reads its job up to there.
  const jobId = newest && (newest.jobId ?? defaultJobId(sqlite, roomId))
  const jobBefore = jobId ? jobEvent(sqlite, jobId) : []
  if (newest && jobId)
    sqlite
      .prepare(
        `INSERT INTO job_reads (job_id, last_read_message_created_at, last_read_message_id)
    VALUES (?, ?, ?) ON CONFLICT (job_id) DO UPDATE SET
    last_read_message_created_at = excluded.last_read_message_created_at, last_read_message_id = excluded.last_read_message_id
    WHERE (excluded.last_read_message_created_at, excluded.last_read_message_id) > (job_reads.last_read_message_created_at, job_reads.last_read_message_id)`,
      )
      .run(jobId, newest.createdAt, newest.id)
  // Only a read that changed the job's unread count announces the job again.
  const jobAfter = jobId ? jobEvent(sqlite, jobId) : []
  return [
    ...roomChanged(sqlite, roomId, now, before),
    ...(JSON.stringify(jobAfter) === JSON.stringify(jobBefore) ? [] : jobAfter),
  ]
}
