import { AppReportQuerySchema, AppReportSchema, type AppReport } from '@score/contract'
import { readAgent } from '../../domain/agents.ts'
import { nameOf } from '../../domain/plain-names.ts'
import { runTokensInWindow } from '../../domain/run-tokens.ts'
import { todayKey } from '../../domain/reports-time.ts'
import { isCodingId } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { asked, type Part } from './context.ts'
import { isTimezone } from './quiet.ts'
import { agentSpendOf, barsOfDays, barsOfToday, billedOf, rangeFrom, wrongSince } from './report-view.ts' // prettier-ignore

/** As the page draws an agent that is gone. */
const GONE = { color: '#9AA0AB', shape: 'circle-dot' }

export const reportRoutes: Part = (app, deps) => {
  const { db, clock } = deps
  app.get('/reports', async (request) => {
    const { range, tz } = asked(AppReportQuerySchema, request.query)
    if (!isTimezone(tz)) throw new HttpError(400, 'bad_request', 'Score doesn’t know this time zone.') // prettier-ignore
    const now = clock()
    const today = todayKey(now, tz)
    const from = rangeFrom(range, today)
    const { report, window, billed } = await deps.report(
      range === '4w' ? { range: 'custom', from, to: today, tz } : { range, tz },
    )
    return db.read((sqlite): AppReport => {
      const coding = new Set(report.codingAgents?.rows.map(({ agentId }) => agentId))
      const agents = report.byAgent
        .map((row) => {
          const style = readAgent(sqlite, row.agentId)?.style ?? GONE
          return {
            ...{ id: row.agentId, name: nameOf(sqlite, row.agentId), finished: row.finished },
            ...{ color: style.color, shape: style.shape, runs: row.runs },
            spend: agentSpendOf(row, coding.has(row.agentId) || isCodingId(sqlite, row.agentId)),
          }
        })
        .filter(({ finished, runs, spend }) => finished + runs > 0 || (spend?.usd ?? 0) > 0 || (spend?.unknownRuns ?? 0) > 0) // prettier-ignore
        .sort((a, b) => (b.spend?.usd ?? -1) - (a.spend?.usd ?? -1) || b.finished - a.finished || (a.id < b.id ? -1 : 1)) // prettier-ignore
      const { codingAgents: gauge } = report
      const runsOf = (of: 'noTokenRuns' | 'openRuns') =>
        gauge?.rows.reduce((sum, row) => sum + (row[of] ?? 0), 0) ?? 0
      return AppReportSchema.parse({
        ...{ range, timezone: tz, at: new Date(now).toISOString(), billed: billedOf(report) },
        tokens: runTokensInWindow(sqlite, window, billed),
        bars:
          range === 'today'
            ? barsOfToday(sqlite, { from: window.from, now: window.to, usd: report.totals.spendUsd }, billed) // prettier-ignore
            : barsOfDays(report.trend, range),
        coding: gauge
          ? {
              ...{ usd: gauge.usd, atMost: gauge.atMost ?? false },
              noPriceRuns: gauge.noPrice?.reduce((sum, { runs }) => sum + runs, 0) ?? 0,
              notCounted: runsOf('noTokenRuns') + runsOf('openRuns'),
            }
          : null,
        agents: agents.slice(0, 200),
        wrong: wrongSince(sqlite, from, tz),
      })
    })
  })
}
