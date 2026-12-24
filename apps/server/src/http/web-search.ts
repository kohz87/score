import {
  WebSearchChoiceSchema,
  WebSearchSettingSchema,
  type WebSearchSetting,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import type { SearchModels } from '../domain/web-search/models.ts'
import {
  connectionOf,
  readChoice,
  searchNow,
  searchRows,
  writeChoice,
  type HasKey,
} from '../domain/web-search/setting.ts'
import { HttpError } from '../errors.ts'
import { requestIdempotency } from './idempotency.ts'

/** The page waits no longer for a provider's list of models; the price list answers then. */
const LIST_TIMEOUT_MS = 5_000

/** The setting "Web search": which connection searches for Score's own agents, with which model, at what cost. */
export function registerWebSearchRoutes(
  app: FastifyInstance,
  deps: { db: ScoreDb; hasKey: HasKey; models: SearchModels; clock?: () => number },
): void {
  const { db, hasKey, models, clock = Date.now } = deps
  const receipts = requestIdempotency(db, clock)
  const mutation = {
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }

  const setting = async (): Promise<WebSearchSetting> => {
    const { choice, now, rows } = db.read((sqlite) => ({
      choice: readChoice(sqlite),
      now: searchNow(sqlite, hasKey),
      rows: searchRows(sqlite, hasKey),
    }))
    const cheapest = async () => {
      if (!now.on) return null
      try {
        return (await models.inOrder(now.row, AbortSignal.timeout(LIST_TIMEOUT_MS)))[0] ?? null
      } catch {
        return null
      }
    }
    return WebSearchSettingSchema.parse({
      choice,
      now: now.on ? connectionOf(now.row) : null,
      model: now.on ? (now.model ?? (await cheapest())) : null,
      connections: rows.map(connectionOf),
    })
  }

  app.get('/api/settings/web-search', setting)
  app.put('/api/settings/web-search', mutation, async (request) => {
    const choice = WebSearchChoiceSchema.parse(request.body)
    const { sqlite } = db
    if (
      choice.use === 'on' &&
      !searchRows(sqlite, hasKey).some(({ id }) => id === choice.providerId)
    )
      throw new HttpError(
        422,
        'provider_missing',
        'Choose a connection to Anthropic or OpenAI that has a key.',
      )
    writeChoice(sqlite, choice)
    return setting()
  })
}
