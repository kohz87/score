import type { Brief, BriefHour, BriefLine, BriefPart } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../../redact.ts'
import { nameOf } from '../plain-names.ts'
import { lineOf, waitingRows, type WaitingRow } from '../what-waits.ts'
import { nextTime } from '../repeating/due.ts'
import { recipeSchedules } from '../recipe-schedules.ts'
import { taskLink } from './links.ts'
import { addDays, dayKey, startOfDay } from '../reports-time.ts'

// What Score knows by itself: what waits for the person, what is done, what failed and what is due today (RT.U5-1, step C). No
// model and no request, so a brief is whole without either. The list of what waits is the one that Telegram has.

const roomLink = (roomId: string | null, jobId: string | null = null): string | null =>
  roomId === null
    ? null
    : `/b?${new URLSearchParams({ room: roomId, ...(jobId ? { job: jobId } : {}) }).toString()}`

const HeldSchema = z.object({ id: z.string(), title: z.string(), agentId: z.string().nullable() })

const TASKS = '/b/tasks'

/** On a phone it has no title; here it stands beside the task itself. */
const blockedLine = (sqlite: DatabaseSync, id: string): string => {
  const row = sqlite.prepare('SELECT title, late_at FROM score_tasks WHERE id = ?').get(id)
  const why = row?.['late_at'] == null ? 'is blocked and waits for you' : 'was due and didn’t start. Start it now?' // prettier-ignore
  return redact(`“${String(row?.['title'])}” ${why}${why.endsWith('?') ? '' : '.'}`)
}

const textOf = (sqlite: DatabaseSync, row: WaitingRow): string => {
  if (row.what === 'blocked') return blockedLine(sqlite, row.id)
  if (row.what === 'gate') return redact(`“${row.title}” waits for your approval.`)
  if (row.what === 'stopped') return redact(`“${row.title}” is paused and waits for you.`)
  return lineOf(sqlite, row)
}

/** A line of what waits is one ask, or all that read the same and stand in the same place: their ids stand in its own. */
export const idsOf = ({ id }: Pick<BriefLine, 'id'>): string[] => id.split(' ')
function together(lines: readonly BriefLine[]): BriefLine[] {
  const all = new Map<string, BriefLine>()
  for (const line of lines) {
    // Each task has its own address, and all of them stand on the board: several with one name open there.
    const place = line.link?.startsWith(`${TASKS}/`) ? TASKS : line.link
    const key = JSON.stringify([line.text, place])
    const same = all.get(key)
    all.set(key, same ? { ...same, id: `${same.id} ${line.id}`, link: place, count: same.count + line.count } : line) // prettier-ignore
  }
  return [...all.values()]
}

/** Each ask alone. */
export function waits(sqlite: DatabaseSync): BriefLine[] {
  const asks = waitingRows(sqlite, '')
    .filter(({ what }) => what !== 'done')
    .map((row) => ({
      ...{ id: `${row.what}:${row.id}`, agentId: row.agent_id, over: false, count: 1 },
      text: textOf(sqlite, row),
      link:
        row.what === 'code'
          ? '/b/code'
          : row.what === 'blocked'
            ? taskLink(row.id)
            : (roomLink(row.room_id, row.job_id) ?? '/b/home?needs=1'),
    }))
  // Work the main agent gave out that only the person starts.
  const held = z.array(HeldSchema).parse(
    sqlite
      .prepare(
        `SELECT t.id, t.title, t.assignee AS agentId FROM passed_tasks p JOIN score_tasks t ON t.id = p.task_id
         WHERE p.held = 1 AND t.status = 'todo' AND t.wanted = 0 ORDER BY t.n`,
      )
      .all(),
  )
  return [
    ...asks,
    ...held.map(({ id, title, agentId }) => ({
      ...{ id: `start:${id}`, agentId, over: false, count: 1, link: taskLink(id) },
      text: redact(`“${title}” for ${nameOf(sqlite, agentId)} waits for your Start.`),
    })),
  ]
}

