import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  RepeatingJobSchema,
  SCORE_SCHEDULE_HELP,
  ScoreScheduleSchema,
  type CreateRepeatingJob,
  type PatchRepeatingJob,
  type RepeatingJob,
} from '@score/contract'
import { z } from 'zod'
import { capabilitiesOf, engineOf, isRemovedAgent } from '../../engines/engine-of.ts'
import { cantBeRead, eachRow, readApart, rowOf, rowsOf, toConsole } from '../../db/row-by-row.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { changeWaiting } from '../work/queue.ts'
import { callRefusal } from '../work/start-work.ts'
import { knowsZone } from '../schedule-next.ts'
import { isOnce, nextTime, tooOften } from './due.ts'
import { NO_SCHEDULES } from './fire.ts'
import {
  lastDue,
  noteFire,
  readFire,
  readRow,
  RowSchema,
  turnOff,
  type RepeatingRow,
} from './rows.ts'
import { isOn, TURNED_OFF } from './work.ts'
import { hostZone, openingOf, sourceOf } from './words.ts'

// Score's own repeating jobs as people make and change them (RT.R5-3). All writes need the caller's transaction.

const MOST_JOBS = 50

const ViewSchema = RowSchema.extend({
  room_name: z.string().nullable(),
  fire_at: z.string().nullable(),
  fire_outcome: z.string().nullable(),
  fire_reason: z.string().nullable(),
  fire_job: z.string().nullable(),
  ran_at: z.string().nullable(),
})
export type RepeatingView = z.infer<typeof ViewSchema>

const VIEW = `SELECT r.*, c.name AS room_name, f.due_at AS fire_at, f.outcome AS fire_outcome, f.reason AS fire_reason,
    f.job_id AS fire_job, (SELECT due_at FROM score_fires WHERE repeating_id = r.id AND message_id IS NOT NULL
                           ORDER BY due_at DESC LIMIT 1) AS ran_at
  FROM score_repeating r LEFT JOIN rooms c ON c.id = r.room_id
  LEFT JOIN score_fires f ON f.repeating_id = r.id
    AND f.due_at = (SELECT max(due_at) FROM score_fires WHERE repeating_id = r.id)
  WHERE r.removed_at IS NULL`

export function asRepeatingJob(row: RepeatingView): RepeatingJob {
  return RepeatingJobSchema.parse({
    id: row.id,
    by: 'score',
    agentId: row.agent_id,
    title: row.title,
    schedule: row.schedule,
    timezone: row.timezone,
    description: row.prompt,
    descriptionComplete: true,
    enabled: row.enabled,
    pausedReason: row.paused_reason,
    nextRunAt: row.enabled ? row.next_run_at : null,
    lastRunAt: row.ran_at,
    lastFire: row.fire_at && {
      at: row.fire_at,
      outcome: row.fire_outcome,
      reason: row.fire_reason,
      jobId: row.fire_job,
    },
    model: row.model?.model ?? null,
    provider: row.model?.provider ?? null,
    spendCapUsd: row.spend_cap_usd,
    deliverTo: row.room_id && { roomId: row.room_id, roomName: row.room_name },
  })
}

const CANT_READ = 'It can’t be read. Delete it and make it again.'
const NO_ZONE = 'Its time zone isn’t known. Choose another.'

/** One that can't be read is off and says why. What is taken from its row then are columns that are always there. */
function shownJob(row: Record<string, unknown>): RepeatingJob {
  const read = readApart(() => asRepeatingJob(ViewSchema.parse(row)))
  if (read.ok)
    return knowsZone(read.value.timezone ?? 'UTC')
      ? read.value
      : { ...read.value, enabled: false, nextRunAt: null, pausedReason: NO_ZONE }
  toConsole.tell(`Repeating job ${String(row['id'])}`, read.error)
  return RepeatingJobSchema.parse({
    ...{ id: row['id'], by: 'score', agentId: row['agent_id'], title: row['title'] },
    ...{ schedule: row['schedule'], timezone: row['timezone'], description: row['prompt'] },
    ...{ descriptionComplete: false, enabled: false, pausedReason: CANT_READ, nextRunAt: null },
    ...{ lastRunAt: null, lastFire: null, model: null, provider: null, spendCapUsd: null },
    deliverTo: null,
  })
}

/** An agent's jobs, or without an id everyone's. */
export const jobsOf = (sqlite: DatabaseSync, agentId?: string): RepeatingJob[] =>
  eachRow(
    rowsOf(
      sqlite.prepare(
        `${VIEW} AND r.agent_id = coalesce(?, r.agent_id) ORDER BY r.created_at, r.id`,
      ),
      agentId ?? null,
    ),
    ({ id }) => `What is shown of repeating job ${String(id)}`,
    (row) => [shownJob(row)],
    toConsole,
  )

export function getJob(sqlite: DatabaseSync, id: string): RepeatingJob | null {
  const row = rowOf(sqlite.prepare(`${VIEW} AND r.id = ?`), id)
  return row === undefined ? null : shownJob(row)
}

