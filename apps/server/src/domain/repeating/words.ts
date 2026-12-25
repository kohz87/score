import type { JobSource } from '@score/contract'
import { isOnce } from './due.ts'

// What an agent and its chat read about a repeating job (RT.R5-3).

/** The computer's zone, for whoever names none. */
export const hostZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const UNITS = { m: 'minute', h: 'hour', d: 'day' }

/** "every Monday at 09:00", in the job's own zone. A schedule without short words is quoted as it was written. */
export function whenItRepeats(schedule: string, timezone: string): string {
  if (isOnce(schedule)) {
    const text = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date(schedule.slice('at '.length)))
    return `once, on ${text}`
  }
  const every = /^every (\d+)([mhd])$/.exec(schedule)
  if (every) {
    const unit = UNITS[every[2] as keyof typeof UNITS]
    return Number(every[1]) === 1 ? `every ${unit}` : `every ${Number(every[1])} ${unit}s`
  }
  const own = `on the schedule “${schedule}”`
  const daily = /^(\d+)\s+(\d+)\s+(\*|\d+)\s+\*\s+(\*|1-5|[0-7])$/.exec(schedule)
  if (!daily) return own
  const [, minute, hour, day, weekday] = daily as unknown as string[]
  const time = `at ${hour!.padStart(2, '0')}:${minute!.padStart(2, '0')}`
  if (day !== '*') return weekday === '*' ? `every month on day ${Number(day)} ${time}` : own
  if (weekday === '*') return `every day ${time}`
  if (weekday === '1-5') return `every weekday ${time}`
  return `every ${WEEKDAYS[Number(weekday) % 7]} ${time}`
}

export const openingOf = (job: { prompt: string; schedule: string; timezone: string }): string =>
  `${job.prompt}\n\nThis runs by itself: ${whenItRepeats(job.schedule, job.timezone)}. Nobody may be there to answer.`

export const sourceOf = (job: {
  id: string
  title: string
  schedule: string
  timezone: string
}): JobSource => ({
  kind: 'schedule',
  app: 'Repeats',
  ref: whenItRepeats(job.schedule, job.timezone),
  title: job.title,
  link: null,
  triggerId: job.id,
  missing: [],
})