const EndedSchema = z.object({
  id: z.string(),
  title: z.string(),
  agentId: z.string().nullable(),
  roomId: z.string().nullable(),
  jobId: z.string().nullable(),
  count: z.number().default(1),
})
type Ended = z.infer<typeof EndedSchema>
const linesOf = (
  rows: unknown[],
  said: (row: Ended) => string,
  link = (row: Ended) => roomLink(row.roomId, row.jobId) ?? TASKS,
) =>
  z
    .array(EndedSchema)
    .parse(rows)
    .map((row) => ({
      ...{
        id: row.id,
        text: redact(said(row)),
        agentId: row.agentId,
        over: false,
        count: row.count,
      },
      link: link(row),
    }))

/** Finished after `since`, and still so. */
export const done = (sqlite: DatabaseSync, since: string): BriefLine[] =>
  linesOf(
    sqlite
      .prepare(
        `SELECT id, title, assignee AS agentId, room_id AS roomId, NULL AS jobId FROM score_tasks
         WHERE status = 'done' AND completed_at > ? ORDER BY completed_at, n`,
      )
      .all(since),
    ({ title }) => title,
    ({ id }) => taskLink(id),
  )

/** Went wrong after `since` and wasn't put right: a task whose last word is a failure, a repeating job, a recipe. */
export const failed = (sqlite: DatabaseSync, since: string): BriefLine[] => [
  ...linesOf(
    sqlite
      .prepare(
        `SELECT t.id, t.title, t.assignee AS agentId, t.room_id AS roomId, NULL AS jobId FROM score_tasks t
         JOIN score_task_activity a ON a.task_id = t.id
         WHERE a.kind = 'fail' AND a.at > ? AND t.status NOT IN ('done', 'archived')
           AND a.n = (SELECT max(n) FROM score_task_activity WHERE task_id = t.id AND kind IN ('finish', 'fail', 'begin'))
         ORDER BY a.at, t.n`,
      )
      .all(since),
    ({ title }) => `${title}: it went wrong`,
    ({ id }) => taskLink(id),
  ),
  ...linesOf(
    sqlite
      .prepare(
        // One line for a job, however often it was: with the chat of the last time.
        `SELECT 'fire:' || f.repeating_id AS id, j.title, j.agent_id AS agentId, j.room_id AS roomId, f.job_id AS jobId,
           COUNT(*) AS count, MAX(f.due_at) AS last FROM score_fires f JOIN score_repeating j ON j.id = f.repeating_id
         WHERE f.outcome = 'failed' AND f.noted_at > ? AND j.removed_at IS NULL GROUP BY f.repeating_id ORDER BY last`,
      )
      .all(since),
    ({ title }) => `${title}: it didn’t run`,
  ),
  ...linesOf(
    sqlite
      .prepare(
        `SELECT 'recipe:' || s.workflow_id AS id, d.name AS title, NULL AS agentId, s.room_id AS roomId, NULL AS jobId
         FROM recipe_schedules s JOIN workflow_definitions d ON d.id = s.workflow_id
         WHERE s.last_outcome = 'failed' AND s.last_at > ? ORDER BY d.name`,
      )
      .all(since),
    ({ title }) => `${title}: it couldn’t start`,
  ),
]

const TimedSchema = z.object({
  title: z.string(),
  schedule: z.string(),
  timezone: z.string(),
  anchor_at: z.string(),
})
export const clockOf = (at: number, timezone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at) // prettier-ignore

