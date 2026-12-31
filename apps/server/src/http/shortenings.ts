import type { ChatShortenings, ShorteningSummary } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { ScoreDb } from '../db/index.ts'
import { shorteningsOf, shorteningSummary } from '../domain/coding-context.ts'
import { HttpError } from '../errors.ts'

const Id = z.string().min(1).max(128)

/** Where a chat of a Claude Code agent was shortened, and what the program kept (contract §4 "Agents"). Only read. */
export function registerShorteningRoutes(app: FastifyInstance, { db }: { db: ScoreDb }): void {
  app.get('/api/jobs/:jobId/shortenings', (request): ChatShortenings => {
    const { jobId } = z.object({ jobId: Id }).parse(request.params)
    return { items: db.read((sqlite) => shorteningsOf(sqlite, jobId)) }
  })
  app.get('/api/shortenings/:id', (request): ShorteningSummary => {
    const { id } = z.object({ id: Id }).parse(request.params)
    const summary = db.read((sqlite) => shorteningSummary(sqlite, id))
    if (summary === null) throw new HttpError(404, 'not_found', 'Couldn’t find what it kept.')
    return { summary }
  })
}
