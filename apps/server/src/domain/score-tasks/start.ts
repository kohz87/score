import { LATE_HOURS, MOST_DAYS_AHEAD, type TaskWaitRule, type TaskWhen } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { hostZone } from '../repeating/words.ts'
import { asksForStart, carryStart } from './chain.ts'
import { needTask, parentsOf, readTaskRow, type TaskRow } from './rows.ts'
import { refusal } from './states.ts'
import { bad, checkCircle, checkParents, conflict, link, say, settle, tellChildren, unlink, writing, type TaskWrite, type Write } from './writing.ts' // prettier-ignore

// When a task starts (decision 229): not before a time, after other tasks, or both. `start_at` is a time still to come: as
// long as it is there the task is as little ready as with a task it waits for, and `comeDue` takes it away. So there is one way
// from waiting to ready, and it is walked once. `due_at` stays from then until its agent begins: 12 hours later it is late
// (`late.ts`).

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** It has begun: how it starts can't change any more. */
export const hasBegun = ({ status }: Pick<TaskRow, 'status'>): boolean =>
  !['todo', 'ready', 'scheduled', 'blocked'].includes(status)

export type Wait = Omit<Extract<TaskWhen, { kind: 'wait' }>, 'kind'>

/** Checked and in the one form the database takes. */
export function startTime(
  { at, timezone }: Pick<Wait, 'at' | 'timezone'>,
  now: string,
): { at: string | null; zone: string | null } {
  if (at === undefined) return { at: null, zone: null }
  const time = Date.parse(at)
  if (!(time > Date.parse(now))) throw bad('That time has passed. Choose a later one.')
  if (time - Date.parse(now) > MOST_DAYS_AHEAD * DAY)
    throw bad('That is too far ahead. Choose a time in the next two years.')
  const zone = timezone ?? hostZone()
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: zone })
  } catch {
    throw bad('Score doesn’t know that time zone.')
  }
  return { at: new Date(time).toISOString(), zone }
}

