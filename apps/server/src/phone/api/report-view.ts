import type { AppReport, AppReportRange, AppSpend, Reports } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { failures } from '../../domain/looking/failures.ts'
import { startOfDay } from '../../domain/reports-time.ts'
import { runSpendInWindow, type CountsRun } from '../../domain/run-spend.ts'
import { readProjectedTask } from '../../domain/tasks.ts'
import { isHermesRuntime } from '../../engines/engine-of.ts'
import { redact } from '../../redact.ts'
import { shownChat } from './shown-chats.ts'
import { withoutPlaces } from './without-places.ts'

// How a phone sees Reports (decision 235). Every amount is one that the page's function counted; here they are only put together in
// other widths, and what isn't known stays unknown.

type Bar = AppReport['bars'][number]
type AgentRow = Reports['byAgent'][number]
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const HOUR = 60 * 60_000
/** The reports keep six decimals. */
const CENTS = 1e-6

/** Hermes says only that something isn't known, never of how many runs. */
const isCounted = (row: AgentRow) => !row.spendUnknownRuns || (row.runtime !== undefined && !isHermesRuntime(row.runtime)) // prettier-ignore

export const billedOf = ({ totals, byAgent, byApp }: Reports): AppSpend => ({
  ...{ usd: totals.spendUsd, estimated: totals.spendEstimated ?? false },
  ...{ unknownRuns: totals.spendUnknownRuns ?? 0, openRuns: totals.spendOpenRuns ?? 0 },
  // What apps asked are questions, not runs.
  counted: byAgent.every(isCounted) && !byApp?.some((app) => app.spendUnknownQuestions),
})
/** Null: only a program on the person's own plan ran, so nothing was billed (`onlyCoding` on the page). */
export function agentSpendOf(row: AgentRow, coding: boolean): AppSpend | null {
  if (coding && !row.spendUsd && !row.spendUnknownRuns && !row.spendOpenRuns) return null
  return {
    ...{ usd: row.spendUsd, estimated: row.spendBasis === 'estimated' },
    ...{ unknownRuns: row.spendUnknownRuns ?? 0, openRuns: row.spendOpenRuns ?? 0 },
    counted: isCounted(row),
  }
}

const dayOf = (date: string): Date => new Date(`${date}T00:00:00Z`)
/** Days of the report's own trend put together: 7 of one, or 4 of a week each. */
export function barsOfDays(trend: Reports['trend'], range: '7d' | '4w'): Bar[] {
  const each = range === '7d' ? 1 : 7
  const days = trend.slice(range === '7d' ? -7 : -28)
  return Array.from({ length: Math.ceil(days.length / each) }, (_, n) => {
    const part = days.slice(n * each, (n + 1) * each)
    const known = part.flatMap(({ spendUsd }) => (spendUsd === null ? [] : [spendUsd]))
    const first = dayOf(part[0]!.date)
    return {
      label:
        each === 1
          ? WEEKDAYS[first.getUTCDay()]!
          : `${first.getUTCDate()} ${MONTHS[first.getUTCMonth()]}`,
      usd: known.length ? known.reduce((sum, usd) => sum + usd, 0) : null,
      // A day without a run has nothing to leave out, whether its spend was read or not.
      some: part.some((day) => day.spendUnknownRuns || day.spendOpenRuns || (day.spendUsd === null && day.runs > 0)), // prettier-ignore
    }
  })
}
/**
 * Today in pieces of four hours up to now, or nothing: a session of Hermes and a question of an app have a day and no hour, so the
 * pieces are shown only when they are all of the day's figure.
 */
export function barsOfToday(
  sqlite: DatabaseSync,
  { from, now, usd }: { from: number; now: number; usd: number | null },
  billed: CountsRun,
): Bar[] {
  if (usd === null) return []
  const bars: Bar[] = []
  for (let n = 0; n < 6 && from + n * 4 * HOUR <= now; n++) {
    const start = from + n * 4 * HOUR
    const spent = runSpendInWindow(sqlite, start, Math.min(now, start + 4 * HOUR - 1), billed)
    const known = spent.reduce((sum, { knownUsd }) => sum + knownUsd, 0)
    const some = spent.some(({ unknownRuns, openRuns }) => unknownRuns + openRuns > 0)
    bars.push({ label: `${n * 4}–${n * 4 + 4}`, usd: some && known === 0 ? null : known, some })
  }
  const all = bars.reduce((sum, bar) => sum + (bar.usd ?? 0), 0)
  return Math.abs(all - usd) <= CENTS ? bars : []
}
export const rangeFrom = (range: AppReportRange, today: string): string =>
  new Date(dayOf(today).getTime() - { today: 0, '7d': 6, '4w': 27 }[range] * 24 * HOUR)
    .toISOString()
    .slice(0, 10)

const MOST_WRONG = 10
const LINE = 200
/** More of it nobody reads, and looking for places in it takes time. */
const READ = 2000
/** One line of it, without what Score must not tell and without the places of the computer. */
export const lineFrom = (text: string): string => {
  const all = redact(text.trim().split(/\r?\n/)[0]!).replace(/[\r\n]+/g, ' ')
  // The last word of what was cut may be half a path, which nobody would know as one.
  const read = all.length > READ ? `${all.slice(0, READ).replace(/\S+$/, '')}…` : all
  const line = withoutPlaces(read).trim()
  return [...line].length > LINE ? `${[...line].slice(0, LINE - 1).join('')}…` : line
}
export function wrongSince(sqlite: DatabaseSync, day: string, tz: string): AppReport['wrong'] {
  // One that failed at the very start of the day is of that day.
  const since = new Date(startOfDay(day, tz) - 1).toISOString()
  const all = failures(sqlite, since).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return {
    items: all
      .slice(0, MOST_WRONG)
      .map(({ id, kind, title, why, at, agentId, count, roomId, jobId }) => {
        const taskId = kind === 'task' && readProjectedTask(sqlite, id) ? id : null
        const chatId = kind === 'task' ? null : shownChat(sqlite, roomId)
        return {
          ...{
            id,
            title: lineFrom(title),
            why: why?.trim() ? lineFrom(why) : null,
            at,
            agentId,
            count,
          },
          ...{ taskId, chatId, topicId: chatId === null ? null : jobId },
        }
      }),
    more: Math.max(0, all.length - MOST_WRONG),
  }
}
