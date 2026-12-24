import {
  DeleteModelKeyRequestSchema,
  PutModelKeyRequestSchema,
  PutSearxngRequestSchema,
  SearxngTestSchema,
  WebSearchChoiceSchema,
  WebSearchSettingSchema,
  type SearxngTest,
  type WebSearchChoice,
  type WebSearchSetting,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { listProviderRows } from '../domain/model-providers.ts'
import { serviceFeeWords } from '../domain/prices/search-fee.ts'
import type { SearchModels } from '../domain/web-search/models.ts'
import {
  forgetService,
  saveSearxng,
  saveTavilyKey,
  SERVICE_LABELS,
  serviceRow,
  TAVILY_KEY_AT,
} from '../domain/web-search/services.ts'
import {
  connectionOf,
  readChoice,
  searchNow,
  searchRows,
  usableService,
  whoSearches,
  writeChoice,
  type HasKey,
} from '../domain/web-search/setting.ts'
import { HttpError } from '../errors.ts'
import type { SearchServiceFor } from '../runtimes/score/search-services/types.ts'
import { ModelError } from '../runtimes/score/types.ts'
import { requestIdempotency } from './idempotency.ts'
import { addressOf, assertKey, assertNoKeyIn, keyDoor, type KeyDoorDeps } from './key-door.ts'

/** The page waits no longer for a provider's list of models; the price list answers then. */
const LIST_TIMEOUT_MS = 5_000
/** A search as harmless as any: the person's SearXNG asks other search engines for it. */
const TEST_WORD = 'weather'
const ROOT = '/api/settings/web-search'

/** The setting "Web search": what searches for Score's own agents, a connection or a service, and what the services need. */
export function registerWebSearchRoutes(
  app: FastifyInstance,
  deps: KeyDoorDeps & {
    db: ScoreDb
    hasKey: HasKey
    models: SearchModels
    serviceFor: SearchServiceFor
    clock?: (() => number) | undefined
  },
): void {
  const { db, keys, hasKey, models, serviceFor, clock = Date.now } = deps
  const door = keyDoor(deps)
  const now = () => new Date(clock()).toISOString()
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  // A key or the password can be in a body, a mistyped one too: no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const mutation = {
    onRequest,
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }

  const services = (sqlite: DatabaseSync): WebSearchSetting['services'] => {
    const known = (service: 'tavily' | 'searxng') => ({
      ...{ label: SERVICE_LABELS[service], cost: serviceFeeWords(service) },
    })
    const tavily = serviceRow(sqlite, 'tavily')?.key
    const searxng = serviceRow(sqlite, 'searxng')
    const last4 = tavily ? (keys.describe(tavily).key?.last4 ?? null) : null
    return {
      tavily: { ...known('tavily'), last4, keyLost: Boolean(tavily) && last4 === null },
      searxng: {
        ...{ ...known('searxng'), address: searxng?.baseUrl ?? null },
        local: searxng?.local ?? false,
      },
    }
  }
  const setting = async (): Promise<WebSearchSetting> => {
    const { choice, now, rows, has } = db.read((sqlite) => ({
      choice: readChoice(sqlite),
      now: searchNow(sqlite, hasKey),
      rows: searchRows(sqlite, hasKey),
      has: services(sqlite),
    }))
    const model = async () => {
      if (!now.on || now.by === 'service') return null
      if (now.model !== null) return now.model
      try {
        return (await models.inOrder(now.row, AbortSignal.timeout(LIST_TIMEOUT_MS)))[0] ?? null
      } catch {
        return null
      }
    }
    return WebSearchSettingSchema.parse({
      choice,
      now: now.on ? whoSearches(now) : null,
      model: await model(),
      connections: rows.map(connectionOf),
      services: has,
    })
  }

  function assertUsable(sqlite: DatabaseSync, choice: WebSearchChoice): void {
    if (
      choice.use === 'on' &&
      !searchRows(sqlite, hasKey).some(({ id }) => id === choice.providerId)
    )
      throw new HttpError(
        422,
        'provider_missing',
        'Choose a connection to Anthropic or OpenAI that has a key.',
      )
    if (choice.use === 'service' && !usableService(sqlite, hasKey, choice.service))
      throw new HttpError(
        422,
        'service_missing',
        choice.service === 'tavily'
          ? 'Tavily needs a key first.'
          : 'SearXNG needs its address first.',
      )
  }

  app.get(ROOT, { onRequest }, setting)
  app.put(ROOT, mutation, async (request) => {
    const choice = WebSearchChoiceSchema.parse(request.body)
    db.tx((sqlite) => {
      assertUsable(sqlite, choice)
      writeChoice(sqlite, choice)
    })
    return setting()
  })

  app.put(`${ROOT}/tavily/key`, mutation, async (request) => {
    const { key, password, acceptReaders } = PutModelKeyRequestSchema.parse(request.body)
    await door.verifyPassword(request, password)
    const { sqlite } = db
    assertKey(key, [
      ...listProviderRows(sqlite).flatMap(({ id, label, baseUrl }) => [id, label, baseUrl]),
      ...[serviceRow(sqlite, 'searxng')?.baseUrl ?? ''],
    ])
    await door.assertAccepted(request, acceptReaders)
    const { sealed } = door.sealed(request, TAVILY_KEY_AT, key)
    db.tx((sqlite) => saveTavilyKey(sqlite, sealed, now()))
    return setting()
  })
  app.delete(`${ROOT}/tavily/key`, mutation, async (request) => {
    const { password } = DeleteModelKeyRequestSchema.parse(request.body)
    await door.verifyPassword(request, password)
    db.tx((sqlite) => forgetService(sqlite, 'tavily'))
    return setting()
  })

  app.put(`${ROOT}/searxng`, mutation, async (request) => {
    const { address, local } = PutSearxngRequestSchema.parse(request.body)
    assertNoKeyIn(address)
    const typed = { address: addressOf(address, local), local }
    db.tx((sqlite) => saveSearxng(sqlite, typed, now()))
    return setting()
  })
  app.delete(`${ROOT}/searxng`, mutation, async () => {
    db.tx((sqlite) => forgetService(sqlite, 'searxng'))
    return setting()
  })
  // Only of the address that was saved, so that nobody can look around in a network by asking for one after the other unseen.
  app.post(`${ROOT}/searxng/test`, mutation, async () => {
    const row = serviceRow(db.sqlite, 'searxng')
    if (!row) throw new HttpError(422, 'service_missing', 'SearXNG needs its address first.')
    let result: SearxngTest['result'] = 'works'
    try {
      await serviceFor(row).search(TEST_WORD, new AbortController().signal)
    } catch (error) {
      if (!(error instanceof ModelError)) throw error
      result = whatIsWrong(error)
    }
    return SearxngTestSchema.parse({ result })
  })
}

function whatIsWrong({ code, status }: ModelError): SearxngTest['result'] {
  switch (status) {
    case 401:
      return 'sign_in'
    case 403:
      return 'json_off'
    case 429:
      return 'busy'
  }
  if (status !== null) return status >= 500 ? 'trouble' : 'not_searxng'
  if (code === 'protocol') return 'not_searxng'
  return code === 'redirected' ? 'moved' : 'no_answer'
}