const bad = (message: string) => new HttpError(400, 'bad_request', message)
const conflict = (message: string) => new HttpError(409, 'conflict', message)

const gone = () => new HttpError(404, 'not_found', 'Couldn’t find that repeating job.')

export function needRow(sqlite: DatabaseSync, id: string): RepeatingRow {
  const read = readApart(() => readRow(sqlite, id))
  if (!read.ok) throw cantBeRead(read.error) ? conflict(CANT_READ) : read.error
  if (!read.value || read.value.removed_at !== null) throw gone()
  return read.value
}

function checkAgent(sqlite: DatabaseSync, agentId: string): void {
  if (isRemovedAgent(sqlite, agentId)) throw conflict('This agent was removed.')
  if (!capabilitiesOf(sqlite, agentId)?.schedules)
    throw new HttpError(422, 'unsupported_agent', NO_SCHEDULES)
}

function checkRoomFor(sqlite: DatabaseSync, agentId: string): void {
  const { n } = sqlite
    .prepare('SELECT count(*) AS n FROM score_repeating WHERE agent_id = ? AND removed_at IS NULL')
    .get(agentId) as { n: number }
  if (n >= MOST_JOBS) throw conflict(`An agent can have at most ${MOST_JOBS} repeating jobs.`)
}

/** Whether the agent can work there, by the rules of starting work itself. */
function checkChat(
  sqlite: DatabaseSync,
  job: { agentId: string; roomId: string | null; spendCapUsd: number | null },
): void {
  if (job.roomId === null) {
    if (job.spendCapUsd !== null) throw bad('A spending limit needs a group chat.')
    return
  }
  if (!sqlite.prepare('SELECT 1 FROM rooms WHERE id = ?').get(job.roomId))
    throw bad('Couldn’t find that chat.')
  const refused = callRefusal(sqlite, { ...job, kind: 'schedule', roomId: job.roomId })
  if (refused) throw refused.error
}

function checkSchedule(text: string): string {
  const schedule = ScoreScheduleSchema.safeParse(text)
  if (!schedule.success) throw bad(SCORE_SCHEDULE_HELP)
  if (tooOften(schedule.data)) throw bad('Score repeats a job at most every 5 minutes.')
  return schedule.data
}

/** The first time from now on: nothing that has passed is made up for, and no time that has a row comes again. */
function firstTime(
  job: { schedule: string; timezone: string },
  now: string,
  last: string | null = null,
): string {
  if (!knowsZone(job.timezone)) throw bad('Score doesn’t know that time zone.')
  const after = new Date(last !== null && last > now ? last : now)
  const next = nextTime({ ...job, anchor_at: now }, after)
  if (!next)
    throw bad(isOnce(job.schedule) ? 'That time has already passed.' : 'This schedule never comes.')
  return next.toISOString()
}

const stored = (model: unknown) => (model ? JSON.stringify(model) : null)

export function createRepeating(
  sqlite: DatabaseSync,
  agentId: string,
  req: CreateRepeatingJob,
  now: string,
): RepeatingJob {
  checkAgent(sqlite, agentId)
  checkRoomFor(sqlite, agentId)
  const job = { schedule: checkSchedule(req.schedule), timezone: req.timezone ?? hostZone() }
  const next = firstTime(job, now)
  const roomId = req.deliverTo ?? null
  const spendCapUsd = req.spendCapUsd ?? null
  checkChat(sqlite, { agentId, roomId, spendCapUsd })
  const id = `rj_${randomUUID()}`
  sqlite
    .prepare(
      `INSERT INTO score_repeating (id, agent_id, title, prompt, schedule, timezone, room_id, model, spend_cap_usd, enabled,
         anchor_at, next_run_at, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 1, ?10, ?11, ?10, ?10)`,
    )
    .run(
      ...[id, agentId, req.title, req.prompt, job.schedule, job.timezone, roomId],
      ...[stored(req.model), spendCapUsd, now, next],
    )
  return getJob(sqlite, id)!
}

/** A run that waits in "Next up" was asked for by the old schedule: with a new one, or turned off, it doesn't start. */
function patchWaiting(
  sqlite: DatabaseSync,
  id: string,
  newSchedule: boolean,
  now: string,
): DomainEventDraft[] {
  const row = needRow(sqlite, id)
  const why = !isOn(row) ? TURNED_OFF : newSchedule ? 'Its schedule was changed.' : null
  return changeWaiting(
    sqlite,
    id,
    (dueAt) => {
      if (why === null || readFire(sqlite, id, dueAt)?.by_hand)
        return {
          title: row.title,
          opening: openingOf(row),
          source: { ...sourceOf(row), kind: 'schedule' },
        }
      noteFire(sqlite, { id, dueAt }, { outcome: 'skipped', reason: why }, now)
      return null
    },
    now,
  )
}

