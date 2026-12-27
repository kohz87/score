import { eachRow, type Troubles } from '../../db/row-by-row.ts'
import { GRACE_MS } from '../recipe-schedules.ts'
import { nextFire, parseSchedule } from '../schedule-next.ts'

// When Score's own repeating jobs are due (RT.R5-3). Pure: rows and a time go in. The rules are those of a recipe's
// schedule (`dueFires`), a property test compares the two; only `at <UTC time>`, for once, is new.

export interface Timed {
  id: string
  schedule: string
  timezone: string
  anchor_at: string
  next_run_at: string | null
}

export const isOnce = (schedule: string): boolean => schedule.startsWith('at ')

/** The first time strictly after `after`; null when there is none. */
export function nextTime(row: Omit<Timed, 'id' | 'next_run_at'>, after: Date): Date | null {
  if (!isOnce(row.schedule))
    return nextFire(row.schedule, row.timezone, after, new Date(row.anchor_at))
  const once = new Date(row.schedule.slice('at '.length))
  return once > after ? once : null
}

/** What the log calls it when they can't be read. */
export const timesOf = (id: string): string => `The times of repeating job ${id}`

/** How many times a long time off is counted up to, as for recipes. */
const MOST_MISSED = 100

export function dueJobs(
  rows: readonly Timed[],
  now: string,
  troubles?: Troubles,
): { id: string; dueAt: string; late: boolean; missed: number }[] {
  const until = Date.parse(now)
  return eachRow(
    rows,
    ({ id }) => timesOf(id),
    (row) => {
      const dueAt = row.next_run_at
      if (dueAt === null || Date.parse(dueAt) > until) return []
      const late = until - Date.parse(dueAt) > GRACE_MS
      let missed = late ? 1 : 0
      for (let at = new Date(dueAt); late && missed < MOST_MISSED; missed += 1) {
        const next = nextTime(row, at)
        if (!next || next.getTime() > until) break
        at = next
      }
      return [{ id: row.id, dueAt, late, missed }]
    },
    troubles,
  )
}

const LEAST_MINUTES = 5
const DAY = 86_400_000

/** Whether two times of the schedule can lie less than 5 minutes apart (the clock changes aside). */
export function tooOften(schedule: string): boolean {
  const parsed = parseSchedule(schedule)
  if (!parsed) return false
  if (parsed.kind === 'every') return parsed.ms < LEAST_MINUTES * 60_000
  const times = parsed.hours.flatMap((hour) => parsed.minutes.map((minute) => hour * 60 + minute))
  if (times.some((time, index) => index > 0 && time - times[index - 1]! < LEAST_MINUTES))
    return true
  if (24 * 60 + times[0]! - times.at(-1)! >= LEAST_MINUTES) return false
  // Around midnight it is too often only if it ever comes on two days in a row. The calendar repeats after 28 years.
  const days = `0 0 ${schedule.trim().split(/\s+/).slice(2).join(' ')}`
  let day = nextFire(days, 'UTC', new Date(0))
  while (day && day.getTime() < 28 * 366 * DAY) {
    const next = nextFire(days, 'UTC', day)
    if (next && next.getTime() - day.getTime() === DAY) return true
    day = next
  }
  return false
}
