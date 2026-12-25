import type { FastifyInstance } from 'fastify'
import type { ScoreDb } from './db/index.ts'
import { createPresses } from './domain/looking/act.ts'
import type { BriefPhone } from './domain/looking/phone.ts'
import { createLooking } from './domain/looking/runner.ts'
import type { Ingest } from './hub/ingest.ts'
import { registerFakeLooking } from './http/looking-now.ts'
import { registerLookingRoutes } from './http/looking.ts'
import type { RoomRouteDeps } from './http/rooms/context.ts'
import { postMessage } from './http/rooms/post-message.ts'
import type { KnowledgeVault } from './knowledge/vault.ts'
import type { ScoreParts } from './start-server-score.ts'

/** Joins looking around and the morning brief of the main agent with the rest (RT.U5-1, step C). */
export function registerLooking(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    score: Pick<ScoreParts, 'engine' | 'asks' | 'webSearch'>
    rooms: RoomRouteDeps
    vault: KnowledgeVault | undefined
    hold: () => string | null
    phone: BriefPhone
    fake: boolean
  },
): void {
  const { db, ingest, score, rooms, vault, hold, phone } = deps
  // The one that its turns have: a limit of a day needs a single idea of the day.
  const clock = () => score.asks.clock.now()
  const looking = createLooking({
    ...{ db, ingest, clock, hold, phone, engine: score.engine },
    onError: (error) => app.log.error({ err: error }, 'Looking around failed'),
  })
  app.decorate('looking', looking)
  app.addHook('preClose', () => looking.close())
  const press = createPresses({
    ...{ db, ingest, clock, vault },
    post: (roomId, body, from) =>
      postMessage({ ...rooms, screen: () => app.code?.screen, log: app.log }, roomId, body, from),
  })
  const { priceCall, provider } = score.asks
  registerLookingRoutes(app, {
    ...{
      db,
      ingest,
      press,
      hold,
      phone,
      clock,
      priceCall,
      provider,
      models: score.webSearch.models,
    },
  })
  if (deps.fake) registerFakeLooking(app, looking)
}