/** Its events go into `drafts`: they are about the chat where a run of it waits. */
export function patchRepeating(
  sqlite: DatabaseSync,
  id: string,
  req: PatchRepeatingJob,
  now: string,
  drafts: DomainEventDraft[] = [],
): RepeatingJob {
  const row = needRow(sqlite, id)
  const next = {
    title: req.title ?? row.title,
    prompt: req.prompt ?? row.prompt,
    timezone: req.timezone ?? row.timezone,
    schedule:
      req.schedule === undefined || req.schedule === row.schedule
        ? row.schedule
        : checkSchedule(req.schedule),
    roomId: req.deliverTo === undefined ? row.room_id : req.deliverTo,
    model: req.model === undefined ? row.model : req.model,
    spendCapUsd: req.spendCapUsd === undefined ? row.spend_cap_usd : req.spendCapUsd,
    enabled: req.enabled ?? row.enabled,
  }
  const turnedOn = next.enabled && !row.enabled
  if (turnedOn) checkAgent(sqlite, row.agent_id)
  if (turnedOn || req.deliverTo !== undefined || req.spendCapUsd !== undefined)
    checkChat(sqlite, { ...next, agentId: row.agent_id })
  // A form sends every field; only a new value starts the schedule again.
  const changed = turnedOn || next.schedule !== row.schedule || next.timezone !== row.timezone
  const rearmed = changed
    ? { anchor: now, at: firstTime(next, now, lastDue(sqlite, id, now)) }
    : { anchor: row.anchor_at, at: row.next_run_at }
  sqlite
    .prepare(
      `UPDATE score_repeating SET title = ?, prompt = ?, schedule = ?, timezone = ?, room_id = ?, model = ?,
         spend_cap_usd = ?, enabled = ?, paused_reason = ?, anchor_at = ?, next_run_at = ?, updated_at = ? WHERE id = ?`,
    )
    .run(
      ...[next.title, next.prompt, next.schedule, next.timezone, next.roomId, stored(next.model)],
      ...[next.spendCapUsd, Number(next.enabled)],
      // Turned on or off by a person, it is no longer Score that turned it off.
      ...[
        req.enabled === undefined ? row.paused_reason : null,
        rearmed.anchor,
        rearmed.at,
        now,
        id,
      ],
    )
  drafts.push(...patchWaiting(sqlite, id, changed, now))
  return getJob(sqlite, id)!
}

/** What it started goes on, and its times stay on record. One that can't be read goes too. */
export function removeRepeating(sqlite: DatabaseSync, id: string, now: string): void {
  const { changes } = sqlite
    .prepare(
      `UPDATE score_repeating SET enabled = 0, next_run_at = NULL, removed_at = ?1, updated_at = ?1
       WHERE id = ?2 AND removed_at IS NULL`,
    )
    .run(now, id)
  if (changes === 0) throw gone()
}

/** `paused_reason` of a job that went with what it was for. */
const PUT_AWAY = 'What it was for was deleted.'

/** Removed until `bringBack`. */
export function putAway(sqlite: DatabaseSync, id: string, now: string): void {
  turnOff(sqlite, id, PUT_AWAY, now)
  removeRepeating(sqlite, id, now)
}

/** One that was on when it was put away runs again from now on; when it can't any more, it stays off and says why. */
export function bringBack(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] {
  const drafts: DomainEventDraft[] = []
  const back = sqlite.prepare('UPDATE score_repeating SET removed_at = NULL WHERE id = ?')
  if (back.run(id).changes === 0 || needRow(sqlite, id).paused_reason !== PUT_AWAY) return drafts
  try {
    patchRepeating(sqlite, id, { enabled: true }, now, drafts)
  } catch (error) {
    // Checked before anything is written.
    if (!(error instanceof HttpError)) throw error
    sqlite
      .prepare('UPDATE score_repeating SET paused_reason = ? WHERE id = ?')
      .run(error.message, id)
  }
  return drafts
}

/** The job, its history and its next time go to another agent. One that worked in a Direct chat works in the new one's. */
export function moveJob(
  sqlite: DatabaseSync,
  id: string,
  agentId: string,
  now: string,
): RepeatingJob {
  const row = needRow(sqlite, id)
  if (row.agent_id === agentId) return getJob(sqlite, id)!
  checkAgent(sqlite, agentId)
  checkRoomFor(sqlite, agentId)
  if (row.model && engineOf(sqlite, agentId) !== engineOf(sqlite, row.agent_id))
    throw conflict(
      'This job is set to a model the other agent can’t use. Let it follow the agent’s own model first.',
    )
  const direct = sqlite
    .prepare("SELECT 1 FROM rooms WHERE id = ? AND role = 'direct'")
    .get(row.room_id)
  const roomId = direct ? null : row.room_id
  checkChat(sqlite, { agentId, roomId, spendCapUsd: row.spend_cap_usd })
  sqlite
    .prepare('UPDATE score_repeating SET agent_id = ?, room_id = ?, updated_at = ? WHERE id = ?')
    .run(agentId, roomId, now, id)
  return getJob(sqlite, id)!
}

/** Turns off every job of an agent that is being removed, in that transaction; the list shows the reason. */
export function turnOffJobsOf(
  sqlite: DatabaseSync,
  agentId: string,
  reason: string,
  now: string,
): void {
  for (const job of jobsOf(sqlite, agentId)) turnOff(sqlite, job.id, reason, now)
}
