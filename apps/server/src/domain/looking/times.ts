import { BRIEF_UNTIL, type BriefSettings, type LookingSettings } from '@score/contract'
import { dueJobs, nextTime } from '../repeating/due.ts'
import { dayKey, startOfDay } from '../reports-time.ts'
import { nextFire } from '../schedule-next.ts'

// When it looks around and when the brief comes. Pure. The schedule is one that repeating jobs have too, so the hours the
// clocks skip or repeat, a time off and a time that is too late are treated the same.

type Hours = Pick<LookingSettings, 'everyHours' | 'from' | 'to' | 'timezone'>

/** `0 8,9,…,20 * * *`: from the first time on, as long as it is not past the last. */
export function scheduleOf({ everyHours, from, to }: Hours): string {
  const [hour, minute] = from.split(':').map(Number) as [number, number]
  const hours: number[] = []
  for (let at = hour; at < 24; at += everyHours)
    if (`${String(at).padStart(2, '0')}:${from.slice(3)}` <= to) hours.push(at)
  return `${minute} ${hours.join(',')} * * *`
}

export function nextLook(hours: Hours, after: Date): string {
  const next = nextFire(scheduleOf(hours), hours.timezone, after)
  if (!next) throw new Error('A day always has a next hour')
  return next.toISOString()
}

/**
 * What is to be done now for a next time that was stored. `next`: what to store instead. A time that came long ago was missed
 * and isn't made up for; one that lies further ahead than the next one was set by a clock that was wrong.
 */
export function lookNow(
  hours: Hours,
  nextLookAt: string,
  now: string,
): { start: boolean; next: string | null } {
  const next = nextLook(hours, new Date(now))
  const row = {
    ...{ id: 'look', schedule: scheduleOf(hours), timezone: hours.timezone },
    ...{ anchor_at: now, next_run_at: nextLookAt },
  }
  const [due] = dueJobs([row], now)
  if (due) return { start: !due.late, next }
  return { start: false, next: next < nextLookAt ? next : null }
}

/**
 * The day whose brief is due now, or null. Nothing is counted: a restart, or a computer that slept, finds the same answer, and
 * whether that day had its brief is in the table of briefs.
 */
export function briefDay(
  { at, days, timezone }: Pick<BriefSettings, 'at' | 'days' | 'timezone'>,
  since: string,
  now: string,
): string | null {
  const day = dayKey(Date.parse(now), timezone)
  const before = new Date(startOfDay(day, timezone) - 1)
  const timeOf = (time: string) => {
    const [hour, minute] = time.split(':').map(Number) as [number, number]
    const schedule = `${minute} ${hour} * * ${days === 'weekdays' ? '1-5' : '*'}`
    return nextTime({ schedule, timezone, anchor_at: now }, before)
  }
  const due = timeOf(at)
  const until = timeOf(BRIEF_UNTIL)
  if (!due || !until || dayKey(due.getTime(), timezone) !== day) return null
  const time = Date.parse(now)
  return due.getTime() <= time && time < until.getTime() && due.getTime() >= Date.parse(since)
    ? day
    : null
}
