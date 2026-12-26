import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import {
  isPastProgram,
  JourneySchema,
  ReportRangeSchema,
  ReportsSchema,
  RuntimeSchema,
} from '@score/contract'
import { appSpendInWindow, asRunSpend } from '../apps/ask-report.ts'
import type { ScoreDb } from '../db/index.ts'
import {
  computeReports,
  customRangeProblem,
  readReportRows,
  reportWindow,
  localTimeZone,
  type ReportRun,
  type CustomDays,
} from '../domain/reports.ts'
import { byModelOf, modelSpendInWindow } from '../domain/model-spend.ts'
import { computeTrend, trendWindow } from '../domain/reports-trend.ts'
import { computeJourney, readAgentNotes, readTaskTitles } from '../domain/journey.ts'
import { reportsToCsv } from '../domain/reports-csv.ts'
import { speedByAgent } from '../domain/run-speed.ts'
import { codingDayPrice, codingGauge } from '../domain/coding-gauge.ts'
import { createApiPriceOf } from '../domain/prices/api-price.ts'
import { finishedInHermes, finishedTasks, waitingNow } from '../domain/score-tasks/finished.ts'
import {
  mergeSpend,
  runSpendInWindow,
  type AgentSpend,
  type CountsRun,
} from '../domain/run-spend.ts'
import { profileSpendInWindow, recordSessionCosts } from '../domain/spend.ts'
import { readAgentNames } from '../domain/agents.ts'
import { HttpError } from '../errors.ts'
import { readHidden } from '../knowledge/hidden-notes.ts'
import { readAgentAccess } from '../knowledge/rights.ts'
import { isCodingRuntime, isHermesRuntime, runtimeOfAgent } from '../engines/engine-of.ts'
import type { EnginePort } from '../engines/registry.ts'
import { listCodingAgents } from '../runtimes/coding/store.ts'

type AgentNotes = ReturnType<typeof readAgentNotes>

