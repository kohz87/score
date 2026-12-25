import {
  MOST_DAYS_AHEAD,
  type TaskGaveOut,
  type TaskStart,
  type TaskSummary,
} from '@score/contract'
import { onceOf, tomorrow, type OnceForm } from '../repeating/once.ts'

// When a task starts (decision 229), in words and in the person's own time. Pure: the time now goes in.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number) => String(n).padStart(2, '0')
/** Days between two dates on the calendar; a day of 23 or 25 hours is one too. */
const daysTo = (at: Date, now: Date) =>
  (Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) -
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) /
  86_400_000

/** "Today 17:00", "Tomorrow 9:00", "Monday 9:00", "5 Jan 9:00", "5 Jan 2028, 9:00". */
export function startTimeWords(iso: string, now: Date): string {
  const at = new Date(iso)
  const clock = `${at.getHours()}:${pad(at.getMinutes())}`
  const days = daysTo(at, now)
  if (days === 0) return `Today ${clock}`
  if (days === 1) return `Tomorrow ${clock}`
  if (days === -1) return `Yesterday ${clock}`
  if (days > 1 && days < 7) return `${DAYS[at.getDay()]} ${clock}`
  const date = `${at.getDate()} ${MONTHS[at.getMonth()]}`
  // The next months need no year; anything else could be read as this year's.
  return days > 0 && days < 200 ? `${date} ${clock}` : `${date} ${at.getFullYear()}, ${clock}`
}
export const inSentence = (words: string) => words.replace(/^(Today|Tomorrow|Yesterday)/, (word) => word.toLowerCase()) // prettier-ignore

/** "T-12", "T-12 and T-14", "T-12, T-14 and 3 more". */
export function keyList(keys: readonly string[]): string {
  if (keys.length < 3) return keys.join(' and ')
  return `${keys.slice(0, 2).join(', ')} and ${keys.length - 2} more`
}

type Waits = Pick<TaskStart, 'at' | 'rule'> & { after: readonly { key: string }[] }

/** What still holds it, in one sentence; null: nothing does. */
export function waitSentence({ at, after, rule }: Waits, now: Date): string | null {
  const time = at === null ? null : startTimeWords(at, now)
  if (!after.length) return time
  const tasks = `After ${keyList(after.map(({ key }) => key))}${rule === 'ended' ? (after.length === 1 ? ' ends' : ' end') : ''}` // prettier-ignore
  return time === null ? tasks : `${tasks}, not before ${inSentence(time)}`
}

/** Score starts it by itself once nothing holds it. */
export const waitsByItself = ({ start }: Pick<TaskSummary, 'start'>): boolean =>
  Boolean(start?.wanted && (start.at !== null || start.after.length))
export const waitsForAnything = ({ start }: Pick<TaskSummary, 'start'>): boolean =>
  Boolean(start && (start.at !== null || start.after.length))

/** Beside the agent's name on the card; null: the card says it as it did before. */
export function cardStart(
  { start, hermesStatus }: Pick<TaskSummary, 'start' | 'hermesStatus'>,
  now: Date,
): string | null {
  // prettier-ignore
  if (!start || !['todo', 'ready', 'scheduled'].includes(hermesStatus)) return null
  const words = waitSentence(start, now)
  if (hermesStatus === 'scheduled') return words ? `Paused. ${words}` : 'Paused'
  if (!start.wanted) return words ? `You start it. ${words}` : 'You start it'
  return words
}

/** The buttons of work that asks for the person's Start: with a time still to come they choose between that and now. */
export function startButtons(
  { start }: Pick<TaskSummary, 'start'>,
  now: Date,
): { action: 'start' | 'start_now'; label: string }[] {
  const to = start?.at && start.at > now.toISOString() ? start.at : null
  if (!start || (to === null && !start.after.length)) return [{ action: 'start', label: 'Start' }]
  const label = to && !start.after.length ? `Start ${inSentence(startTimeWords(to, now))}` : 'Start'
  return [
    { action: 'start', label },
    { action: 'start_now', label: 'Start now' },
  ]
}

function holds({ key, at, after, asks, paused }: TaskGaveOut, now: Date): string {
  if (asks) return `${key}, which needs you`
  if (paused) return `${key}, which is paused`
  const time = at && at > now.toISOString() ? inSentence(startTimeWords(at, now)) : null
  if (after.length)
    return `${key}, which starts after ${keyList(after)}${time ? `, not before ${time}` : ''}`
  return time ? `${key}, which starts ${time}` : key
}
/** What a task waits for that it gave out: "Waits for T-12, which starts tomorrow 9:00." Null: it waits for none. */
export function gaveOutWords({ gaveOut }: Pick<TaskSummary, 'gaveOut'>, now: Date): string | null {
  if (!gaveOut?.length) return null
  const more = gaveOut.length - 2
  const named = gaveOut.slice(0, 2).map((work) => holds(work, now))
  return `Waits for ${named.join(', and for ')}${more > 0 ? `, and ${more} more` : ''}.`
}

/** Its time passed while Score couldn't start it: in the person's own time, wherever it was set. */
export const lateWords = ({ start }: Pick<TaskSummary, 'start'>, now: Date): string | null =>
  start?.late
    ? `It was due ${inSentence(startTimeWords(start.late, now))}. Score couldn’t start it then. Start now?`
    : null

/** A task it waits for that doesn't go on by itself: which one, and what the person can do. */
export function heldUp(start: TaskStart | undefined): { id: string; text: string } | null {
  const of = (state: string) => start?.after.find((other) => other.state === state)
  const stuck = of('stuck')
  if (stuck) return { id: stuck.id, text: `${stuck.key} needs you before this can start.` }
  const look = of('look')
  if (look) return { id: look.id, text: `${look.key} waits for you to look at it first.` }
  const idle = of('idle')
  return idle ? { id: idle.id, text: `Nobody has started ${idle.key} yet.` } : null
}

/** The next one due comes first, then the others as they stood. */
export const nextDueFirst = (tasks: readonly TaskSummary[]): TaskSummary[] => {
  const due = (task: TaskSummary) => (task.start?.wanted && task.start.at) || null
  return [
    ...tasks.filter(due).sort((a, b) => due(a)!.localeCompare(due(b)!)),
    ...tasks.filter((task) => !due(task)),
  ]
}

const dayAfter = (now: Date, days: number) =>
  tomorrow(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days - 1))

/** The short cuts that make sense at this hour of this day. */
export function shortCuts(now: Date): { label: string; form: OnceForm }[] {
  // Up to the next whole minute, so that it is an hour and not a bit less.
  const hour = new Date(Math.ceil((now.getTime() + 3_600_000) / 60_000) * 60_000)
  const toMonday = (8 - now.getDay()) % 7 || 7
  return [
    { label: 'In 1 hour', form: onceOf(`at ${hour.toISOString()}`)! },
    ...(now.getHours() < 18
      ? [{ label: 'This evening', form: { date: dayAfter(now, 0), time: '18:00' } }]
      : []),
    { label: 'Tomorrow 9:00', form: { date: dayAfter(now, 1), time: '09:00' } },
    ...(toMonday > 1
      ? [{ label: 'Monday 9:00', form: { date: dayAfter(now, toMonday), time: '09:00' } }]
      : []),
  ]
}
export const lastDay = (now: Date) => dayAfter(now, MOST_DAYS_AHEAD - 1)
