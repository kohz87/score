import { randomUUID } from 'node:crypto'
import {
  ChatOpenedSchema,
  ChatWorkResponseSchema,
  HomeWorkResponseSchema,
  type WorkAgent,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { defaultJobId } from '../domain/job-sessions.ts'
import { chatWork } from '../domain/work-status/chat.ts'
import { homeWork } from '../domain/work-status/home.ts'
import { chatOpened } from '../domain/work-status/lists.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { ownScreen } from '../engines/own-screens.ts'
import { headSeq, snapshot } from '../hub/snapshot.ts'
import type { CodingRuntime } from '../runtimes/coding/service.ts'
import { sharedReading } from './shared-reading.ts'

const QuerySchema = ChatOpenedSchema.extend({
  /** Whole lists, and the earlier rounds of the goal. */
  all: z.literal('1').optional(),
})

function chatOf(sqlite: DatabaseSync, { roomId, jobId }: z.infer<typeof ChatOpenedSchema>): string {
  const job = jobId ?? defaultJobId(sqlite, roomId)
  const here = sqlite.prepare(
    'SELECT 1 FROM jobs WHERE id = ? AND room_id = ? AND deleted_at IS NULL',
  )
  if (job === null || !here.get(job, roomId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that chat.')
  return job
}

/** The steps that agents keep themselves, of a chat and for Home (decision 260). */
export function registerWorkStatusRoutes(
  app: FastifyInstance,
  {
    db,
    ingest,
    coding,
    screensOn = () => [],
  }: {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    coding: CodingRuntime
    /** Whose screens are on now. */
    screensOn?: (() => readonly string[]) | undefined
  },
): void {
  /** An agent at work whose screen is on can be watched there. */
  const withScreen = (sqlite: DatabaseSync, agent: WorkAgent, on: readonly string[]): WorkAgent => {
    const atWork = ['works', 'asks'].includes(agent.state) && on.includes(agent.agentId)
    const screen = atWork ? ownScreen(sqlite, agent.agentId) : null
    return screen ? { ...agent, screen } : agent
  }
  app.get('/api/work-status', (request) => {
    const { all, ...chat } = QuerySchema.parse(request.query)
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const job = chatOf(sqlite, chat)
      const work = chatWork(sqlite, job, coding.runningIn(sqlite, job), all === '1')
      const on = screensOn()
      return { ...work, agents: work.agents.map((agent) => withScreen(sqlite, agent, on)) }
    })
    return ChatWorkResponseSchema.parse({ asOfSeq, work: data })
  })
  const home = sharedReading(
    () => {
      const { asOfSeq, data } = snapshot(db, (sqlite) => homeWork(sqlite, new Date().toISOString()))
      return HomeWorkResponseSchema.parse({ asOfSeq, home: data })
    },
    () => db.read(headSeq),
  )
  app.get('/api/work-status/home', home)
  const guard = { preHandler: [humanGuard(app.pairing)] }
  app.post('/api/work-status/opened', guard, async (request, reply) => {
    const job = db.read((sqlite) => chatOf(sqlite, ChatOpenedSchema.parse(request.body)))
    await ingest.submit({
      ...{ source: 'work-status', identity: `opened:${job}:${randomUUID()}` },
      apply: ({ sqlite, now }) => chatOpened(sqlite, job, now),
    })
    return reply.code(204).send()
  })
}
