import type { AgentSummary, Reports } from '@score/contract'
import { apiPriceText, type Money } from './bold-usage-coding.ts'
import type { DayBar } from './BoldUsageDayBars.tsx'
import { runtimeLabel } from '../components/runtime-label.ts'
import { reportRanges, viewerToday } from '../routes/reports/reports-queries.ts'

export type Range = Exclude<Reports['range'], 'custom'>
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const DEFAULT_RANGE: Range = '7d'
const rangeIds = new Set<Range>(reportRanges.map(({ id }) => id))
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** The validator-passing chart tones from docs/design/bold/README.md. Other agent colours stay as chosen. */
const CHART_TONES: Record<string, string> = {
  '#6B4EFF': '#7A61FF',
  '#19C39A': '#14A985',
  '#FFB61E': '#C08A10',
  '#FF6B8A': '#E85A7A',
}

export function chartTone(agent: AgentSummary): string {
  return CHART_TONES[agent.style.color.toUpperCase()] ?? agent.style.color
}

export function agentFor(agents: AgentSummary[], id: string): AgentSummary {
  return (
    agents.find((agent) => agent.id === id) ?? {
      id,
      name: id,
      role: '',
      style: { color: '#9aa0ab', shape: 'circle-dot' },
      status: 'idle',
      activity: null,
      model: { id: '', label: '' },
      served: false,
    }
  )
}

export function rangeFrom(params: URLSearchParams): Range {
  const value = params.get('range')
  return value && rangeIds.has(value as Range) ? (value as Range) : DEFAULT_RANGE
}

function shortDay(day: string, withYear: boolean): string {
  const [y, m, d] = day.split('-').map(Number)
  return `${d} ${MONTHS[(m ?? 1) - 1]}${withYear ? ` ${y}` : ''}`
}

/** "3 Oct – 9 Oct", with the year when the range is not in the current one. */
export function customLabel(from: string, to: string): string {
  const year = viewerToday().slice(0, 4)
  const withYear = from.slice(0, 4) !== year || to.slice(0, 4) !== year
  return `${shortDay(from, withYear)} – ${shortDay(to, withYear)}`
}

export function dayLabel(date: string, days: number, index: number): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return date
  if (days <= 7) return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? date
  // A month of daily bars cannot fit 30 labels at phone width; label every fifth day like the classic chart.
  const step = Math.ceil(days / 7)
  return index % step === 0 ? `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : ''
}

export function dayTitle(date: string): string {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  if (!y || !m || !d) return date
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()] ?? date} ${date}`
}

type SpendRow = Reports['byAgent'][number]

/** What the spend of these rows leaves out, in words; empty when nothing is missing. */
export function spendGap(rows: readonly SpendRow[], apps: Reports['byApp'] = []): string {
  const unknown = rows.reduce((total, row) => total + (row.spendUnknownRuns ?? 0), 0)
  const open = rows.reduce((total, row) => total + (row.spendOpenRuns ?? 0), 0)
  // Hermes says only that something is unknown, never how many runs, so its count is no number to show.
  const uncounted = rows.some((row) => row.spendUnknownRuns && runtimeLabel(row.runtime) === null)
  return [missing(unknown, open, uncounted), appGap(apps)].filter(Boolean).join(' · ')
}

/** The same for what apps asked a model. */
function appGap(apps: NonNullable<Reports['byApp']>): string {
  const count = (of: 'spendUnknownQuestions' | 'spendOpenQuestions') =>
    apps.reduce((total, app) => total + (app[of] ?? 0), 0)
  const [unknown, open] = [count('spendUnknownQuestions'), count('spendOpenQuestions')]
  return [
    unknown && `${unknown} ${unknown === 1 ? 'question' : 'questions'} of apps not known`,
    open && `${open} still being answered`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** An app's spend, never without what it leaves out. */
export function appSpendText(
  app: NonNullable<Reports['byApp']>[number],
  money: (usd: number | null) => string,
): string {
  const amount = app.spendUsd === null ? '' : money(app.spendUsd)
  return [amount, appGap([app])].filter(Boolean).join(' · ')
}

const missing = (unknown: number, open: number, uncounted = false): string =>
  [
    unknown === 0
      ? ''
      : uncounted
        ? 'some runs not known'
        : `${unknown} ${unknown === 1 ? 'run' : 'runs'} not known`,
    open === 0 ? '' : `${open} still running`,
  ]
    .filter(Boolean)
    .join(' · ')

/** Nothing was billed for it: only its program ran, on the person's plan. */
export const onlyCoding = (row: SpendRow): boolean =>
  (row.spendUsd === null || row.spendUsd === 0) && !row.spendUnknownRuns && !row.spendOpenRuns

/** An agent's spend with what it leaves out beside it: a partial amount never stands alone. */
export function spendText(row: SpendRow, money: (usd: number | null) => string): string {
  const gap = spendGap([row])
  if (row.spendUsd === null)
    return gap || (row.spendBasis === 'unknown' ? 'unknown' : money(row.spendUsd))
  const amount = `${money(row.spendUsd)}${row.spendBasis === 'estimated' ? ' estimated' : ''}`
  return gap ? `${amount} · ${gap}` : amount
}

/**
 * Spend by day for the days of the range. The trend covers the last 30 days only, so a day it does not have is said to be
 * unknown. `note` is what stands beside a day's amount wherever there is room for it, and `partial` says in words what the
 * bars leave out.
 */
export function spendDays(
  report: Reports,
  money: Money,
): { days: (DayBar & { note: string })[]; partial: string } {
  const trend = new Map(report.trend.map((day) => [day.date.slice(0, 10), day]))
  const days = report.byDay.map(({ date }) => {
    const day = trend.get(date.slice(0, 10))
    // Hermes's part counts as one run when it is unknown, so the number isn't one to show here.
    const gap = missing(day?.spendUnknownRuns ?? 0, day?.spendOpenRuns ?? 0, true)
    const value = day?.spendUsd ?? null
    const used = day?.codingUsd
    const coding =
      used === undefined
        ? {}
        : {
            coding: {
              value: used,
              text: apiPriceText({ usd: used, atMost: day?.codingAtMost }, money),
            },
          }
    if (value === null) {
      const text = gap || (day?.runs === 0 ? 'no runs' : 'not known')
      return { date, value, text, note: '', ...coding }
    }
    const note = `${day?.spendEstimated ? ' estimated' : ''}${gap && ` · ${gap}`}`
    return { date, value, text: money(value), note, ...coding }
  })
  const shown = report.byDay.map(({ date }) => trend.get(date.slice(0, 10)))
  const partial = [
    shown.some((day) => day?.spendUnknownRuns || day?.spendOpenRuns)
      ? 'Runs without a known cost are left out of the bars.'
      : '',
    shown.includes(undefined) ? 'Score keeps the days for 30 days.' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return { days, partial }
}
