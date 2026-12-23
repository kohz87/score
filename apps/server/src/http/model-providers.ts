import {
  CreateModelProviderRequestSchema,
  DeleteModelKeyRequestSchema,
  KeyReadersResponseSchema,
  ModelProviderSchema,
  ModelProvidersResponseSchema,
  PatchModelProviderRequestSchema,
  ProviderModelSchema,
  ProviderModelsResponseSchema,
  PutModelKeyRequestSchema,
  type KeyReader,
  type ModelPricing,
  type ModelProvider,
  type ModelProviderKind,
  type PatchModelProviderRequest,
} from '@score/contract'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import { isKey, type ProviderKeys } from '../auth/provider-keys.ts'
import type { SecurityPassword } from '../auth/security-password.ts'
import type { ScoreDb } from '../db/index.ts'
import { keyReaders, type KeyReaderFacts } from '../domain/key-readers.ts'
import {
  agentsUsing,
  clearKey,
  insertProvider,
  listProviderRows,
  originOf,
  patchProvider,
  providerRow,
  removeProvider,
  setSealedKey,
  type ModelProviderRow,
  type ProviderFields,
} from '../domain/model-providers.ts'
import { keepProviderWindows } from '../domain/prices/provider-windows.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import { redactLogError } from '../logging.ts'
import { addressProblem } from '../net/address-problem.ts'
import { withoutKnownSecrets } from '../redact.ts'
import { presetOf } from '../runtimes/score/presets.ts'
import { sentenceOf } from '../runtimes/score/sentences.ts'
import { ModelError, TurnError, type ProviderFor } from '../runtimes/score/types.ts'
import { requestIdempotency } from './idempotency.ts'
import { sessionKey } from './session.ts'

const ROOT = '/api/model-providers'
const Params = z.object({ id: z.string().min(1).max(64) })
const MOST_MODELS = 2000
/** Hermes may be asked for every profile; the person waits for the answer. */
const READERS_MS = 10_000

const badRequest = (status: number, message: string) =>
  new HttpError(status, 'bad_request', message)
const notFound = () => new HttpError(404, 'not_found', 'Couldn’t find that model provider.')
const badAddress = (message: string) => new HttpError(422, 'bad_address', message)