/** `Mon 29 Dec, 09:00 (Europe/Berlin)`: where there is only text. */
export const timeWords = (at: string, zone: string | null): string => {
  const timeZone = zone ?? hostZone()
  const parts = new Intl.DateTimeFormat('en-GB', {
    ...{ timeZone, weekday: 'short', day: 'numeric', month: 'short' },
    ...{ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' },
  }).formatToParts(new Date(at))
  const of = (type: string) => parts.find((part) => part.type === type)?.value
  return `${of('weekday')} ${of('day')} ${of('month')}, ${of('hour')}:${of('minute')} (${timeZone})`
}

const keys = (parents: readonly { n: number }[]) => parents.map(({ n }) => `T-${n}`).join(', ')

interface StartPlan {
  before: TaskRow
  kind: TaskWhen['kind']
  time: ReturnType<typeof startTime>
  rule: TaskWaitRule
  added: string[]
  dropped: ReturnType<typeof parentsOf>
}

/** Another choice of when it starts, checked before anything is written. `row`: with the agent it has from then on. */
export function planStart(
  sqlite: DatabaseSync,
  row: TaskRow,
  when: TaskWhen,
  now: string,
): StartPlan {
  const { id, status } = row
  if (hasBegun(row)) throw conflict(refusal(status, 'start'), { hermesStatus: status })
  if (when.kind !== 'myself' && row.assignee === null)
    throw conflict('Choose who does this task first.')
  const wait: Wait = when.kind === 'wait' ? when : {}
  const time = startTime(wait, now)
  // Start now leaves the rule: one that failed is still over for a task that takes any end.
  const rule = when.kind === 'now' ? row.start_rule : (wait.rule ?? 'done')
  const after = [...new Set(wait.after ?? [])]
  const old = parentsOf(sqlite, id)
  // What came of a task that is over stays known to this one, whatever it waits for now.
  const stand = parentsOf(sqlite, id, rule)
  const over = stand.filter(({ open }) => open === 0)
  const wished = new Set([...after, ...over.map((parent) => parent.id)])
  const known = new Set(old.map((parent) => parent.id))
  const added = after.filter((parent) => !known.has(parent))
  checkParents(sqlite, after, known)
  // Archived without the end that is asked for now: it would never come.
  const gone = stand.find(
    (one) => one.open === 1 && one.status === 'archived' && after.includes(one.id),
  )
  if (gone) throw bad(`T-${gone.n} is archived.`)
  checkCircle(sqlite, id, added)
  const dropped = old.filter((parent) => !wished.has(parent.id))
  return { before: row, kind: when.kind, time, rule, added, dropped }
}

export function changeStart(
  w: Write,
  { before, kind, time, rule, added, dropped }: StartPlan,
): void {
  const { sqlite, now } = w
  const { id } = before
  unlink(w, id, dropped.map((parent) => parent.id)) // prettier-ignore
  link(w, id, added)
  sqlite
    .prepare(
      // Blocked before: it is a new try, as with Unblock. Paused: it stays so, and goes at Resume.
      `UPDATE score_tasks SET status = iif(status = 'scheduled', status, 'todo'), start_at = ?, start_zone = ?, start_by = ?,
         start_rule = ?, late_at = NULL, due_at = NULL, ended_at = NULL, wanted = ?, began = NULL, note = NULL, updated_at = ?,
         asks_start = NULL, depth = 0, root = NULL, need = NULL, choices = NULL, asks_giver = 0, answer = NULL WHERE id = ?`,
    )
    .run(time.at, time.zone, kind === 'wait' ? 'you' : null, rule, Number(kind !== 'myself'), now, id) // prettier-ignore
  settle(w, id)
  const still = parentsOf(sqlite, id).filter(({ open }) => open === 1)
  const words = [
    ...(still.length ? [`after ${keys(still)}`] : []),
    ...(time.at === null ? [] : [`not before ${timeWords(time.at, time.zone)}`]),
  ].join(', ')
  const without = dropped.filter(({ open }) => open === 1)
  const started = without.length ? `Started without waiting for ${keys(without)}` : 'Started'
  const said = kind === 'wait' && words ? `Starts ${words}` : started
  // Left for now, whoever gave it out hears that it isn't coming.
  const left = kind === 'myself' && (before.wanted || before.asks_start !== null)
  say(w, id, left ? 'leave' : 'when', kind === 'myself' ? 'Waits until you start it' : said, 'you')
  tellChildren(w, before)
}

/** The person starts it, whatever it waits for. Pressed twice it is one start. */
export function startNow(sqlite: DatabaseSync, id: string, now: string): TaskWrite {
  const row = needTask(sqlite, id)
  const goes = row.wanted && row.start_at === null && (row.status === 'ready' || row.status === 'scheduled') // prettier-ignore
  const plan = planStart(sqlite, row, { kind: 'now' }, now)
  return writing(sqlite, now, id, (w) => {
    if (goes && plan.dropped.length === 0) {
      // Only theirs now, so that what it asks is asked them.
      sqlite
        .prepare(
          'UPDATE score_tasks SET began = NULL, due_at = NULL, depth = 0, root = NULL WHERE id = ?',
        )
        .run(id)
      return
    }
    changeStart(w, plan)
  })
}

/** It is ready, but words from outside are in it by now and no person started it: it asks for that instead. Null: it may go. */
export function askIfOutside(sqlite: DatabaseSync, id: string, now: string): TaskWrite | null {
  const row = needTask(sqlite, id)
  if (row.status !== 'ready' || !asksForStart(sqlite, id, now)) return null
  return writing(sqlite, now, id, (w) => tellChildren(w, row))
}

/** The tasks whose time came; ids only, so that a row nobody can read stops no other. */
export const dueTasks = (sqlite: DatabaseSync, now: string): string[] =>
  sqlite
    .prepare('SELECT id FROM score_tasks WHERE start_at <= ? ORDER BY start_at, n')
    .all(now)
    .map((row) => String(row['id']))

/** Due before this it is late. */
export const lateBefore = (now: string): string =>
  new Date(Date.parse(now) - LATE_HOURS * HOUR).toISOString()

/** It was due too long ago to start by itself: the person is asked. */
export function askLate(w: Write, row: TaskRow, due: string): void {
  const note = `It was due ${timeWords(due, row.start_zone)}. Score couldn’t start it then. Start now?`
  w.sqlite
    .prepare(
      `UPDATE score_tasks SET status = 'blocked', start_at = NULL, due_at = NULL, late_at = ?, note = ?, updated_at = ?,
         need = NULL, choices = NULL, asks_giver = 0, waits = 0, ended_at = NULL WHERE id = ?`,
    )
    .run(due, note, w.now, row.id)
  say(w, row.id, 'late', note, 'score')
  tellChildren(w, row)
}

/**
 * Its time came. It starts as soon as nothing else holds it, and from then on nobody is taken to be watching. Too late, because
 * Score was off or held all work, it starts nothing: the person is asked. Whoever has not been started, or is blocked, only
 * loses the time.
 */
export function comeDue(sqlite: DatabaseSync, id: string, now: string): DomainEventDraft[] {
  const row = readTaskRow(sqlite, id)
  if (!row || row.start_at === null || row.start_at > now) return []
  const due = row.start_at
  let goes = row.wanted && (row.status === 'todo' || row.status === 'scheduled')
  const open = parentsOf(sqlite, id).filter((parent) => parent.open === 1)
  return writing(sqlite, now, id, (w) => {
    if (goes && !open.length && due < lateBefore(now)) return askLate(w, row, due)
    if (goes && carryStart(sqlite, id, now)) goes = false
    sqlite
      .prepare(
        `UPDATE score_tasks SET start_at = NULL, due_at = iif(?1, start_at, NULL), began = iif(?1, coalesce(began, 'schedule'), began),
           updated_at = ?2 WHERE id = ?3`,
      )
      .run(Number(goes), now, id)
    settle(w, id)
    if (goes)
      say(w, id, 'due', open.length ? `Its time came. It still waits for ${keys(open)}` : 'Its time came', 'score') // prettier-ignore
  }).drafts
}
