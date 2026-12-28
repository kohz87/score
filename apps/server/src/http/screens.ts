import { ScreensStatusSchema, SharedBrowserStepsSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { DESKS_MAX } from '../desks/desks.ts'
import { SHARED_DESK } from '../desks/types.ts'
import { getScoreAgent } from '../domain/score-agents/store.ts'
import { getCodingAgent } from '../runtimes/coding/store.ts'
import { readSharedSteps } from '../domain/watch-frames.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { snapshot } from '../hub/snapshot.ts'
import type { ServerDesks } from '../start-server-desks.ts'

const ParamsSchema = z.object({ agentId: z.string().min(1).max(256) })
const STEPS = 30

/** What the pages tell of all screens of Score's agents together (contract section 27). One screen itself is in `watch.ts`. */
export function registerScreenRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    port: EnginePort
    desks: Pick<ServerDesks, 'running' | 'reached' | 'tryAgain'>
  },
): void {
  const { db, port, desks } = deps
  const paired = { preHandler: humanGuard(app.pairing) }

  // The hosts say where the person is signed in, so an unpaired browser doesn't get them.
  app.get('/api/settings/screens', paired, async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    const agents = (await port.engines.listAgents())
      .filter(({ id }) => id !== SHARED_DESK && getScoreAgent(db.sqlite, id) !== null)
      .map(({ id, name }) => ({ agentId: id, name, desk: id }))
    const all = [...agents, { agentId: null, name: 'Shared browser', desk: SHARED_DESK }]
    return ScreensStatusSchema.parse({
      on: desks.running().length,
      max: DESKS_MAX,
      reached: all.flatMap(({ desk, agentId, name }) => {
        const hosts = desks.reached(desk).map(({ host, times, lastAt }) => ({
          ...{ host, times, lastAt: new Date(lastAt).toISOString() },
        }))
        return hosts.length > 0 ? [{ agentId, name, hosts }] : []
      }),
    })
  })

  app.get('/api/shared-browser/steps', paired, async (_, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { asOfSeq, data } = snapshot(db, (sqlite) => readSharedSteps(sqlite, STEPS))
    return SharedBrowserStepsSchema.parse({ asOfSeq, items: data })
  })

  // Doing it twice changes nothing, so it takes no receipt.
  app.post('/api/agents/:agentId/bot-screen/try-again', paired, async (request, reply) => {
    const { agentId } = ParamsSchema.parse(request.params)
    // The shared browser starts by being taken over, never by the way of an agent (R6-3f).
    const has =
      getScoreAgent(db.sqlite, agentId)?.screen || getCodingAgent(db.sqlite, agentId)?.browser
    if (agentId === SHARED_DESK || !has)
      throw new HttpError(404, 'not_found', 'This agent has no screen.')
    desks.tryAgain(agentId)
    return reply.code(204).send()
  })
}
