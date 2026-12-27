import { randomBytes } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { JobSourceSchema, type JobSource, type QueueItem } from '@score/contract'
import { z } from 'zod'
import { eachRow, readApart, rowOf, rowsOf, toConsole, type Troubles } from '../../db/row-by-row.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { roomChanged } from '../rooms.ts'
import { WORK_KINDS, workKind, type WorkKindName, type WorkOptions } from './kinds.ts'
import { lanesOf } from './lanes.ts'
import { callRefusal, chatRefusal, sourceOf, startWork, type WorkCall } from './start-work.ts'

// 3.28.0 (decision 164): a group chat runs one job at a time. Work that arrives while its job runs waits here (Next up),
// oldest first, and starts when the job ends, or gives way (`holds-line.ts`); the person can skip it. In a Direct chat only the calls of triggers wait for each
// other (`lanes.ts`). `trigger_id` and `webhook_id` are the two names of
// any call since RT.R5-2 (`WorkRef`); which kind it is stands in its source.

const QueueRowSchema = z.object({
  id: z.string(),
  room_id: z.string(),
  trigger_id: z.string(),
  webhook_id: z.string(),
  title: z.string(),
  source: z.string().transform((value) => JobSourceSchema.parse(JSON.parse(value))),
  opening: z.string(),
  created_at: z.string(),
})
type QueueRow = z.infer<typeof QueueRowSchema>
const PlainRowSchema = QueueRowSchema.omit({ source: true })

export type TakenCall =
  | { started: true; jobId: string; drafts: DomainEventDraft[] }
  | { started: false; queueId: string; drafts: DomainEventDraft[] }

const kindOf = (row: QueueRow) => row.source.kind ?? 'trigger'
const refOf = (row: QueueRow) => ({
  startedBy: row.trigger_id,
  callId: row.webhook_id,
  roomId: row.room_id,
})