export function registerReportRoutes(
  app: FastifyInstance,
  port: EnginePort,
  db?: ScoreDb,
  clock = Date.now,
  serverTz?: string,
): void {
  // Days are the viewer's days: the browser sends its IANA time zone (the server's is often UTC).
  const ZoneSchema = z
    .string()
    .max(64)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: zone })
        return true
      } catch {
        return false
      }
    })
  const query = z
    .object({
      range: ReportRangeSchema,
      tz: ZoneSchema.optional(),
      from: z.string().max(10).optional(),
      to: z.string().max(10).optional(),
    })
    .strict()

  const removedAgents = () =>
    (db ? db.read((sqlite) => listCodingAgents(sqlite, true)) : []).filter(
      ({ removedAt }) => removedAt !== null,
    )

  type Query = z.infer<typeof query>
  /** Custom days are only for range=custom, and then both are required. */
  function customDays(q: Query, now: number, tz?: string): CustomDays | undefined {
    if (q.range !== 'custom') {
      if (q.from !== undefined || q.to !== undefined)
        throw new HttpError(
          400,
          'bad_request',
          'The from and to dates only work with a custom range.',
        )
      return undefined
    }
    if (q.from === undefined || q.to === undefined)
      throw new HttpError(400, 'bad_request', 'A custom range needs both dates (YYYY-MM-DD).')
    const custom = { from: q.from, to: q.to }
    const problem = customRangeProblem(custom, now, tz)
    if (problem) throw new HttpError(400, 'bad_request', problem)
    return custom
  }

  async function load(q: Query) {
    const { range } = q
    const tz = q.tz ?? serverTz
    const now = clock()
    const custom = customDays(q, now, tz)
    const window = reportWindow(range, now, tz, custom)
    // Score's own projection: asking Hermes for its agents runs several CLI calls per profile (seconds).
    const agents = db ? db.read((sqlite) => readAgentNames(sqlite)) : []
    const agentIds = agents.map((agent) => agent.id)
    const facts = await port.reportFacts({ from: window.from, to: window.to, agentIds })
    if (db && port.sessionCosts) {
      // Snapshot first, so the window always holds a reading and each session's share is its delta.
      const costs = await port.sessionCosts({ sinceMs: window.from, agentIds })
      for (const [profile, sessions] of Object.entries(costs)) {
        facts.spendUsd[profile] = db.tx((sqlite) => {
          recordSessionCosts(sqlite, profile, sessions, now)
          return profileSpendInWindow(sqlite, profile, sessions, window.from, window.to)
        })
      }
    }
    // A removed coding agent leaves the numbers (its runs stay in its rooms and history). One of a past program stays in
    // them: nobody chose to take it out, Score did (RT.CC-10).
    const removed = new Set(
      removedAgents()
        .filter(({ runtime }) => !isPastProgram(runtime))
        .map(({ id }) => id),
    )
    // Hermes's own agents: their spend is their sessions', and one Hermes says nothing about is unknown, not $0.
    const runtimes = new Map(
      db ? db.read((sqlite) => agentIds.map((id) => [id, runtimeOfAgent(sqlite, id)])) : [],
    )
    const hermesIds = agentIds.filter((id) => isHermesRuntime(runtimes.get(id)))
    // One set of runs for the rows, the spend, the speed and the trend. Where a live agent took a removed coding agent's
    // id, only what the coding agent ran leaves.
    const counts: CountsRun = (id, runtime) => {
      if (!removed.has(id)) return true
      if (!runtimes.has(id)) return false
      return !isHermesRuntime(runtimes.get(id)) || !isCodingRuntime(runtime)
    }
    // Coding agents work on the person's plan: their runs are measured in tokens at API prices, never as money spent.
    const billed: CountsRun = (id, runtime) => !isCodingRuntime(runtime) && counts(id, runtime)
    const priceOf = db && createApiPriceOf(db)
    const coding =
      db && priceOf ? db.read((sqlite) => codingGauge(sqlite, window, priceOf, counts)) : null
    const countsRow = (run: ReportRun) => counts(run.agentId, run.runtime ?? '')
    const own: ReturnType<typeof readReportRows> = db
      ? db.read((sqlite) => readReportRows(sqlite, window.from, window.to))
      : { runs: [], approvals: [] }
    const ownRuns = own.runs.filter(countsRow)
    const hermesRuns = new Map<string, number>()
    for (const run of [
      ...ownRuns.filter((row) => isHermesRuntime(row.runtime)),
      ...(own.attempts ?? []),
    ]) {
      const at = Date.parse(run.startedAt)
      if (run.agentId === null || at < window.from || at > window.to) continue
      hermesRuns.set(run.agentId, (hermesRuns.get(run.agentId) ?? 0) + 1)
    }
    const ownSpend = db
      ? db.read((sqlite) => runSpendInWindow(sqlite, window.from, window.to, billed))
      : []
    const spendUsd: Record<string, AgentSpend | null> = mergeSpend(
      { ...Object.fromEntries(hermesIds.map((id) => [id, null])), ...facts.spendUsd },
      ownSpend,
      [...agentIds, ...removed],
      { hermesRuns, runtimes },
    )
    // Only its program ran, so nothing was billed.
    const paid = new Set([
      ...[...Object.keys(facts.spendUsd), ...hermesRuns.keys(), ...hermesIds],
      ...ownSpend.map(({ agentId }) => agentId),
    ])
    for (const id of coding?.runtimes.keys() ?? [])
      if (!paid.has(id) && runtimes.get(id) !== 'score') spendUsd[id] = null
    // A row names the engine of the live agent, and none for one of Hermes, whatever program ran under its id before.
    for (const id of coding?.runtimes.keys() ?? []) {
      if (!runtimes.has(id)) continue
      const live = RuntimeSchema.safeParse(runtimes.get(id)).data
      if (live && !isHermesRuntime(live)) coding!.runtimes.set(id, live)
      else coding!.runtimes.delete(id)
    }
    const seeded = (await port.reportHistoryRows?.(now, agentIds)) ?? { runs: [], approvals: [] }
    const rows = {
      runs: [...ownRuns, ...seeded.runs.filter(countsRow)],
      approvals: [...own.approvals, ...seeded.approvals],
    }
    // The 30-day trend is independent of the range: its own window of runs and its own cost readings.
    const trendTz = tz ?? localTimeZone()
    const trend = trendWindow(now, trendTz)
    const trendOwn: Pick<ReturnType<typeof readReportRows>, 'runs' | 'attempts'> = db
      ? db.read((sqlite) => readReportRows(sqlite, trend.from, trend.to))
      : { runs: [] }
    // Attempts of a known agent are runs in the trend; unattributed ones are counted in the report's own bucket.
    const trendAttempts: ReportRun[] = (trendOwn.attempts ?? []).flatMap((attempt) =>
      attempt.agentId === null
        ? []
        : [{ agentId: attempt.agentId, startedAt: attempt.startedAt, endedAt: attempt.endedAt }],
    )
    const trendSeeded: { runs: ReportRun[]; trendSpendUsd?: number[] } =
      (await port.reportHistoryRows?.(now, agentIds)) ?? { runs: [] }
    let trendCosts: Awaited<ReturnType<NonNullable<typeof port.sessionCosts>>> | undefined
    if (db && port.sessionCosts)
      trendCosts = await port.sessionCosts({ sinceMs: trend.from, agentIds })
    const trendRows = db
      ? db.tx((sqlite) => {
          for (const [profile, sessions] of Object.entries(trendCosts ?? {}))
            recordSessionCosts(sqlite, profile, sessions, now)
          return computeTrend({
            now,
            tz: trendTz,
            runs: [...trendOwn.runs, ...trendAttempts, ...trendSeeded.runs].filter(countsRow),
            ...(trendSeeded.trendSpendUsd ? { demoSpendUsd: trendSeeded.trendSpendUsd } : {}),
            ...(trendCosts ? { costs: trendCosts, agentIds: hermesIds, sqlite } : {}),
            ownSpend: (from, to) => runSpendInWindow(sqlite, from, to, billed),
            ...(priceOf
              ? { codingPrice: (from, to) => codingDayPrice(sqlite, { from, to }, priceOf, counts) }
              : {}),
            appSpend: (day) => appSpendInWindow(sqlite, { days: [day] }).map(asRunSpend),
          })
        })
      : computeTrend({
          now,
          tz: trendTz,
          runs: trendSeeded.runs,
          ...(trendSeeded.trendSpendUsd ? { demoSpendUsd: trendSeeded.trendSpendUsd } : {}),
        })
    const ownTasks = db
      ? db
          .read((sqlite) => [
            ...finishedTasks(sqlite, window, finishedInHermes(facts.tasks)),
            ...waitingNow(sqlite),
          ])
          .filter(({ assignee }) => !assignee || !removed.has(assignee) || runtimes.has(assignee))
      : []
    const computed = computeReports({
      range,
      ...(custom ? { custom } : {}),
      now,
      ...(tz ? { tz } : {}),
      agentIds,
      facts: { ...facts, tasks: [...facts.tasks, ...ownTasks], spendUsd },
      ...(coding ? { coding } : {}),
      apps: db ? db.read((sqlite) => appSpendInWindow(sqlite, window)) : [],
      ...rows,
      ...(own.attempts ? { attempts: own.attempts } : {}),
    })
    const byModel = db
      ? byModelOf(
          db.read((sqlite) => modelSpendInWindow(sqlite, window, billed)),
          computed.totals.spendUsd,
          coding?.byModel,
        )
      : undefined
    const report = ReportsSchema.parse({
      ...computed,
      ...(byModel ? { byModel } : {}),
      trend: trendRows,
      speedByAgent: db
        ? db.read((sqlite) => speedByAgent(sqlite, window.from, window.to, counts))
        : [],
    })
    return { report, agents, today: window.days.at(-1) ?? new Date(now).toISOString().slice(0, 10) }
  }

  app.get('/api/reports', async (request) => {
    return (await load(query.parse(request.query))).report
  })

  // The same aggregation as the page, so the file's columns match the By agent table.
  app.get('/api/reports/export.csv', async (request, reply) => {
    const q = query.parse(request.query)
    const { report, agents, today } = await load(q)
    const label = q.range === 'custom' ? `${q.from}_${q.to}` : `${q.range}-${today}`
    const names = Object.fromEntries(agents.map((agent) => [agent.id, agent.name]))
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="score-report-${label}.csv"`)
      .send(reportsToCsv(report, names))
  })

  // 7.4c: read-only marks per agent; days are the viewer's (same rules as range=custom).
  /** Whoever isn't paired may be an agent with a shell: it reads of no note that agents may not see. */
  const notesFor = (
    request: FastifyRequest,
    sqlite: Parameters<typeof readHidden>[0],
    notes: AgentNotes,
  ): AgentNotes => {
    if (app.pairing.isPaired(request.headers.cookie)) return notes
    if (!readAgentAccess(sqlite)) return []
    const hidden = readHidden(sqlite)
    return notes
      .filter((note) => !hidden.isHidden(note.path))
      .map((note) => ({ ...note, title: hidden.mask(note.title, note.path) }))
  }
  const journeyQuery = z
    .object({
      from: z.string().max(10),
      to: z.string().max(10),
      tz: ZoneSchema.optional(),
    })
    .strict()
  app.get('/api/reports/journey', async (request) => {
    const q = journeyQuery.parse(request.query)
    const tz = q.tz ?? serverTz
    const now = clock()
    const problem = customRangeProblem({ from: q.from, to: q.to }, now, tz)
    if (problem) throw new HttpError(400, 'bad_request', problem)
    const window = reportWindow('custom', now, tz, { from: q.from, to: q.to })
    const agentIds = db ? db.read((sqlite) => readAgentNames(sqlite)).map((agent) => agent.id) : []
    const past = removedAgents()
      .filter(({ id, runtime }) => isPastProgram(runtime) && !agentIds.includes(id))
      .map(({ id }) => id)
    const facts = await port.journeyFacts({ from: window.from, to: window.to, agentIds })
    // Both boards, each task once.
    const ownTasks = db
      ? db.read((sqlite) =>
          finishedTasks(sqlite, window, new Set(facts.tasks.map((task) => task.id))),
        )
      : []
    for (const { assignee, completedAt, id, title } of ownTasks)
      if (assignee && completedAt !== null)
        facts.tasks.push({ agentId: assignee, at: completedAt, id, title })
    const done = facts.tasks.filter((task) => task.at >= window.from && task.at <= window.to)
    const { titles, notes } = db
      ? db.read((sqlite) => ({
          titles: readTaskTitles(
            sqlite,
            done.filter((task) => task.title === undefined).map((task) => task.id),
          ),
          notes: notesFor(request, sqlite, readAgentNotes(sqlite, window.from, window.to)),
        }))
      : { titles: new Map<string, string>(), notes: [] }
    const shown = [...agentIds, ...past]
    const journey = computeJourney({
      ...{ from: q.from, to: q.to, window, agentIds: shown, facts, titles, notes },
    })
    // One of a past program is there for what it did, never as an agent that did nothing (RT.CC-10).
    const agents = journey.agents.filter(({ id, events }) => events.length || !past.includes(id))
    return JourneySchema.parse({ ...journey, agents })
  })
}
