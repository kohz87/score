import { BriefSchema, nothingWords, type Brief, type BriefLine } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { redact } from '../../redact.ts'
import { nameOf } from '../plain-names.ts'
import { dayKey } from '../reports-time.ts'
import { idsOf, waits, type BriefFacts } from './facts.ts'
import type { BriefPhone } from './phone.ts'
import type { Looking } from './settings.ts'
import { openSuggestions } from './suggestions.ts'
import { briefDay } from './times.ts'

// The morning brief (RT.U5-1, step C): made once a day of what Score knows, and whole from its first moment. A model may add
// an opening afterwards. The only SQL that writes `home_briefs`.

const DAY_MS = 86_400_000
const FactsSchema = BriefSchema.omit({ day: true, at: true, timezone: true, opening: true })
const RowSchema = z.object({
  day: z.string(),
  at: z.string(),
  timezone: z.string(),
  facts: z.string().transform((text) => FactsSchema.parse(JSON.parse(text))),
  opening: z.string().nullable(),
})

/** The day that has to get its brief now. Null: none is due, or it has one. */
export function dayDue(
  sqlite: DatabaseSync,
  { brief, briefSince }: Looking,
  now: string,
): string | null {
  if (!brief.on || briefSince === null) return null
  // From a clock that was ahead. Its own day gets one when it comes.
  sqlite.prepare('DELETE FROM home_briefs WHERE day > ?').run(dayKey(Date.parse(now), brief.timezone)) // prettier-ignore
  const day = briefDay(brief, briefSince, now)
  return day !== null && !sqlite.prepare('SELECT 1 FROM home_briefs WHERE day = ?').get(day)
    ? day
    : null
}

/** What was finished or failed counts from the last brief on, or for a day. */
export function sinceLast(sqlite: DatabaseSync, now: string): string {
  const last = sqlite.prepare('SELECT MAX(at) AS at FROM home_briefs WHERE at <= ?').get(now)?.['at'] // prettier-ignore
  return typeof last === 'string' ? last : new Date(Date.parse(now) - DAY_MS).toISOString()
}

/** False: the day has its brief. In one write with the message for Telegram, so both are there or neither. */
export function storeBrief(
  sqlite: DatabaseSync,
  { agentId, brief }: Looking,
  day: string,
  facts: BriefFacts,
  phone: BriefPhone,
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO home_briefs (agent_id, day, at, timezone, facts) VALUES (?, ?, ?, ?, ?) ON CONFLICT (day) DO NOTHING`,
    )
    .run(agentId, day, now, brief.timezone, JSON.stringify(facts))
  if (Number(changes) !== 1) return false
  if (brief.telegram && phone.linked(sqlite)) {
    const suggestions = openSuggestions(sqlite, agentId, now).length
    const text = briefText({ ...facts, day }, { from: nameOf(sqlite, agentId), suggestions })
    // The time is in its name: a day that came twice, by a clock set back, is told as the brief on Home is.
    phone.send(sqlite, `brief:${day}:${now}`, text, now)
  }
  return true
}

export const setOpening = (sqlite: DatabaseSync, agentId: string, day: string, text: string) =>
  void sqlite
    .prepare(
      'UPDATE home_briefs SET opening = ? WHERE day = ? AND agent_id = ? AND opening IS NULL',
    )
    .run(text, day, agentId)

/** Today's brief as it is now: a line that waited and waits no longer says so. */
export function briefToday(
  sqlite: DatabaseSync,
  { agentId, brief }: Looking,
  now: string,
): Brief | null {
  const row = sqlite
    .prepare('SELECT day, at, timezone, facts, opening FROM home_briefs WHERE day = ? AND agent_id = ?')
    .get(dayKey(Date.parse(now), brief.timezone), agentId) // prettier-ignore
  if (row === undefined) return null
  const { facts, ...rest } = RowSchema.parse(row)
  const still = new Map(waits(sqlite).map(({ id, link }) => [id, link]))
  return {
    ...{ ...rest, ...facts },
    waits: facts.waits.map((line) => {
      const left = idsOf(line).filter((id) => still.has(id))
      // Of several with one name the last opens itself.
      const link = left.length === 1 ? still.get(left[0]!)! : line.link
      return { ...line, link, over: left.length === 0, count: left.length || line.count }
    }),
  }
}

const dayName = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(`${day}T00:00:00Z`)) // prettier-ignore

/** A phone gets the first of each list. */
const TOLD = 8
/** Plain text for a phone. Nothing in it can be pressed. */
export function briefText(
  facts: BriefFacts & { day: string },
  { from, suggestions }: { from: string; suggestions: number },
): string {
  const { waits, failed, done, today, more, missing, unread } = facts
  const list = <T>(
    head: string,
    all: readonly T[],
    said: (one: T) => string,
    size: (one: T) => number,
    left: number,
  ) => {
    const out = all.slice(TOLD).reduce((sum, one) => sum + size(one), left)
    return all.length
      ? [head, ...all.slice(0, TOLD).map((one) => `• ${said(one)}`), ...(out ? [`and ${out} more`] : [])].join('\n') // prettier-ignore
      : ''
  }
  const line = ({ text, count }: BriefLine) => (count > 1 ? `${text} (${count} times)` : text)
  const count = (one: BriefLine) => one.count
  const parts = [
    list('Waits for you', waits, line, count, more.waits),
    list('Went wrong', failed, line, count, more.failed),
    list('Today', today, ({ time, text }) => (time === null ? text : `${time} ${text}`), () => 1, more.today),
    list('Done', done, line, count, more.done),
  ].filter(Boolean) // prettier-ignore
  const nothing = parts.length ? null : nothingWords(unread)
  return redact(
    [
      `Your brief for ${dayName(facts.day)}, from ${from}`,
      ...parts,
      ...(nothing ? [nothing] : []),
      ...(missing.length ? [missing.join(' ')] : []),
      suggestions
        ? `${suggestions === 1 ? 'A suggestion waits' : `${suggestions} suggestions wait`} on Home. Open Score to read ${suggestions === 1 ? 'it' : 'them'} and to answer.`
        : 'Open Score to answer.',
    ].join('\n\n'),
  )
}