const holdsSecret = (text: string) => withoutKnownSecrets(text) !== text
/** Id, name and address are shown to everyone, so a key pasted into one of them must not get that far. */
function assertNoKeyIn(...texts: string[]): void {
  if (texts.some(holdsSecret))
    throw badRequest(422, 'This holds one of your keys. A key goes only into the key field.')
}
function labelOf(label: string): string {
  // SQLite would keep neither as sent: a NUL ends the text, half a surrogate pair becomes another character.
  if (!/^[^\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+$/u.test(label))
    throw badRequest(400, 'The name has to be one line of ordinary characters.')
  return label
}
/** The one spelling an address is stored in. */
function addressOf(typed: string, local: boolean): string {
  const problem = addressProblem(typed, local)
  if (problem) throw badAddress(problem)
  const address = new URL(typed).href.replace(/\/+$/, '')
  // Spelling a character as %XX makes it longer; an address over the limit could be stored and never answered.
  if (!ModelProviderSchema.shape.baseUrl.safeParse(address).success)
    throw badAddress('This address is too long.')
  return address
}
function assertPricing(
  pricing: ModelPricing,
  at: { kind: ModelProviderKind; baseUrl: string; local: boolean },
): void {
  if (pricing === 'list' && !presetOf(at.kind, originOf(at.baseUrl)))
    throw badRequest(422, 'Score has no price list for this address.')
  if (pricing === 'free' && !at.local)
    throw badRequest(422, 'Only a server marked as local can be free.')
}

/** The provider with the changes in `body`, or the refusal. */
function patched(row: ModelProviderRow, body: PatchModelProviderRequest): ProviderFields {
  assertNoKeyIn(body.label ?? '', body.baseUrl ?? '')
  const local = body.local ?? row.local
  const next = {
    label: body.label === undefined ? row.label : labelOf(body.label),
    baseUrl:
      body.baseUrl === undefined && body.local === undefined
        ? row.baseUrl
        : addressOf(body.baseUrl ?? row.baseUrl, local),
    local,
    pricing: body.pricing ?? row.pricing,
  }
  if (next.baseUrl !== row.baseUrl || next.local !== row.local || next.pricing !== row.pricing)
    assertPricing(next.pricing, { ...next, kind: row.kind })
  return next
}

/** A key from the environment can be named in a text that was stored before it was set; it isn't shown then either. */
function shownAddress(baseUrl: string): string {
  if (!holdsSecret(baseUrl)) return baseUrl
  const shown = withoutKnownSecrets(baseUrl).replaceAll('[redacted]', 'redacted')
  return URL.canParse(shown) ? shown : 'https://redacted.invalid'
}

/** Model providers and their keys (contract section 23). A key goes in once; no answer, log or receipt holds it. */
export function registerModelProviderRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    /** Its list of agents is read now, not taken from what Score last knew: a new Hermes agent could read the key too. */
    port: Pick<EnginePort, 'engines'>
    keys: ProviderKeys
    /** Without it no key and no address can be changed. */
    security: Pick<SecurityPassword, 'verify'> | undefined
    provider: ProviderFor
    /** Asked each time: what is confined can change while Score runs. */
    facts: () => KeyReaderFacts
    clock?: (() => number) | undefined
  },
): void {
  const { db, port, keys, security, provider, facts, clock = Date.now } = deps
  const now = () => new Date(clock()).toISOString()
  // Every body here can hold a key or the password, a mistyped one too: no receipt may confirm a guess at it.
  const receipts = requestIdempotency(db, clock, undefined, { secretBody: true })
  const onRequest = async (_: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
  }
  const read = { onRequest }
  const mutation = {
    onRequest,
    preHandler: [humanGuard(app.pairing), receipts.preHandler],
    onSend: receipts.onSend,
  }

  const idOf = (request: FastifyRequest) => Params.parse(request.params).id
  function rowOf(sqlite: DatabaseSync, id: string): ModelProviderRow {
    const row = providerRow(sqlite, id)
    if (!row) throw notFound()
    return row
  }
  function view(sqlite: DatabaseSync, row: ModelProviderRow): ModelProvider {
    // First: it opens the stored key, and with that the redactor knows it.
    const { key, problem } = keys.describe(row)
    return ModelProviderSchema.parse({
      id: row.id,
      kind: row.kind,
      label: withoutKnownSecrets(row.label),
      baseUrl: shownAddress(row.baseUrl),
      local: row.local,
      pricing: row.pricing,
      key,
      keyProblem: problem,
      inUseBy: agentsUsing(sqlite, row.id),
    })
  }
  async function verifyPassword(request: FastifyRequest, password: string): Promise<void> {
    if (!security) throw new HttpError(501, 'unsupported', 'Keys can’t be changed here.')
    await security.verify(password, sessionKey(request.headers.cookie))
  }
  function assertNotFromEnvironment(id: string): void {
    if (keys.hasEnvironmentKey(id))
      throw new HttpError(
        409,
        'key_from_environment',
        'This key comes from the environment. Change it there.',
      )
  }
  async function readersNow(request: FastifyRequest): Promise<KeyReader[]> {
    let timer: NodeJS.Timeout | undefined
    try {
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('The agents were not listed in time')),
          READERS_MS,
        )
      })
      const agents = await Promise.race([port.engines.listAgents(), late])
      return KeyReadersResponseSchema.parse({ items: keyReaders(agents, facts()) }).items
    } catch (error) {
      request.log.warn({ err: redactLogError(error, request.headers) }, 'Agents not listed')
      throw new HttpError(
        503,
        'agents_unknown',
        "Score couldn't list the agents, so it can't say who could read this key.",
      )
    } finally {
      clearTimeout(timer)
    }
  }
  function sealed(request: FastifyRequest, row: ModelProviderRow, key: string) {
    try {
      return keys.seal({ id: row.id, origin: row.origin }, key)
    } catch (error) {
      request.log.error({ err: redactLogError(error, request.headers) }, 'Key not sealed')
      throw new HttpError(
        503,
        'security_store_unavailable',
        'Can’t read the file that protects saved keys, so this key wasn’t saved. Check `sealing.key` in Score’s folder.',
      )
    }
  }

  // The redactor knows every stored key before the first request (design 5.1). A key that doesn't open stops nothing.
  for (const row of listProviderRows(db.sqlite)) keys.describe(row)

  app.get(ROOT, read, async () =>
    db.read((sqlite) => {
      const rows = listProviderRows(sqlite)
      return ModelProvidersResponseSchema.parse({ items: rows.map((row) => view(sqlite, row)) })
    }),
  )

  app.post(ROOT, mutation, async (request, reply) => {
    const body = CreateModelProviderRequestSchema.parse(request.body)
    assertNoKeyIn(body.id, body.label, body.baseUrl)
    const fields = {
      ...body,
      label: labelOf(body.label),
      baseUrl: addressOf(body.baseUrl, body.local),
    }
    assertPricing(fields.pricing, fields)
    const made = db.tx((sqlite) => {
      if (!insertProvider(sqlite, fields, now()))
        throw new HttpError(
          409,
          'conflict',
          'This ID is or was used by a provider. Choose another.',
        )
      return view(sqlite, rowOf(sqlite, body.id))
    })
    return reply.code(201).send(made)
  })

  app.patch(`${ROOT}/:id`, mutation, async (request) => {
    const id = idOf(request)
    const body = PatchModelProviderRequestSchema.parse(request.body)
    const row = rowOf(db.sqlite, id)
    if (patched(row, body).baseUrl !== row.baseUrl) {
      assertNotFromEnvironment(id)
      if (body.password === undefined)
        throw badRequest(400, 'Changing the address needs your security password.')
      await verifyPassword(request, body.password)
    }
    return db.tx((sqlite) => {
      // Read again: the provider may have changed while the password was checked.
      patchProvider(sqlite, id, patched(rowOf(sqlite, id), body), now())
      return view(sqlite, rowOf(sqlite, id))
    })
  })

  app.delete(`${ROOT}/:id`, mutation, async (request, reply) => {
    const id = idOf(request)
    db.tx((sqlite) => {
      rowOf(sqlite, id)
      const agents = agentsUsing(sqlite, id)
      if (agents.length)
        throw new HttpError(
          409,
          'provider_in_use',
          `${agents.join(', ')} ${agents.length === 1 ? 'uses' : 'use'} this provider. Pick another model there first.`,
          agents,
        )
      removeProvider(sqlite, id, now())
    })
    return reply.code(204).send()
  })

  app.get(`${ROOT}/key-readers`, read, async (request) => ({ items: await readersNow(request) }))

  app.put(`${ROOT}/:id/key`, mutation, async (request) => {
    const id = idOf(request)
    const { key, password, acceptReaders } = PutModelKeyRequestSchema.parse(request.body)
    await verifyPassword(request, password)
    // The origin of this moment: a change while the agents are listed makes the write below fail.
    const row = rowOf(db.sqlite, id)
    assertNotFromEnvironment(id)
    // What the key store wouldn't take is refused here, not trimmed in silence.
    const address = key.includes('://')
    if (!address && !isKey(key))
      throw badRequest(400, 'A key has 16 to 512 letters, digits and signs, without spaces.')
    const shown = listProviderRows(db.sqlite).flatMap((one) => [one.id, one.label, one.baseUrl])
    if (shown.some((text) => text.includes(key)))
      throw badRequest(422, 'This is part of a provider’s name or address, so it can’t be a key.')
    if (address)
      throw badRequest(
        400,
        'This is a web address, not a key. The address goes into its own field.',
      )
    const readers = await readersNow(request)
    const accepted = new Set(acceptReaders)
    const current = new Set(readers.map((reader) => reader.agentId))
    if (accepted.size !== current.size || [...current].some((agentId) => !accepted.has(agentId)))
      throw new HttpError(
        409,
        'readers_changed',
        'The agents that could read this key have changed. Check the list and try again.',
        readers,
      )
    // Nothing waits from here on, so the list above is still the one the key is stored under.
    const value = sealed(request, row, key)
    return db.tx((sqlite) => {
      if (!setSealedKey(sqlite, id, row.origin, value, now())) {
        rowOf(sqlite, id)
        throw new HttpError(409, 'conflict', 'The address changed. Check it and add the key again.')
      }
      return view(sqlite, rowOf(sqlite, id))
    })
  })

  app.delete(`${ROOT}/:id/key`, mutation, async (request) => {
    const id = idOf(request)
    const { password } = DeleteModelKeyRequestSchema.parse(request.body)
    await verifyPassword(request, password)
    rowOf(db.sqlite, id)
    assertNotFromEnvironment(id)
    return db.tx((sqlite) => {
      clearKey(sqlite, id, now())
      return view(sqlite, rowOf(sqlite, id))
    })
  })

  app.get(`${ROOT}/:id/models`, read, async (request, reply) => {
    const { id, origin } = rowOf(db.sqlite, idOf(request))
    // Nobody waits for the list any more once the browser is gone.
    const left = new AbortController()
    reply.raw.once('close', () => left.abort())
    try {
      const listed = await provider(id).listModels(left.signal)
      // One odd entry must not cost the person the whole list, and a provider may repeat a key it was sent.
      const items = listed.filter(
        (entry) =>
          ProviderModelSchema.safeParse(entry).success &&
          !holdsSecret(entry.model) &&
          !holdsSecret(entry.label),
      )
      const answer = ProviderModelsResponseSchema.parse({ items: items.slice(0, MOST_MODELS) })
      // The address may have changed while the provider answered: this list is of the one that was asked.
      keepProviderWindows(db, { id, origin }, answer.items)
      return answer
    } catch (error) {
      if (error instanceof ModelError || error instanceof TurnError)
        throw new HttpError(502, 'provider_error', sentenceOf(error.code))
      if (left.signal.aborted) throw new HttpError(502, 'provider_error', sentenceOf('network'))
      throw error
    }
  })
}