/** Repeating jobs, recipes and tasks that have a time left today, each once with its next one. */
export function dueToday(sqlite: DatabaseSync, now: string, timezone: string): BriefHour[] {
  const day = dayKey(Date.parse(now), timezone)
  const end = startOfDay(addDays(day, 1), timezone)
  const jobs = z
    .array(TimedSchema)
    .parse(
      sqlite
        .prepare(
          'SELECT title, schedule, timezone, anchor_at FROM score_repeating WHERE enabled = 1 ORDER BY title, id',
        )
        .all(),
    )
    .map((row) => ({ title: row.title, at: nextTime(row, new Date(now))?.getTime() }))
  const recipes = recipeSchedules(sqlite)
    .filter(({ enabled }) => enabled)
    .map(({ recipeName, nextRunAt }) => ({ title: recipeName, at: nextRunAt ? Date.parse(nextRunAt) : undefined })) // prettier-ignore
  const all: { title: string; at: number | undefined; link?: string }[] = [...jobs, ...recipes]
  // Decision 229. One that nobody has started, or that is blocked, doesn't start at its time either.
  for (const row of sqlite
    .prepare(
      "SELECT id, title, start_at FROM score_tasks WHERE start_at IS NOT NULL AND wanted = 1 AND status != 'blocked'",
    )
    .all())
    all.push({
      ...{ title: String(row['title']), at: Date.parse(String(row['start_at'])) },
      link: taskLink(String(row['id'])),
    })
  return all
    .flatMap(({ title, at, link = '/b/workflows/scheduled' }) =>
      at === undefined || at < Date.parse(now) || at >= end ? [] : [{ title, at, link }],
    )
    .sort((a, b) => a.at - b.at)
    .map(({ title, at, link }) => ({
      ...{ time: clockOf(at, timezone), text: redact(title), minutes: null, meeting: false },
      link,
    }))
}

const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.string(),
  assignee: z.string().nullable(),
  updated: z.string(),
  revision: z.number(),
})
/** For a model that looks around: the tasks that aren't done, newest first. */
export const openTasks = (sqlite: DatabaseSync, most: number) =>
  z.array(TaskSchema).parse(
    sqlite
      .prepare(
        `SELECT id, title, status, assignee, updated_at AS updated, revision FROM score_tasks
           WHERE status NOT IN ('done', 'archived') ORDER BY updated_at DESC, n DESC LIMIT ?`,
      )
      .all(most),
  )

/** So many of each stand on Home, a few of them at first. */
const MOST = 50
export type BriefFacts = Omit<Brief, 'day' | 'at' | 'timezone' | 'opening'>

/**
 * All of a brief. A list that can't be read is named, and the others still stand. `meetings`: null when the calendar gave none
 * because it is missing or failed, which `missing` then says.
 */
export function factsNow(
  sqlite: DatabaseSync,
  {
    since,
    timezone,
    meetings,
    missing: before,
  }: {
    since: string
    timezone: string
    meetings: readonly BriefHour[]
    missing: readonly string[]
  },
  now: string,
): BriefFacts {
  const missing = [...before]
  const unread: BriefPart[] = []
  const read = <T>(part: BriefPart, what: string, list: () => T[]): T[] => {
    try {
      return list()
    } catch {
      missing.push(`Couldn’t read ${what}.`)
      unread.push(part)
      return []
    }
  }
  const wrong = together(read('failed', 'what failed', () => failed(sqlite, since)))
  const all = {
    failed: wrong,
    // A task that went wrong waits as well. It is said once.
    waits: together(
      read('waits', 'what waits for you', () => waits(sqlite)).filter(
        ({ id }) => !wrong.some((one) => idsOf(one).some((task) => `blocked:${task}` === id)),
      ),
    ),
    done: read('done', 'what is done', () => done(sqlite, since)),
    today: [
      ...meetings,
      ...read('today', 'what is due today', () => dueToday(sqlite, now, timezone)),
    ].sort((a, b) => ((a.time ?? '') < (b.time ?? '') ? -1 : 1)),
  }
  // Meetings that weren't read are said, and whatever else is due is there.
  if (before.length > 0 && !unread.includes('today')) unread.push('today')
  const more = (list: readonly unknown[]) => Math.max(0, list.length - MOST)
  const left = (list: readonly BriefLine[]) => list.slice(MOST).reduce((sum, { count }) => sum + count, 0) // prettier-ignore
  return {
    since,
    waits: all.waits.slice(0, MOST),
    failed: all.failed.slice(0, MOST),
    done: all.done.slice(0, MOST),
    today: all.today.slice(0, MOST),
    more: {
      ...{ waits: left(all.waits), failed: left(all.failed) },
      ...{ done: more(all.done), today: more(all.today) },
    },
    ...{ missing, unread },
  }
}
