// Decision 183: when a recipe's schedule fires next. A schedule is what Hermes' scheduler takes, so recipes and agents'
// repeating jobs read the same: a 5-field cron expression (minute hour day-of-month month day-of-week; `*`, lists,
// ranges and steps; day-of-month and day-of-week match either when both are set, as cron does) or `every <n><m|h|d>`,
// in an IANA time zone. No dependency: the expressions Score writes are small.

type Field = Set<number>
const DAY = 86_400_000

function parseField(text: string, min: number, max: number): Field | null {
  const out: Field = new Set()
  for (const part of text.split(',')) {
    const match = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part)
    if (!match) return null
    const step = match[4] ? Number(match[4]) : 1
    const from = match[1] === '*' ? min : Number(match[2])
    const to =
      match[1] === '*' ? max : match[3] !== undefined ? Number(match[3]) : match[4] ? max : from
    if (step < 1 || from < min || to > max || from > to) return null
    for (let value = from; value <= to; value += step) out.add(value)
  }
  return out
}

export type ParsedSchedule =
  | { kind: 'every'; ms: number }
  | {
      kind: 'cron'
      minutes: number[]
      hours: number[]
      days: Field
      months: Field
      weekdays: Field
      daysSet: boolean
      weekdaysSet: boolean
      /** The hour is `*` or has a step: it means "all the time", so an hour the clocks repeat counts both times. */
      everyHour: boolean
    }

export function parseSchedule(text: string): ParsedSchedule | null {
  const every = /^every (\d{1,4})([mhd])$/.exec(text.trim())
  if (every) {
    const n = Number(every[1])
    if (n < 1) return null
    return {
      kind: 'every',
      ms: n * { m: 60_000, h: 3_600_000, d: 86_400_000 }[every[2] as 'm' | 'h' | 'd'],
    }
  }
  const fields = text.trim().split(/\s+/)
  if (fields.length !== 5) return null
  const [m, h, dom, mon, dow] = fields as [string, string, string, string, string]
  const minutes = parseField(m, 0, 59)
  const hours = parseField(h, 0, 23)
  const days = parseField(dom, 1, 31)
  const months = parseField(mon, 1, 12)
  // Sunday is 0 or 7 (`1-7` is Monday to Sunday).
  const weekdays = parseField(dow, 0, 7)
  if (weekdays?.delete(7)) weekdays.add(0)
  if (!minutes || !hours || !days || !months || !weekdays) return null
  return {
    kind: 'cron',
    minutes: [...minutes].sort((a, b) => a - b),
    hours: [...hours].sort((a, b) => a - b),
    days,
    months,
    weekdays,
    daysSet: dom !== '*',
    weekdaysSet: dow !== '*',
    everyHour: /[*/]/.test(h),
  }
}

export function knowsZone(timeZone: string): boolean {
  try {
    return Boolean(new Intl.DateTimeFormat('en-US', { timeZone }))
  } catch {
    return false
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>()
/** One formatter per zone: building one is the expensive part of every offset. */
function formatter(timeZone: string): Intl.DateTimeFormat {
  let made = formatters.get(timeZone)
  if (!made) {
    made = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    formatters.set(timeZone, made)
  }
  return made
}

/** The zone's offset from UTC at a moment, in ms (positive east of UTC). */
function offsetAt(timeZone: string, utcMs: number): number {
  const parts = formatter(timeZone).formatToParts(new Date(utcMs))
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  )
  return asUtc - Math.floor(utcMs / 1000) * 1000
}

/**
 * The first moment after `after` on that local day at one of these times on the wall, by the offsets before and after a change
 * of the clocks. A time the clocks skip (spring forward) moves on to the same minutes after the jump; of one that comes twice
 * (fall back) only the first counts, or both with `everyHour`.
 */
function firstOnDay(
  timeZone: string,
  midnight: number,
  { hours, minutes, everyHour }: Extract<ParsedSchedule, { kind: 'cron' }>,
  after: number,
): number | null {
  // Wide enough for a change on this day in any zone.
  const before = offsetAt(timeZone, midnight - DAY)
  const later = offsetAt(timeZone, midnight + 2 * DAY)
  let best: number | null = null
  for (const h of hours)
    for (const mi of minutes) {
      const wall = midnight + (h * 60 + mi) * 60_000
      if (before === later) {
        if (wall - before > after) return wall - before
        continue
      }
      const readings = [wall - before, wall - later].sort((a, b) => a - b)
      // Reading a clock is the slow part, so only for a time that could be the answer.
      if (!readings.some((at) => at > after && (best === null || at < best))) continue
      const real = readings.filter((at) => at + offsetAt(timeZone, at) === wall)
      const counted = real.length === 0 ? [wall - before] : everyHour ? real : real.slice(0, 1)
      for (const at of counted) if (at > after && (best === null || at < best)) best = at
    }
  return best
}

/** Midnight of the local day, written as if the zone were UTC. */
function localMidnight(timeZone: string, utcMs: number): number {
  const local = utcMs + offsetAt(timeZone, utcMs)
  return local - (((local % DAY) + DAY) % DAY)
}

/**
 * The first fire strictly after `after`, or null when the schedule can't be read or never fires within a year.
 * `every` counts from `anchor` (the last fire, or when the schedule was set).
 */
export function nextFire(
  text: string,
  timeZone: string,
  after: Date,
  anchor: Date = after,
): Date | null {
  const schedule = parseSchedule(text)
  if (!schedule) return null
  if (schedule.kind === 'every') {
    const start = anchor.getTime()
    const steps = Math.max(1, Math.floor((after.getTime() - start) / schedule.ms) + 1)
    return new Date(start + steps * schedule.ms)
  }
  const start = localMidnight(timeZone, after.getTime())
  // Eight years: long enough for a 29 February schedule; a month check skips most days cheaply.
  for (let day = 0; day < 366 * 8; day += 1) {
    const midnight = start + day * DAY
    const date = new Date(midnight)
    if (!schedule.months.has(date.getUTCMonth() + 1)) continue
    const dayOk = schedule.days.has(date.getUTCDate())
    const weekdayOk = schedule.weekdays.has(date.getUTCDay())
    const matches =
      schedule.daysSet && schedule.weekdaysSet
        ? dayOk || weekdayOk
        : schedule.daysSet
          ? dayOk
          : schedule.weekdaysSet
            ? weekdayOk
            : true
    const at = matches ? firstOnDay(timeZone, midnight, schedule, after.getTime()) : null
    if (at !== null) return new Date(at)
  }
  return null
}
