import {
  SUGGESTION_DAYS,
  type Brief,
  type HomeLooking,
  type SuggestedAction,
  type Suggestion,
} from '@score/contract'
import { unseen } from '../code/code-words.ts'

// What the morning brief and the suggestions say on Home (RT.U5-1, step C).

const DAY_MS = 86_400_000
const dayIn = (at: number, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'short' }).format(at)
const said = (day: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(
    Date.parse(`${day}T12:00:00Z`),
  )
export const weekday = (day: string): string => said(day, { weekday: 'long' })
export const wholeDay = (day: string): string =>
  said(day, { weekday: 'long', day: 'numeric', month: 'long' })
export const clockIn = (at: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(
    Date.parse(at),
  )

/** Said when it is read, not when it was made. */
export function greeting(now: number, timeZone: string): string {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now),
  )
  return `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}`
}

export function sinceWords({ since, day, timezone }: Brief): string {
  const from = dayIn(Date.parse(since), timezone)
  const days = Math.round((Date.parse(day) - Date.parse(from)) / DAY_MS)
  if (days <= 0) return clockIn(since, timezone)
  if (days === 1) return 'yesterday'
  return days < 7 ? weekday(from) : said(from, { day: 'numeric', month: 'long' })
}

export interface BriefBlock {
  brief: Brief | null
  suggestions: Suggestion[]
  /** Where it stands among the messages. */
  at: string
}

/** What Home shows now: a brief of an earlier day and suggestions past their time are gone, also in a window left open. */
export function blockOf(
  { today, suggestions }: Pick<HomeLooking, 'today' | 'suggestions'>,
  now: number,
): BriefBlock | null {
  const brief = today && today.day === dayIn(now, today.timezone) ? today : null
  const open = suggestions.filter(({ at }) => Date.parse(at) + SUGGESTION_DAYS * DAY_MS > now)
  const at = [...(brief ? [brief.at] : []), ...open.map((one) => one.at)].sort().at(-1)
  return at === undefined ? null : { brief, suggestions: open, at }
}

export const isEmpty = ({ waits, failed, done, today }: Brief): boolean =>
  waits.length + failed.length + done.length + today.length === 0

export const countWords = (brief: Brief | null, suggestions: number): string => {
  const waiting = brief
    ? brief.waits.reduce((sum, { over, count }) => sum + (over ? 0 : count), brief.more.waits)
    : 0
  return [
    ...(waiting ? [waiting === 1 ? '1 needs you' : `${waiting} need you`] : []),
    ...(suggestions ? [suggestions === 1 ? '1 suggestion' : `${suggestions} suggestions`] : []),
  ].join(' · ')
}

/** What the button does, said by the button. */
export function pressWords(action: SuggestedAction, nameOf: (agentId: string) => string): string {
  if (action.do === 'give') return `Give to ${nameOf(action.agentId)}`
  if (action.do === 'task') return 'Make this task'
  if (action.do === 'note') return 'Write this note'
  return `Send to ${unseen(action.roomName)}`
}

export function doneWords(action: SuggestedAction, nameOf: (agentId: string) => string): string {
  if (action.do === 'give') return `Given to ${nameOf(action.agentId)}.`
  if (action.do === 'task') return 'The task is made.'
  if (action.do === 'note') return 'The note is written.'
  return `Sent to ${unseen(action.roomName)}.`
}

/** All that a press would use, nothing left out: signs that can't be seen are written out. */
export function wholeOf(
  action: SuggestedAction,
  nameOf: (agentId: string) => string,
): [string, string][] {
  const lines: [string, string][] =
    action.do === 'give'
      ? [
          ['For', nameOf(action.agentId)],
          ['Title', action.title],
        ]
      : action.do === 'task'
        ? [['Title', action.title]]
        : action.do === 'note'
          ? [['Note', action.path]]
          : [['Chat', action.roomName]]
  return [...lines, ['Text', action.text] as [string, string]].map(([label, text]) => [
    label,
    text.trim() ? unseen(text) : 'Only the title. There is no more text.',
  ])
}
