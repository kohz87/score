import {
  AgentProfileSchema,
  CHAT_EFFORT_LEVELS,
  PROFILE_TEXT_MAX_BYTES,
  PatchAgentProfileRequestSchema,
  ProfileSectionSchema,
  ProfileTextSchema,
  PutProfileTextRequestSchema,
  ScoreAgentCreateSchema,
  type AgentProfile,
  type ModelChoice,
} from '@score/contract'
import type { FastifyInstance } from 'fastify'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { humanGuard } from '../auth/human.ts'
import type { ScoreDb } from '../db/index.ts'
import { lifecycleOf } from '../domain/agent-lifecycle.ts'
import { readAgent, reconcileAgents, writeAgentStyle } from '../domain/agents.ts'
import { providerRef } from '../domain/model-provider-ref.ts'
import { scoreAgentDetails } from '../domain/score-agents/detail.ts'
import { noSuchAgent, removeAgent } from '../domain/score-agents/lifecycle.ts'
import {
  getScoreAgent,
  insertScoreAgent,
  patchScoreAgent,
  profileTexts,
  saveProfileText,
  type ScoreAgentRow,
} from '../domain/score-agents/store.ts'
import { isIdTaken, isRemovedProfile, runtimeOfAgent } from '../engines/engine-of.ts'
import { engineLabel } from '../engines/labels.ts'
import type { EnginePort } from '../engines/registry.ts'
import { HttpError } from '../errors.ts'
import type { Ingest } from '../hub/ingest.ts'
import { requestIdempotency } from './idempotency.ts'
import { textsOutsideReceipts } from './score-agent-receipts.ts'

const Params = z.object({ agentId: z.string().min(1).max(64) })
const SectionParams = Params.extend({ section: ProfileSectionSchema })
/** One character can take six in JSON (`\u0001`), so the longest allowed text always gets through to its own check. */
const TEXT_BODY_LIMIT = 6 * PROFILE_TEXT_MAX_BYTES + 1024

const badRequest = (message: string, status = 400) => new HttpError(status, 'bad_request', message)
const idExists = () => new HttpError(409, 'conflict', 'An agent with this ID already exists.')
/** The routes accept these fields before anything can use them (contract section 24); RT.R3-15 builds them. */
const toolSettingsLater = () =>
  new HttpError(409, 'unsupported', 'Where an agent’s tools run can’t be changed yet.')
const textTooLong = () => new HttpError(413, 'too_large', 'This text is longer than 256 KB.')

/** Name and role are shown in one line. SQLite would keep half a surrogate pair as another character. */
function oneLine(field: string, value: string): string {
  const text = value.trim()
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text)) throw badRequest(`The ${field} has to be one line.`)
  if (!text.isWellFormed())
    throw badRequest(`The ${field} has a character Score can’t store. Remove it and try again.`)
  return text
}
function nameOf(value: string): string {
  const name = oneLine('name', value)
  if (!name) throw badRequest('Give the agent a name.')
  return name
}
function assertEffort(effort: string | null | undefined): void {
  if (effort && !(CHAT_EFFORT_LEVELS as readonly string[]).includes(effort))
    throw badRequest(`Effort must be one of: ${CHAT_EFFORT_LEVELS.join(', ')}.`)
}
function assertProviders(sqlite: DatabaseSync, choices: readonly ModelChoice[]): void {
  if (choices.some((choice) => providerRef(sqlite, choice.providerId) === null))
    throw new HttpError(422, 'provider_missing', 'Choose one of your providers.')
}
function assertChain(chain: readonly ModelChoice[]): void {
  const names = chain.map((choice) => JSON.stringify([choice.providerId, choice.model]))
  if (new Set(names).size !== names.length)
    throw badRequest('The same model is in the list twice. Choose each one once.', 422)
}

/** The profile as every answer gives it. The name is the one the team shows, also after the older rename route. */
function profileOf(sqlite: DatabaseSync, agent: ScoreAgentRow): AgentProfile {
  return AgentProfileSchema.parse({
    ...agent,
    name: lifecycleOf(sqlite, agent.id)?.display_name ?? agent.name,
    ...profileTexts(sqlite, agent.id),
  })
}