/** Puts a call in its room's queue (Next up): it starts when the room's running job ends. */
function enqueueCall(sqlite: DatabaseSync, call: WorkCall, now: string): string {
  const id = `q_${randomBytes(12).toString('hex')}`
  sqlite
    .prepare(
      `INSERT INTO room_queue (id, room_id, trigger_id, webhook_id, title, source, opening, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      call.roomId,
      call.startedBy,
      call.callId,
      call.title,
      JSON.stringify(sourceOf(call)),
      call.opening,
      now,
    )
  return id
}

/**
 * A call starts now when its room is free and nothing older waits; otherwise it goes to the back of the queue, and a free
 * room starts its oldest waiting call. In a Direct chat a trigger's call waits for the one before it; a schedule or task has no
 * queue there: its turn waits behind the others, and only while the chat is being rewound does it wait here. Throws the
 * reason when the call can't be taken, before anything is written.
 */
export function takeCall(
  sqlite: DatabaseSync,
  call: WorkCall,
  now: string,
  options: WorkOptions = {},
): TakenCall {
  const shut = chatRefusal(sqlite, call.roomId, options)
  if (shut && !shut.passes) throw shut.error
  const terms = workKind(call.kind, options).wanted(sqlite, call)
  if ('dropped' in terms) throw new HttpError(409, 'conflict', terms.dropped)
  const lanes = lanesOf(sqlite, call.roomId)
  const free = !shut && !lanes.taken(call.kind)
  const refused = callRefusal(sqlite, call)
  // A lead that isn't ready yet may be by the time the running job ends.
  if (refused && (free || !refused.passes)) throw refused.error
  let drafts: DomainEventDraft[] = []
  if (free) {
    const older = startWaiting(sqlite, call.roomId, now, options)
    drafts = older.drafts
    const behind = rows(sqlite, call.roomId).some((row) => lanes.same(kindOf(row), call.kind))
    if (!behind && !lanes.taken(call.kind)) {
      const made = startWork(sqlite, call, now, options)
      drafts.push(...made.drafts, ...(older.found ? roomChanged(sqlite, call.roomId, now) : []))
      return { started: true, jobId: made.jobId, drafts }
    }
  }
  const queueId = enqueueCall(sqlite, call, now)
  return { started: false, queueId, drafts: [...drafts, ...roomChanged(sqlite, call.roomId, now)] }
}

const stored = (sqlite: DatabaseSync, roomId: string) =>
  rowsOf(sqlite.prepare('SELECT * FROM room_queue WHERE room_id = ? ORDER BY rowid'), roomId)

/**
 * The calls that wait, without one that can't be read: that one stays in "Next up" until it is skipped, and keeps none waiting.
 */
const readable = (found: Record<string, unknown>[], troubles: Troubles = toConsole): QueueRow[] =>
  eachRow(
    found,
    ({ id }) => `Waiting call ${String(id)}`,
    (row) => [QueueRowSchema.parse(row)],
    troubles,
  )
const rows = (sqlite: DatabaseSync, roomId: string, troubles?: Troubles) =>
  readable(stored(sqlite, roomId), troubles)

export function listQueue(sqlite: DatabaseSync, roomId: string): QueueItem[] {
  return stored(sqlite, roomId).map((row) => {
    // One whose source can't be read is shown as well: a person can skip it.
    const { id, room_id, title, trigger_id, created_at } = PlainRowSchema.parse(row)
    const read = readApart(() => QueueRowSchema.parse(row).source)
    const { app, ref, ...source } = read.ok
      ? read.value
      : { app: 'Can’t be read', ref: id, title: null, triggerId: trigger_id }
    return {
      ...{ id, roomId: room_id, title, createdAt: created_at },
      source: { app, ref, title: source.title, triggerId: source.triggerId },
    }
  })
}

/** Skip: the call is dropped, starts nothing and doesn't come back by itself. */
export function skipQueued(
  sqlite: DatabaseSync,
  roomId: string,
  itemId: string,
  now: string,
  options: WorkOptions = {},
): DomainEventDraft[] {
  const found = rowOf(
    sqlite.prepare('SELECT * FROM room_queue WHERE id = ? AND room_id = ?'),
    itemId,
    roomId,
  )
  if (!found) throw new HttpError(404, 'not_found', 'That call is no longer waiting.')
  const read = readApart(() => QueueRowSchema.parse(found))
  const kind = read.ok ? workKind(kindOf(read.value), options) : null
  sqlite.prepare('DELETE FROM room_queue WHERE id = ?').run(itemId)
  return [
    // Of one that can't be read nobody knows whom to tell.
    ...(read.ok ? kind!.dropped(sqlite, refOf(read.value), { by: 'person' }, now) : []),
    ...roomChanged(sqlite, roomId, now),
  ]
}

/**
 * What started them was changed while its calls wait in "Next up". `text`: how one reads now; null: it isn't wanted any more
 * and leaves the queue. Whoever calls stores why.
 */
export function changeWaiting(
  sqlite: DatabaseSync,
  startedBy: string,
  change: (
    callId: string,
    opening: string,
  ) => { title: string; opening: string; source?: JobSource } | null,
  now: string,
): DomainEventDraft[] {
  const changed = new Set<string>()
  const waiting = readable(
    sqlite.prepare('SELECT * FROM room_queue WHERE trigger_id = ? ORDER BY rowid').all(startedBy),
  )
  for (const row of waiting) {
    const text = change(row.webhook_id, row.opening)
    if (text?.title === row.title && text.opening === row.opening && !text.source) continue
    changed.add(row.room_id)
    if (text === null) sqlite.prepare('DELETE FROM room_queue WHERE id = ?').run(row.id)
    else
      sqlite
        .prepare('UPDATE room_queue SET title = ?, opening = ?, source = ? WHERE id = ?')
        .run(
          ...[text.title, text.opening],
          JSON.stringify(text.source ?? { ...row.source, title: text.title }),
          row.id,
        )
  }
  return [...changed].flatMap((roomId) => roomChanged(sqlite, roomId, now))
}

/** The chat goes: each call that waits there is told so, or its fire or task would wait for ever. */
export function dropQueue(
  sqlite: DatabaseSync,
  roomId: string,
  reason: string,
  now: string,
  options: WorkOptions = {},
): DomainEventDraft[] {
  const waiting = rows(sqlite, roomId)
  sqlite.prepare('DELETE FROM room_queue WHERE room_id = ?').run(roomId)
  // A kind this Score doesn't know has nobody to tell; that must not keep the chat from being deleted.
  return waiting.flatMap(
    (row) =>
      (options.kinds ?? WORK_KINDS)[kindOf(row)]?.dropped(
        sqlite,
        refOf(row),
        { by: 'score', reason },
        now,
      ) ?? [],
  )
}

/** Whether a room has calls waiting (cheap: read before taking a write transaction). */
export function hasQueued(sqlite: DatabaseSync, roomId: string): boolean {
  return Boolean(sqlite.prepare('SELECT 1 FROM room_queue WHERE room_id = ? LIMIT 1').get(roomId))
}

/** Whether `startQueued` has something to do in the room (also cheap). */
export function canStartQueued(
  sqlite: DatabaseSync,
  roomId: string,
  options: WorkOptions = {},
  troubles?: Troubles,
): boolean {
  if (!hasQueued(sqlite, roomId) || chatRefusal(sqlite, roomId, options) !== null) return false
  const lanes = lanesOf(sqlite, roomId)
  return rows(sqlite, roomId, troubles).some(
    (row) => !lanes.taken(kindOf(row)) || !hasAgent(sqlite, roomId),
  )
}

/** False once the agent of a Direct chat left the team: what waits there is dropped, also behind a job that stays open. */
const hasAgent = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct' AND lead_agent_id IS NULL")
    .get(roomId) === undefined

/** Every room with a call waiting. */
export const queuedRooms = (sqlite: DatabaseSync): string[] =>
  sqlite
    .prepare('SELECT DISTINCT room_id FROM room_queue')
    .all()
    .map((row) => String(row['room_id']))

/**
 * Starts the oldest waiting call when the room has no job running; in a Direct chat, where no job keeps the next one waiting,
 * all of them. A call nobody wants any more, or that can't start here now, is dropped and told why. Returns `started` so the
 * caller dispatches the turn.
 */
export function startQueued(
  sqlite: DatabaseSync,
  roomId: string,
  now: string,
  options: WorkOptions = {},
): { started: boolean; drafts: DomainEventDraft[] } {
  if (!canStartQueued(sqlite, roomId, options)) return { started: false, drafts: [] }
  const { started, stuck, drafts } = startWaiting(sqlite, roomId, now, options)
  // The call stays first and is tried again at the next job end or call.
  if (stuck && !started) throw stuck
  // Nobody wanted what waited: the queue emptied, so the room's Next up changed.
  return { started, drafts: started ? drafts : [...drafts, ...roomChanged(sqlite, roomId, now)] }
}

/** `startOldest` until the room is taken or nothing more can start. `started` and `found`: at least once. */
function startWaiting(
  sqlite: DatabaseSync,
  roomId: string,
  now: string,
  options: WorkOptions,
): ReturnType<typeof startOldest> {
  const all = startOldest(sqlite, roomId, now, options)
  const lanes = lanesOf(sqlite, roomId)
  for (let last = all; last.started && !(lanes.single && lanes.taken('trigger'));) {
    last = startOldest(sqlite, roomId, now, options)
    all.drafts.push(...last.drafts)
    all.stuck = last.stuck
  }
  return all
}

/** The oldest call whose lane is free. `stuck`: that one has to wait for its lead; nothing was written. */
function startOldest(
  sqlite: DatabaseSync,
  roomId: string,
  now: string,
  options: WorkOptions,
): { started: boolean; found: boolean; stuck: HttpError | null; drafts: DomainEventDraft[] } {
  // Looked through first and written after, so that a call that is stuck leaves no half-emptied queue.
  const gone: { row: QueueRow; reason: string }[] = []
  let next: { row: QueueRow; call: WorkCall } | null = null
  const lanes = lanesOf(sqlite, roomId)
  /** The kinds of work whose first call can't start yet. */
  const held: WorkKindName[] = []
  let stuck: HttpError | null = null
  for (const row of rows(sqlite, roomId)) {
    const kind = kindOf(row)
    const terms = workKind(kind, options).wanted(sqlite, refOf(row))
    if ('dropped' in terms) {
      gone.push({ row, reason: terms.dropped })
      continue
    }
    if (held.some((other) => lanes.same(other, kind))) continue
    if (lanes.taken(kind)) {
      held.push(kind)
      continue
    }
    const { title, opening, source } = row
    const call = { ...refOf(row), ...terms, kind, title, opening, source }
    const refused = callRefusal(sqlite, call)
    if (refused?.passes) {
      stuck = refused.error
      if (lanes.single) return { started: false, found: true, stuck, drafts: [] }
      held.push(kind)
      continue
    }
    if (refused) {
      gone.push({ row, reason: refused.error.message })
      continue
    }
    next = { row, call }
    break
  }
  const drafts: DomainEventDraft[] = []
  const leave = (row: QueueRow) => sqlite.prepare('DELETE FROM room_queue WHERE id = ?').run(row.id)
  for (const { row, reason } of gone) {
    leave(row)
    drafts.push(
      ...workKind(kindOf(row), options).dropped(sqlite, refOf(row), { by: 'score', reason }, now),
    )
  }
  if (!next)
    return { started: false, found: gone.length > 0, stuck: gone.length ? null : stuck, drafts }
  leave(next.row)
  drafts.push(
    ...startWork(sqlite, next.call, now, options).drafts,
    ...roomChanged(sqlite, roomId, now),
  )
  return { started: true, found: true, stuck: null, drafts }
}
