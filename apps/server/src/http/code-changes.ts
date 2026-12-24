import {
  CodeRunChangesRequestSchema,
  CodeRunChangesSchema,
  CodeRunDiffSchema,
  CodeRunFileSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { RunChanges } from '../code/run-changes.ts'
import type { ScoreDb } from '../db/index.ts'
import { HttpError } from '../errors.ts'
import { codeRoutes } from './code-guard.ts'
import { requestIdempotency } from './idempotency.ts'

const Params = z.object({ id: z.string().min(1).max(200) })
const Place = z.object({ path: z.string().min(1).max(4096) })
/** A hundred paths, and forty lines of a diff. */
const ANSWER_MAX_BYTES = 1024 * 1024

/** The files that a run changed: under its message, undoing them, and where one lies (contract §30). */
export function registerCodeChangesRoutes(
  app: FastifyInstance,
  deps: { db: ScoreDb; changes: RunChanges; clock?: () => number },
): void {
  const { db, changes, clock = Date.now } = deps
  codeRoutes(app, (scope) => {
    const once = requestIdempotency(db, clock, ANSWER_MAX_BYTES)
    scope.get('/api/code/messages/:id/changes', async (request) => {
      const found = await changes.of(Params.parse(request.params).id)
      if (!found) throw new HttpError(404, 'not_found', 'This message changed no files.')
      return CodeRunChangesSchema.parse(found)
    })
    scope.get('/api/code/messages/:id/changes/file', async (request) => {
      const { path } = Place.parse(request.query)
      const found = await changes.diffOf(Params.parse(request.params).id, path)
      if (!found) throw new HttpError(404, 'not_found', 'These changes aren’t kept any more.')
      return CodeRunDiffSchema.parse(found)
    })
    scope.get('/api/code/runs/:id/place', async (request) => {
      const { path } = Place.parse(request.query)
      const found = await changes.placeOf(Params.parse(request.params).id, path)
      if (!found) throw new HttpError(404, 'not_found', 'This file isn’t in a folder of Code.')
      return CodeRunFileSchema.parse(found)
    })
    scope.post('/api/code/messages/:id/changes', once, async (request) => {
      const { id } = Params.parse(request.params)
      const { to } = CodeRunChangesRequestSchema.parse(request.body)
      return CodeRunChangesSchema.parse(await changes.turn(id, to))
    })
  })
}