/** Score agents and their profiles (contract section 23). No turn is run here. */
export function registerScoreAgentRoutes(
  app: FastifyInstance,
  deps: {
    db: ScoreDb
    ingest: Ingest
    port: EnginePort
    clock?: (() => number) | undefined
    /** Told after an agent is gone, so its engine can let go of what it holds for it. */
    onRemoved?: ((agentId: string) => void) | undefined
  },
): void {
  const { db, ingest, port } = deps
  const clock = deps.clock ?? Date.now
  const now = () => new Date(clock()).toISOString()
  const receipts = requestIdempotency(db, clock)
  const preHandler = [humanGuard(app.pairing), receipts.preHandler]
  const mutation = { preHandler, onSend: receipts.onSend }

  /** The live Score agent, or the refusal: another engine's agent has no profile here. */
  function scoreAgent(sqlite: DatabaseSync, agentId: string): ScoreAgentRow {
    const agent = getScoreAgent(sqlite, agentId)
    if (agent) return agent
    if (isRemovedProfile(sqlite, agentId) || !readAgent(sqlite, agentId)) throw noSuchAgent()
    const engine = engineLabel(runtimeOfAgent(sqlite, agentId))
    throw new HttpError(
      409,
      'unsupported',
      `${engine} agents don’t have this: it’s a Score feature.`,
    )
  }

  async function publish(agentId: string): Promise<void> {
    const details = scoreAgentDetails(
      db.sqlite,
      (id) => providerRef(db.sqlite, id)?.label ?? null,
    ).filter((detail) => detail.id === agentId)
    if (details.length) await reconcileAgents(ingest, details)
  }

  app.post('/api/score-agents', mutation, async (request, reply) => {
    const body = ScoreAgentCreateSchema.parse(request.body)
    const agent = {
      id: body.id,
      name: nameOf(body.name),
      role: oneLine('role', body.role),
      model: body.model,
      effort: body.effort ?? null,
      fallbacks: [],
    }
    assertEffort(agent.effort)
    const taken = (sqlite: DatabaseSync) =>
      isIdTaken(sqlite, body.id) || lifecycleOf(sqlite, body.id) !== null
    if (
      body.id === 'default' ||
      taken(db.sqlite) ||
      (await port.engines.listAgents()).some((other) => other.id === body.id)
    )
      throw idExists()
    const profile = db.tx((sqlite) => {
      // Another engine may have taken the id while the list was read.
      if (taken(sqlite)) throw idExists()
      assertProviders(sqlite, [body.model])
      insertScoreAgent(sqlite, agent, now())
      writeAgentStyle(sqlite, body.id, body.style, now())
      return profileOf(sqlite, getScoreAgent(sqlite, body.id)!)
    })
    await publish(body.id)
    return reply.code(201).send(profile)
  })

  app.delete('/api/score-agents/:agentId', mutation, async (request, reply) => {
    const { agentId } = Params.parse(request.params)
    await removeAgent(ingest, agentId)
    deps.onRemoved?.(agentId)
    return reply.code(204).send()
  })

  app.get('/api/agents/:agentId/profile', async (request) => {
    const { agentId } = Params.parse(request.params)
    return db.read((sqlite) => profileOf(sqlite, scoreAgent(sqlite, agentId)))
  })

  app.patch(
    '/api/agents/:agentId/profile',
    {
      preHandler,
      onSend: textsOutsideReceipts(
        receipts.onSend,
        ({ persona, instructions, ...rest }) => (persona && instructions ? rest : null),
        (request, body) => ({
          ...body,
          ...profileTexts(db.sqlite, Params.parse(request.params).agentId),
        }),
      ),
    },
    async (request) => {
      const { agentId } = Params.parse(request.params)
      const body = PatchAgentProfileRequestSchema.parse(request.body)
      const patch = {
        ...(body.name === undefined ? {} : { name: nameOf(body.name) }),
        ...(body.role === undefined ? {} : { role: oneLine('role', body.role) }),
        ...(body.model === undefined ? {} : { model: body.model }),
        ...(body.effort === undefined ? {} : { effort: body.effort }),
        ...(body.fallbacks === undefined ? {} : { fallbacks: body.fallbacks }),
      }
      const profile = db.tx((sqlite) => {
        const current = scoreAgent(sqlite, agentId)
        if ([body.sandbox, body.network, body.workspace].some((value) => value !== undefined))
          throw toolSettingsLater()
        assertEffort(body.effort)
        assertProviders(sqlite, [...(body.model ? [body.model] : []), ...(body.fallbacks ?? [])])
        if (body.model || body.fallbacks)
          assertChain([body.model ?? current.model, ...(body.fallbacks ?? current.fallbacks)])
        patchScoreAgent(sqlite, agentId, patch, now())
        // A name given through PATCH /api/agents/:id is shown before the profile's; the newest name has to win.
        if (body.name !== undefined)
          sqlite
            .prepare('UPDATE agent_lifecycle SET display_name = NULL WHERE agent_id = ?')
            .run(agentId)
        return profileOf(sqlite, getScoreAgent(sqlite, agentId)!)
      })
      await publish(agentId)
      return profile
    },
  )

  app.put(
    '/api/agents/:agentId/profile/:section',
    {
      bodyLimit: TEXT_BODY_LIMIT,
      // A text too long for the body limit gets the same answer as one just over 256 KB.
      errorHandler(error) {
        throw error.statusCode === 413 ? textTooLong() : error
      },
      preHandler,
      onSend: textsOutsideReceipts(
        receipts.onSend,
        (body) => {
          if (typeof body['text'] === 'string') return { revision: body['revision'] }
          const error = body['error'] as { details?: unknown } | undefined
          return error?.details ? { error: { ...error, details: undefined } } : null
        },
        (request, body) => {
          // The receipt matched this body, so its text is the one that was saved.
          if (!body['error']) return { text: (request.body as { text: string }).text, ...body }
          const { agentId, section } = SectionParams.parse(request.params)
          return {
            error: {
              ...(body['error'] as object),
              details: profileTexts(db.sqlite, agentId)[section],
            },
          }
        },
      ),
    },
    async (request) => {
      const { agentId, section } = SectionParams.parse(request.params)
      const raw = z.object({ text: z.string() }).safeParse(request.body)
      if (raw.success && Buffer.byteLength(raw.data.text) > PROFILE_TEXT_MAX_BYTES)
        throw textTooLong()
      const { text, baseRevision } = PutProfileTextRequestSchema.parse(request.body)
      // SQLite would keep neither as sent: a NUL can end the text, half a surrogate pair becomes another character.
      if (text.includes('\0') || !text.isWellFormed())
        throw badRequest('This text has a character Score can’t store. Remove it and try again.')
      const revision = db.tx((sqlite) => {
        scoreAgent(sqlite, agentId)
        return saveProfileText(sqlite, agentId, section, text, baseRevision, now())
      })
      await publish(agentId)
      return ProfileTextSchema.parse({ text, revision })
    },
  )
}
