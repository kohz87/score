import { splitTime } from './schedule-words.ts'

// A job of Score's for one time (RT.R5-8): `at <UTC time>`, picked and shown in the person's own time.

const pad = (n: number) => String(n).padStart(2, '0')
const dateText = (date: Date) =>
  `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

export type OnceForm = { date: string; time: string }

/** The day and time a line `at …` stands for; null for every other line. */
export function onceOf(schedule: string): OnceForm | null {
  if (!schedule.startsWith('at ')) return null
  const at = new Date(schedule.slice(3).trim())
  if (Number.isNaN(at.getTime())) return null
  return { date: dateText(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` }
}

/** Null when the day or time isn't one, or the clocks skip it that night. */
export function onceSchedule({ date, time }: OnceForm): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const clock = splitTime(time)
  if (!day || !clock) return null
  const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), clock[0], clock[1])
  if (dateText(at) !== date || at.getHours() !== clock[0] || at.getMinutes() !== clock[1])
    return null
  return `at ${at.toISOString()}`
}

export const tomorrow = (now: Date) =>
  dateText(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
