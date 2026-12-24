import { randomUUID } from 'node:crypto'
import { HomeResponseSchema, PutMainAgentRequestSchema } from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { candidates, chooseMain, mainAgent } from '../domain/main-agent/main.ts'
import { passedIn } from '../domain/main-agent/passed.ts'
import { sentFromHome } from '../domain/main-agent/sent.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'

/** Home (RT.U5-1): who the main agent is, what it gave to others, and what the person wrote to others from there. */
export function registerHomeRoutes(
  app: FastifyInstance,
  { db, ingest }: { db: ScoreDb; ingest: Pick<Ingest, 'submit'> },
): void {
  const home = () => {
    const { asOfSeq, data } = snapshot(db, (sqlite) => {
      const main = mainAgent(sqlite)
      return {
        main,
        candidates: candidates(sqlite),
        passed: main ? passedIn(sqlite, main.jobId) : [],
        sent: main ? sentFromHome(sqlite) : [],
      }
    })
    return HomeResponseSchema.parse({ asOfSeq, ...data })
  }
  app.get('/api/home', () => home())
  app.put('/api/home/main', { preHandler: [humanGuard(app.pairing)] }, async (request) => {
    const { agentId } = PutMainAgentRequestSchema.parse(request.body)
    await ingest.submit({
      source: 'main-agent',
      identity: randomUUID(),
      apply: ({ sqlite, now }) => chooseMain(sqlite, agentId, now),
    })
    return home()
  })
}
