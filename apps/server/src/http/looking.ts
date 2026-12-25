import {
  HomeLookingChoicesSchema,
  HomeLookingResponseSchema,
  PressSuggestionRequestSchema,
  PressSuggestionResponseSchema,
  PutHomeLookingRequestSchema,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { AskerDeps } from '../apps/ask.ts'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import type { createPresses } from '../domain/looking/act.ts'
import { choicesFor, firstCallUsd } from '../domain/looking/models.ts'
import { lookingOfMain, saveLooking } from '../domain/looking/settings.ts'
import type { BriefPhone } from '../domain/looking/phone.ts'
import { homeLooking, NO_PRICE } from '../domain/looking/view.ts'
import { homeChanged, mainAgent } from '../domain/main-agent/main.ts'
import { listProviderRows } from '../domain/model-providers.ts'
import type { SearchModels } from '../domain/web-search/models.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { snapshot } from '../hub/snapshot.ts'

const Params = z.object({ id: z.string().max(100) })
const NOBODY = new HttpError(409, 'not_main', 'There is no main agent. Choose one on Home first.')

/** Looking around, its suggestions and the morning brief (RT.U5-1, step C). */
export function registerLookingRoutes(
  app: FastifyInstance,
  deps: Pick<AskerDeps, 'priceCall' | 'provider'> & {
    db: ScoreDb
    ingest: Pick<Ingest, 'submit'>
    models: SearchModels
    press: ReturnType<typeof createPresses>
    hold: () => string | null
    phone: BriefPhone
    clock: () => number
  },
): void {
  const { db, ingest, press, hold, clock } = deps
  const human = { preHandler: [humanGuard(app.pairing)] }
  const view = () => {
    const now = new Date(clock()).toISOString()
    const { asOfSeq, data } = snapshot(db, (sqlite) => homeLooking(sqlite, deps, hold(), now))
    return HomeLookingResponseSchema.parse({ asOfSeq, main: data })
  }
  app.get('/api/home/looking', () => view())
  app.get('/api/home/looking/choices', async () => {
    const main = db.read(mainAgent)
    if (!main) throw NOBODY
    return HomeLookingChoicesSchema.parse(await choicesFor(deps, main.agentId))
  })
  app.put('/api/home/looking', human, async (request) => {
    const { agentId, look, brief } = PutHomeLookingRequestSchema.parse(request.body)
    await ingest.submit({
      source: 'looking',
      identity: randomUUID(),
      apply({ sqlite, now }) {
        const before = lookingOfMain(sqlite)
        if (!before) throw NOBODY
        if (before.agentId !== agentId)
          throw new HttpError(409, 'not_main', 'Another agent is the main agent now.')
        if (look?.on && look.model) {
          const { model, providerId } = look.model
          if (!listProviderRows(sqlite).some(({ id }) => id === providerId))
            throw new HttpError(422, 'no_connection', 'This connection isn’t there any more.')
          const first = firstCallUsd(deps, look.model)
          if (first === null)
            throw new HttpError(422, 'no_price', `${NO_PRICE(model)} Choose a model with a price.`)
          if (first > look.usdPerDay)
            throw new HttpError(
              422,
              'limit_low',
              `One question to ${model} can cost up to $${first.toFixed(2)}, more than your limit. Choose a cheaper model or a higher limit.`,
            )
        }
        if (brief?.telegram && !before.brief.telegram && !deps.phone.linked(sqlite))
          throw new HttpError(409, 'conflict', 'Telegram isn’t linked. Link it in Settings first.')
        saveLooking(sqlite, agentId, { look, brief }, now)
        return [homeChanged(sqlite)]
      },
    })
    return view()
  })
  app.post('/api/home/suggestions/:id', human, async (request) => {
    const { id } = Params.parse(request.params)
    const body = PressSuggestionRequestSchema.parse(request.body)
    return PressSuggestionResponseSchema.parse(await press(id, body))
  })
}
