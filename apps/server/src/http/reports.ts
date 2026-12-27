import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isPastProgram, JourneySchema } from '@score/contract'
import type { ScoreDb } from '../db/index.ts'
import { customRangeProblem, reportWindow } from '../domain/reports.ts'
import { computeJourney, readAgentNotes, readTaskTitles } from '../domain/journey.ts'
import { reportsToCsv } from '../domain/reports-csv.ts'
import { finishedTasks } from '../domain/score-tasks/finished.ts'
import { readAgentNames } from '../domain/agents.ts'
import { HttpError } from '../errors.ts'
import { readHidden } from '../knowledge/hidden-notes.ts'
import { readAgentAccess } from '../knowledge/rights.ts'
import type { EnginePort } from '../engines/registry.ts'
import {
  createReportLoader,
  ReportQuerySchema,
  ZoneSchema,
  type ReportLoader,
} from './report-loader.ts'

type AgentNotes = ReturnType<typeof readAgentNotes>

/** Answers the function that counts, for whoever else shows these figures. */
export function registerReportRoutes(
  app: FastifyInstance,
  port: EnginePort,
  db?: ScoreDb,
  clock = Date.now,
  serverTz?: string,
): ReportLoader['load'] {
  const { load, removedAgents } = createReportLoader({ port, db, clock, serverTz })

  app.get('/api/reports', async (request) => {
    return (await load(ReportQuerySchema.parse(request.query))).report
  })

  // The same aggregation as the page, so the file's columns match the By agent table.
  app.get('/api/reports/export.csv', async (request, reply) => {
    const q = ReportQuerySchema.parse(request.query)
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
  return load
}
